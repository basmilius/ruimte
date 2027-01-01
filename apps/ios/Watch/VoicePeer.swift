#if VOICE_RTC
    import AVFAudio
    import Foundation
    import Network

    /// One WebRTC call to the voice model: Rust holds ICE, DTLS and SRTP, this holds the sockets and the Opus codec.
    /// Everything runs on `queue`, the callbacks included.
    nonisolated final class VoicePeer: @unchecked Sendable {
        enum State: Int64 { case new, checking, reachable, disconnected, connected }

        static let frame = 960
        static let pcm = AVAudioFormat(
            commonFormat: .pcmFormatFloat32, sampleRate: 48_000, channels: 1, interleaved: false)!

        let queue = DispatchQueue(label: "ruimte.voice.peer", qos: .userInteractive)
        var onState: (@Sendable (State) -> Void)?
        var onAudio: (@Sendable (AVAudioPCMBuffer) -> Void)?
        var onNote: (@Sendable (String) -> Void)?
        var onClose: (@Sendable () -> Void)?

        private(set) var packetsIn = 0
        private(set) var packetsOut = 0

        private var call: OpaquePointer?
        private var connections: [String: NWConnection] = [:]
        private var timer: DispatchSourceTimer?
        private var pending: [Float] = []
        private var connected = false
        private let encoder: AVAudioConverter
        private let decoder: AVAudioConverter
        private let opus: AVAudioFormat

        init?() {
            var description = AudioStreamBasicDescription(
                mSampleRate: 48_000, mFormatID: kAudioFormatOpus, mFormatFlags: 0, mBytesPerPacket: 0,
                mFramesPerPacket: UInt32(Self.frame), mBytesPerFrame: 0, mChannelsPerFrame: 1, mBitsPerChannel: 0,
                mReserved: 0)
            guard let opus = AVAudioFormat(streamDescription: &description),
                let encoder = AVAudioConverter(from: Self.pcm, to: opus),
                let decoder = AVAudioConverter(from: opus, to: Self.pcm)
            else { return nil }
            encoder.bitRate = 32_000
            (self.opus, self.encoder, self.decoder) = (opus, encoder, decoder)
            call = rtc_new()
        }

        deinit { if let call { rtc_free(call) } }

        func offer() -> String? {
            queue.sync {
                guard let call, let text = rtc_offer(call) else { return nil }
                defer { rtc_free_text(text) }
                return String(cString: text)
            }
        }

        func accept(answer: String) -> Bool {
            queue.sync {
                guard let call, rtc_answer(call, answer) else { return false }
                let timer = DispatchSource.makeTimerSource(queue: queue)
                timer.setEventHandler { [weak self] in self?.drive() }
                timer.schedule(deadline: .now())
                timer.resume()
                self.timer = timer
                return true
            }
        }

        /// Takes any number of samples at 48 kHz and sends them on in packets of 20 ms.
        func send(_ samples: [Float]) {
            queue.async { [self] in
                guard call != nil, connected else { return }
                pending += samples
                while pending.count >= Self.frame {
                    encode(Array(pending.prefix(Self.frame)))
                    pending.removeFirst(Self.frame)
                }
                drive()
            }
        }

        func close() {
            queue.async { [self] in
                guard let call else { return }
                self.call = nil
                timer?.cancel()
                for connection in connections.values { connection.cancel() }
                connections = [:]
                rtc_free(call)
            }
        }

        // MARK: Network

        private func drive() {
            while let call {
                var found = RtcFound()
                rtc_poll(call, &found)
                let data = found.data.map { Data(bytes: $0, count: found.length) } ?? Data()
                switch found.kind {
                case 0:
                    timer?.schedule(deadline: .now() + .milliseconds(Int(min(max(found.value, 1), 1_000))))
                    return
                case 1: transmit(data, to: String(cString: found.destination))
                case 2: decode(data)
                case 3:
                    guard let state = State(rawValue: found.value) else { continue }
                    if state == .connected { connected = true }
                    onState?(state)
                case 5:
                    onClose?()
                    close()
                    return
                // A library `build.sh` built earlier also reports the messages on the data channel.
                default: continue
                }
            }
        }

        private func transmit(_ data: Data, to destination: String) {
            let connection = connections[destination] ?? open(destination)
            connection?.send(content: data, completion: .idempotent)
        }

        private func open(_ destination: String) -> NWConnection? {
            guard let colon = destination.lastIndex(of: ":"),
                let port = NWEndpoint.Port(String(destination[destination.index(after: colon)...]))
            else { return nil }
            let host = destination[..<colon].trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
            let connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: .udp)
            connection.stateUpdateHandler = { [weak self] state in self?.onNote?("\(destination) \(state)") }
            connections[destination] = connection
            connection.start(queue: queue)
            receive(on: connection, from: destination)
            return connection
        }

        private func receive(on connection: NWConnection, from source: String) {
            connection.receiveMessage { [weak self] data, _, _, error in
                guard let self, let call else { return }
                if let data, !data.isEmpty {
                    data.withUnsafeBytes { bytes in
                        rtc_receive(call, source, bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count)
                    }
                    drive()
                }
                if error == nil { receive(on: connection, from: source) }
            }
        }

        // MARK: Opus

        private func encode(_ samples: [Float]) {
            guard let call, let input = AVAudioPCMBuffer(pcmFormat: Self.pcm, frameCapacity: UInt32(Self.frame)) else {
                return
            }
            input.frameLength = UInt32(Self.frame)
            samples.withUnsafeBufferPointer {
                input.floatChannelData![0].update(from: $0.baseAddress!, count: Self.frame)
            }
            let output = AVAudioCompressedBuffer(
                format: opus, packetCapacity: 1, maximumPacketSize: max(encoder.maximumOutputPacketSize, 1_500))
            guard Self.convert(encoder, input, output), output.byteLength > 0 else { return }
            if rtc_send(call, output.data.assumingMemoryBound(to: UInt8.self), Int(output.byteLength)) {
                packetsOut += 1
            }
        }

        private func decode(_ packet: Data) {
            guard !packet.isEmpty else { return }
            packetsIn += 1
            let input = AVAudioCompressedBuffer(format: opus, packetCapacity: 1, maximumPacketSize: packet.count)
            packet.withUnsafeBytes { input.data.copyMemory(from: $0.baseAddress!, byteCount: packet.count) }
            input.byteLength = UInt32(packet.count)
            input.packetCount = 1
            input.packetDescriptions?.pointee = AudioStreamPacketDescription(
                mStartOffset: 0, mVariableFramesInPacket: 0, mDataByteSize: UInt32(packet.count))
            guard let output = AVAudioPCMBuffer(pcmFormat: Self.pcm, frameCapacity: 5_760),
                Self.convert(decoder, input, output), output.frameLength > 0
            else { return }
            onAudio?(output)
        }

        static func convert(_ converter: AVAudioConverter, _ input: AVAudioBuffer, _ output: AVAudioBuffer) -> Bool {
            nonisolated(unsafe) var given = false
            nonisolated(unsafe) let input = input
            var error: NSError?
            let status = converter.convert(to: output, error: &error) { _, state in
                state.pointee = given ? .noDataNow : .haveData
                defer { given = true }
                return given ? nil : input
            }
            return status != .error
        }
    }
#endif
