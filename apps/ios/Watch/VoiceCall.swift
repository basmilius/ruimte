#if VOICE_RTC
    import AVFAudio
    import CallKit
    import RuimteWatchLink
    import SwiftUI
    import WatchConnectivity

    /// One Voice conversation on the watch: the iPhone passes the offer to a machine, the audio goes straight to the
    /// model. watchOS opens a socket to an app only during a call, so the conversation is one.
    @MainActor @Observable final class VoiceCall: NSObject {
        static let shared = VoiceCall()

        enum Phase { case idle, connecting, talking }

        enum Problem {
            case microphone, unreachable, signedOut, noMachine, lost, failed

            var text: LocalizedStringKey {
                switch self {
                case .microphone: "Allow the microphone for Ruimte in Settings on your watch."
                case .unreachable: "Your iPhone did not answer."
                case .signedOut: "Sign in on your iPhone first."
                case .noMachine: "No machine with Voice is in reach. It may be off or need an update."
                case .lost: "The connection was lost."
                case .failed: "Voice could not start. Try again."
                }
            }
        }

        private(set) var phase = Phase.idle
        /// Why a call ended that nobody hung up.
        var problem: Problem?
        var running: Bool { phase != .idle }

        @ObservationIgnored private var provider: CXProvider?
        @ObservationIgnored private let calls = CXCallController()
        @ObservationIgnored private var callID: UUID?
        @ObservationIgnored private var peer: VoicePeer?
        @ObservationIgnored private var audio: VoiceSound?
        @ObservationIgnored private var answer: String?
        @ObservationIgnored private var active = false
        @ObservationIgnored private var session: WatchVoiceSession?
        /// Moves on when a call ends, so a start that was still waiting sees that it is over.
        @ObservationIgnored private var attempt = 0
        @ObservationIgnored private var deadline: Task<Void, Never>?
        #if DEBUG
            @ObservationIgnored private var beating: Task<Void, Never>?
            @ObservationIgnored private var lines: [String] = []
        #endif

        func start() async {
            guard !running else { return }
            phase = .connecting
            problem = nil
            (answer, active) = (nil, false)
            log("start")
            let attempt = attempt
            let microphone = await AVAudioApplication.requestRecordPermission()
            guard attempt == self.attempt else { return }
            guard microphone else { return finish(.microphone) }
            // Right after a call the iPhone is out of reach for a while, and the call screen would only cover that wait.
            let reachable = await phoneAnswers(attempt, within: .seconds(45))
            guard attempt == self.attempt else { return }
            guard reachable else { return finish(.unreachable) }
            guard let peer = VoicePeer(), let offer = peer.offer() else { return finish(.failed) }
            self.peer = peer
            follow(peer)
            dial()
            do {
                let reply = try await ask(.start(sdp: offer), within: .seconds(20))
                guard attempt == self.attempt else { return endSession(reply.session) }
                session = reply.session
                guard let sdp = reply.sdp else {
                    switch reply.problem {
                    case .signedOut: return await stop(.signedOut)
                    case .noMachine: return await stop(.noMachine)
                    default: return await stop(.failed)
                    }
                }
                answer = sdp
                connect()
                endUnlessConnected(within: .seconds(20))
                #if DEBUG
                    beat()
                #endif
            } catch {
                log("iPhone: \(error.localizedDescription)")
                guard attempt == self.attempt else { return }
                await stop(.unreachable)
            }
        }

        /// Without a problem it is a person who hangs up.
        func stop(_ reason: Problem? = nil) async {
            guard running else { return }
            // The end of the call screen comes back as a hang-up, so the reason is kept before it.
            if let reason { problem = reason }
            let attempt = attempt
            if let callID { try? await calls.request(CXTransaction(action: CXEndCallAction(call: callID))) }
            // That hang-up ended this call already, and by now a next one may run.
            guard attempt == self.attempt else { return }
            finish(reason)
        }

        private func finish(_ reason: Problem? = nil) {
            guard running else { return }
            #if DEBUG
                tally()
                beating?.cancel()
            #endif
            log("end: \(reason.map { "\($0)" } ?? "hung up")")
            phase = .idle
            attempt += 1
            clearDeadline()
            if let reason { problem = reason }
            audio?.stop()
            audio = nil
            peer?.close()
            peer = nil
            callID = nil
            provider?.invalidate()
            provider = nil
            endSession(session)
            session = nil
        }

        private func endSession(_ session: WatchVoiceSession?) {
            guard let session else { return }
            // A hung-up call often leaves the iPhone out of reach at once. The system keeps this one and delivers it
            // later, also to an app that does not run; stopping twice is harmless.
            if let stop = try? WatchLink.encode(WatchVoiceAsk.stop(session)) {
                WCSession.default.transferUserInfo([WatchLink.contextKey: stop])
                log("stop handed to the system")
            }
            Task {
                do {
                    let reply = try await ask(.stop(session), within: .seconds(60))
                    log("machine stopped, \(reply.problem?.rawValue ?? "no problem")")
                } catch { log("stop did not arrive: \(error.localizedDescription)") }
            }
        }

        private func dial() {
            let configuration = CXProviderConfiguration()
            configuration.supportedHandleTypes = [.generic]
            configuration.maximumCallsPerCallGroup = 1
            let provider = CXProvider(configuration: configuration)
            provider.setDelegate(self, queue: nil)
            self.provider = provider
            let id = UUID()
            callID = id
            Task {
                do {
                    let handle = CXHandle(type: .generic, value: "Ruimte Voice")
                    try await calls.request(CXTransaction(action: CXStartCallAction(call: id, handle: handle)))
                } catch {
                    log("call refused: \(error.localizedDescription)")
                    guard callID == id else { return }
                    await stop(.failed)
                }
            }
        }

        /// The network of a watch app opens with the audio of its call, so the connection waits for both.
        private func connect() {
            guard active, let answer, let peer else { return }
            self.answer = nil
            // On its own line, since a release build leaves out what a log line works out.
            let accepted = peer.accept(answer: answer)
            log("answer accepted: \(accepted)")
            if !accepted { Task { await stop(.failed) } }
        }

        /// ICE keeps looking for a path without an end, so a call that has none is ended here.
        private func endUnlessConnected(within limit: Duration) {
            guard deadline == nil else { return }
            let reason: Problem = phase == .talking ? .lost : .failed
            deadline = Task {
                try? await Task.sleep(for: limit)
                guard !Task.isCancelled else { return }
                await stop(reason)
            }
        }

        private func clearDeadline() {
            deadline?.cancel()
            deadline = nil
        }

        /// Voice processing takes the echo out, and where it leaves the engine without sound the call goes on without it.
        private func listen(on peer: VoicePeer, processing: Bool) {
            audio?.stop()
            audio = nil
            do {
                let sound = try VoiceSound(peer: peer, processing: processing) { text in
                    Task { @MainActor in self.log(text) }
                }
                sound.chime()
                audio = sound
                log("sound started, \(sound.about)")
            } catch { log("sound failed: \(error)") }
            Task {
                try? await Task.sleep(for: .milliseconds(1_500))
                guard running, self.peer === peer else { return }
                log("after 1.5 s: \(audio?.health ?? "no sound")")
                if processing, audio?.works != true { listen(on: peer, processing: false) }
            }
        }

        private func follow(_ peer: VoicePeer) {
            peer.onNote = { text in Task { @MainActor in self.log(text) } }
            peer.onState = { [weak peer] state in
                Task { @MainActor in
                    self.log("state \(state)")
                    guard let peer, self.peer === peer else { return }
                    switch state {
                    case .connected:
                        self.phase = .talking
                        self.clearDeadline()
                        self.audio?.chime()
                    case .reachable where self.phase == .talking: self.clearDeadline()
                    case .disconnected where self.phase == .talking: self.endUnlessConnected(within: .seconds(5))
                    default: break
                    }
                }
            }
            peer.onClose = { [weak peer] in
                Task { @MainActor in
                    guard let peer, self.peer === peer else { return }
                    await self.stop(.lost)
                }
            }
        }

        #if DEBUG
            private func beat() {
                beating = Task { [weak self] in
                    var beats = 0
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .seconds(2))
                        guard let self, !Task.isCancelled else { return }
                        beats += 1
                        if beats.isMultiple(of: 5) { tally() }
                    }
                }
            }

            private func tally() {
                var usage = rusage()
                getrusage(RUSAGE_SELF, &usage)
                let cpu =
                    Double(usage.ru_utime.tv_sec + usage.ru_stime.tv_sec)
                    + Double(usage.ru_utime.tv_usec + usage.ru_stime.tv_usec) / 1_000_000
                log(
                    "\(audio?.counts ?? "no audio"), cpu \(cpu.formatted(.number.precision(.fractionLength(1)))) s")
            }

            /// Counts, states and times alone, never audio or words.
            private func keep(_ text: String) {
                if lines.isEmpty { lines = Self.earlier() }
                lines.append("\(Date.now.formatted(.iso8601.time(includingFractionalSeconds: true))) \(text)")
                let file = URL.documentsDirectory.appending(path: "voice-call.txt")
                try? lines.joined(separator: "\n").write(to: file, atomically: true, encoding: .utf8)
            }

            /// The log of earlier calls, so a call that fails right after one does not wipe how that one ended.
            private static func earlier() -> [String] {
                let file = URL.documentsDirectory.appending(path: "voice-call.txt")
                let text = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
                return text.split(separator: "\n").suffix(600).map(String.init)
            }
        #endif

        private func log(_ text: @autoclosure () -> String) {
            #if DEBUG
                keep(text())
            #endif
        }

        private func phoneAnswers(_ attempt: Int, within limit: Duration) async -> Bool {
            let began = ContinuousClock.now
            while !WCSession.default.isReachable {
                guard attempt == self.attempt, ContinuousClock.now - began < limit else {
                    log("iPhone not reachable for \(limit)")
                    return false
                }
                try? await Task.sleep(for: .milliseconds(250))
            }
            log("iPhone reachable after \(ContinuousClock.now - began)")
            return true
        }

        /// Only a message that never left is sent again, so a start never runs twice.
        private func ask(_ ask: WatchVoiceAsk, within limit: Duration) async throws -> WatchVoiceAnswer {
            let began = ContinuousClock.now
            while true {
                do { return try await Self.send(ask) } catch let error as WCError where error.code == .notReachable {
                    guard ContinuousClock.now - began < limit else { throw error }
                    try? await Task.sleep(for: .seconds(1))
                }
            }
        }

        private static func send(_ ask: WatchVoiceAsk) async throws -> WatchVoiceAnswer {
            let data = try WatchLink.encode(ask)
            let reply: Data = try await withCheckedThrowingContinuation { continuation in
                WCSession.default.sendMessageData(data) { @Sendable reply in
                    continuation.resume(returning: reply)
                } errorHandler: { @Sendable error in
                    continuation.resume(throwing: error)
                }
            }
            return try WatchLink.decode(WatchVoiceAnswer.self, from: reply)
        }
    }

    extension VoiceCall: @preconcurrency CXProviderDelegate {
        func providerDidReset(_ provider: CXProvider) {
            guard provider === self.provider else { return }
            finish(.lost)
        }

        func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
            do {
                try AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat)
            } catch { log("category failed: \(error)") }
            action.fulfill()
            provider.reportOutgoingCall(with: action.callUUID, connectedAt: .now)
            log("call connected")
        }

        func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
            action.fulfill()
            guard action.callUUID == callID else { return }
            finish()
        }

        func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
            guard let peer else { return }
            log("audio active, route \(audioSession.currentRoute.outputs.map(\.portType.rawValue))")
            listen(on: peer, processing: true)
            active = true
            connect()
        }

        func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) { log("audio inactive") }
    }

    /// The microphone and the speaker of one call. What it counts is touched on the queue of the peer alone.
    nonisolated private final class VoiceSound: @unchecked Sendable {
        /// Packets of 20 ms gathered before the voice starts, against a network that delivers unevenly.
        private static let lead = 5
        /// With more than this waiting, silent packets are dropped until the delay is gone.
        private static let most = 15

        private let engine = AVAudioEngine()
        private let player = AVAudioPlayerNode()
        private let peer: VoicePeer
        private var gathered: [AVAudioPCMBuffer] = []
        private var queued = 0
        private var dry = 0
        private var dropped = 0
        private var loudest: (person: Float, voice: Float) = (0, 0)
        private var taken = 0
        private var chimed = 0
        private var epoch = 0
        private var stopped = false
        private let log: @Sendable (String) -> Void
        private var played = 0
        private var changes: (any NSObjectProtocol)?
        private(set) var about = ""

        init(peer: VoicePeer, processing: Bool, log: @escaping @Sendable (String) -> Void) throws {
            self.peer = peer
            self.log = log
            let input = engine.inputNode
            about = "voice processing off"
            if processing {
                do {
                    try input.setVoiceProcessingEnabled(true)
                    about = "voice processing on"
                } catch { about = "voice processing failed: \(error)" }
            }
            engine.attach(player)
            // The engine stops itself when the route or its format changes, and wants its connections made again.
            changes = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
            ) { [weak self] _ in
                guard let self else { return }
                peer.queue.async { [self] in
                    guard !stopped else { return }
                    log("engine changed, running \(engine.isRunning)")
                    do {
                        try run()
                        log("engine made again, \(formats)")
                        chime()
                    } catch { log("engine did not start again: \(error)") }
                }
            }
            try peer.queue.sync {
                peer.onAudio = { [weak self] buffer in self?.play(buffer) }
                try run()
            }
            about += ", \(formats)"
        }

        private var formats: String {
            let input = engine.inputNode.outputFormat(forBus: 0)
            let output = engine.outputNode.outputFormat(forBus: 0)
            return "input \(Int(input.sampleRate)) Hz \(input.channelCount) channels, "
                + "output \(Int(output.sampleRate)) Hz \(output.channelCount) channels"
        }

        /// Runs on the queue of the peer.
        private func run() throws {
            // What was scheduled reports back as done when the player stops, which says nothing of the speaker.
            epoch += 1
            queued = 0
            gathered = []
            player.stop()
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            engine.disconnectNodeOutput(player)
            engine.connect(player, to: engine.mainMixerNode, format: VoicePeer.pcm)
            let format = engine.inputNode.outputFormat(forBus: 0)
            var resampler: AVAudioConverter?
            if format.sampleRate != VoicePeer.pcm.sampleRate,
                let mono = AVAudioFormat(standardFormatWithSampleRate: format.sampleRate, channels: 1)
            {
                resampler = AVAudioConverter(from: mono, to: VoicePeer.pcm)
            }
            nonisolated(unsafe) let converter = resampler
            engine.inputNode.installTap(onBus: 0, bufferSize: 960, format: format) { [weak self] buffer, _ in
                self?.heard(buffer, converter)
            }
            engine.prepare()
            try engine.start()
            player.play()
        }

        /// Whether the microphone delivers and the chime at the start was played.
        var works: Bool { peer.queue.sync { taken > 0 && chimed > 0 } }

        /// Two short notes, which tell a person that the sound works and the log that the speaker takes it.
        func chime() {
            peer.queue.async { [self] in
                let count = 14_400
                guard let buffer = AVAudioPCMBuffer(pcmFormat: VoicePeer.pcm, frameCapacity: UInt32(count)) else {
                    return
                }
                buffer.frameLength = UInt32(count)
                for i in 0..<count {
                    let note = Float(i % 7_200) / 7_200
                    let pitch: Float = i < 7_200 ? 660 : 880
                    buffer.floatChannelData![0][i] =
                        0.3 * sin(2 * .pi * pitch * Float(i) / 48_000) * sin(.pi * note)
                }
                let now = epoch
                player.scheduleBuffer(buffer, completionCallbackType: .dataConsumed) { [weak self] _ in
                    guard let self else { return }
                    peer.queue.async { [self] in if epoch == now { chimed += 1 } }
                }
            }
        }

        var health: String {
            peer.queue.sync {
                "running \(engine.isRunning), player \(player.isPlaying), microphone \(taken) buffers, "
                    + "chimes \(chimed), output \(Int(engine.outputNode.outputFormat(forBus: 0).sampleRate)) Hz, played \(played) packets"
            }
        }

        func stop() {
            if let changes { NotificationCenter.default.removeObserver(changes) }
            peer.queue.sync {
                stopped = true
                engine.inputNode.removeTap(onBus: 0)
                player.stop()
                engine.stop()
            }
        }

        /// Reads and clears the loudest sample of either side.
        var counts: String {
            peer.queue.sync {
                defer { loudest = (0, 0) }
                let levels = [loudest.person, loudest.voice].map { $0.formatted(.number.precision(.fractionLength(4))) }
                return
                    "in \(peer.packetsIn), out \(peer.packetsOut), queued \(queued), dry \(dry), dropped \(dropped), "
                    + "mic \(levels[0]), voice \(levels[1])"
            }
        }

        private func heard(_ buffer: AVAudioPCMBuffer, _ resampler: AVAudioConverter?) {
            guard let channel = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
            var samples = Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
            if let resampler { samples = Self.resample(samples, resampler) }
            let level = samples.reduce(0) { max($0, abs($1)) }
            peer.queue.async { [self] in
                taken += 1
                loudest.person = max(loudest.person, level)
            }
            peer.send(samples)
        }

        private static func resample(_ samples: [Float], _ converter: AVAudioConverter) -> [Float] {
            let ratio = converter.outputFormat.sampleRate / converter.inputFormat.sampleRate
            guard
                let input = AVAudioPCMBuffer(
                    pcmFormat: converter.inputFormat, frameCapacity: UInt32(samples.count)),
                let output = AVAudioPCMBuffer(
                    pcmFormat: converter.outputFormat, frameCapacity: UInt32(Double(samples.count) * ratio) + 64)
            else { return [] }
            input.frameLength = UInt32(samples.count)
            samples.withUnsafeBufferPointer {
                input.floatChannelData![0].update(from: $0.baseAddress!, count: $0.count)
            }
            guard VoicePeer.convert(converter, input, output) else { return [] }
            return Array(UnsafeBufferPointer(start: output.floatChannelData![0], count: Int(output.frameLength)))
        }

        /// Runs on the queue of the peer.
        private func play(_ buffer: AVAudioPCMBuffer) {
            let samples = UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength))
            let level = samples.reduce(0) { max($0, abs($1)) }
            loudest.voice = max(loudest.voice, level)
            if queued > Self.most, level < 0.002 {
                dropped += 1
                return
            }
            gathered.append(buffer)
            guard queued > 0 || gathered.count >= Self.lead else { return }
            let now = epoch
            for buffer in gathered {
                queued += 1
                player.scheduleBuffer(buffer, completionCallbackType: .dataConsumed) { [weak self] _ in
                    guard let self else { return }
                    peer.queue.async { [self] in
                        guard epoch == now else { return }
                        queued -= 1
                        played += 1
                        if queued == 0 { dry += 1 }
                    }
                }
            }
            gathered = []
        }
    }

    /// Starts Voice where it stands. The call screen of the system covers the page once the iPhone answers, so until
    /// then the button itself says that it works on it, and a second press ends it.
    struct VoiceButton: View {
        var round = false
        @State private var call = VoiceCall.shared

        private var title: LocalizedStringKey {
            guard call.running else { return "Voice" }
            return call.phase == .talking ? "Hang up" : "Connecting"
        }

        var body: some View {
            Button {
                Task { if call.running { await call.stop() } else { await call.start() } }
            } label: {
                HStack(spacing: 6) {
                    if !call.running {
                        WatchIcon(name: "mic", size: round ? 19 : 17)
                    } else if call.phase == .talking {
                        WatchIcon(name: "x", size: round ? 19 : 17).foregroundStyle(WatchStyle.errorText)
                    } else {
                        Spinner(size: 15).foregroundStyle(WatchStyle.running)
                    }
                    if !round { Text(title) }
                }
            }
            .buttonStyle(.watch(round ? .round : .plain))
            .accessibilityLabel(Text(title))
        }
    }

    extension View {
        /// Says why Voice ended when nobody hung up.
        func voiceProblem() -> some View { modifier(VoiceProblem()) }
    }

    private struct VoiceProblem: ViewModifier {
        @State private var call = VoiceCall.shared

        func body(content: Content) -> some View {
            content.alert(
                "Voice stopped",
                isPresented: Binding {
                    call.problem != nil
                } set: {
                    if !$0 { call.problem = nil }
                }
            ) {
                Button("OK") {}
            } message: {
                if let problem = call.problem { Text(problem.text) }
            }
        }
    }
#endif
