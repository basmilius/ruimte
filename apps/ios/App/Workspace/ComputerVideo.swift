import AVFoundation
import SwiftUI
import UIKit
import VideoToolbox

/// A decoded picture, which nothing writes to once the decoder handed it over.
struct ComputerVideoPicture: @unchecked Sendable {
    let buffer: CVPixelBuffer
}

/// The last picture of a window's video, on every view that shows it: the card and the page over it stand at once.
@MainActor final class ComputerVideoScreen {
    private(set) var latest: ComputerVideoPicture?
    private let views = NSHashTable<ComputerVideoView>.weakObjects()

    func show(_ picture: ComputerVideoPicture) {
        latest = picture
        for view in views.allObjects { view.draw(picture) }
    }

    func add(_ view: ComputerVideoView) {
        guard !views.contains(view) else { return }
        views.add(view)
        if let latest { view.draw(latest) }
    }
}

/// Which frames can be decoded: a machine behind on its link skips to the next key frame, and a frame after a gap
/// lacks what it refers to.
struct ComputerVideoGate {
    private var awaitsKeyFrame = true
    private var last: Int?

    mutating func accepts(sequence: Int, keyFrame: Bool) -> Bool {
        if let last, sequence != last + 1 { awaitsKeyFrame = true }
        last = sequence
        if keyFrame { awaitsKeyFrame = false }
        return !awaitsKeyFrame
    }
}

/// Decodes the video of one watch away from the main thread and hands over each picture on it.
@MainActor final class ComputerVideoDecoder {
    private let queue = DispatchQueue(label: "app.ruimte.computer-video", qos: .userInteractive)
    private let stream = H264Stream()
    private let painted: (ComputerVideoPicture) -> Void
    private let failed: () -> Void
    private var gate = ComputerVideoGate()
    private var closed = false

    init(painted: @escaping (ComputerVideoPicture) -> Void, failed: @escaping () -> Void) {
        self.painted = painted
        self.failed = failed
    }

    func push(_ data: Data, sequence: Int, keyFrame: Bool) {
        guard !closed, gate.accepts(sequence: sequence, keyFrame: keyFrame) else { return }
        queue.async { [stream, weak self] in
            let picture = stream.decode(data)
            // The main queue keeps the order of the pictures, which a task per picture would not.
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.receive(picture) } }
        }
    }

    func close() {
        closed = true
        queue.async { [stream] in stream.close() }
    }

    private func receive(_ picture: ComputerVideoPicture?) {
        guard !closed else { return }
        if let picture {
            painted(picture)
        } else {
            closed = true
            failed()
        }
    }
}

/// An H.264 Annex-B stream through VideoToolbox. Only the queue of its decoder touches it.
final class H264Stream: @unchecked Sendable {
    private var session: VTDecompressionSession?
    private var format: CMVideoFormatDescription?
    private var parameterSets: [Data] = []

    /// The picture of one access unit, or nil when it cannot be decoded.
    func decode(_ data: Data) -> ComputerVideoPicture? {
        var sets: [Data] = []
        var units = Data()
        for unit in Self.units(of: data) {
            switch unit[unit.startIndex] & 0x1f {
            case 7, 8: sets.append(Data(unit))
            default:
                withUnsafeBytes(of: UInt32(unit.count).bigEndian) { units.append(contentsOf: $0) }
                units.append(unit)
            }
        }
        if !sets.isEmpty, sets != parameterSets || session == nil { open(sets) }
        guard let session, let format, let sample = Self.sample(units, format: format) else { return nil }

        var picture: ComputerVideoPicture?
        // Without the asynchronous flag the handler runs before the call returns.
        let status = VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: [], infoFlagsOut: nil) {
            status, _, buffer, _, _ in
            if status == noErr, let buffer { picture = ComputerVideoPicture(buffer: buffer) }
        }
        return status == noErr ? picture : nil
    }

    func close() {
        if let session { VTDecompressionSessionInvalidate(session) }
        session = nil
        format = nil
        parameterSets = []
    }

    private func open(_ sets: [Data]) {
        close()
        guard let format = Self.format(sets) else { return }
        // A surface goes to the screen without a copy.
        let attributes = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary] as CFDictionary
        var opened: VTDecompressionSession?
        guard
            VTDecompressionSessionCreate(
                allocator: nil, formatDescription: format, decoderSpecification: nil, imageBufferAttributes: attributes,
                outputCallback: nil, decompressionSessionOut: &opened) == noErr, let opened
        else { return }
        VTSessionSetProperty(opened, key: kVTDecompressionPropertyKey_RealTime, value: kCFBooleanTrue)
        session = opened
        self.format = format
        parameterSets = sets
    }

    /// The NAL units between the start codes, without the zero bytes that pad one.
    static func units(of data: Data) -> [Data] {
        let bytes = [UInt8](data)
        var units: [Data] = []
        var start: Int?
        func end(at index: Int) {
            guard let from = start else { return }
            var to = index
            while to > from, bytes[to - 1] == 0 { to -= 1 }
            if to > from { units.append(Data(bytes[from..<to])) }
        }
        var index = 0
        while index + 2 < bytes.count {
            if bytes[index + 2] > 1 {
                index += 3
            } else if bytes[index] == 0, bytes[index + 1] == 0, bytes[index + 2] == 1 {
                end(at: index)
                start = index + 3
                index += 3
            } else {
                index += 1
            }
        }
        end(at: bytes.count)
        return units
    }

    private static func format(_ sets: [Data]) -> CMVideoFormatDescription? {
        let pointers = sets.map { set in
            let copy = UnsafeMutablePointer<UInt8>.allocate(capacity: set.count)
            set.copyBytes(to: copy, count: set.count)
            return UnsafePointer(copy)
        }
        defer { for pointer in pointers { pointer.deallocate() } }
        var format: CMVideoFormatDescription?
        CMVideoFormatDescriptionCreateFromH264ParameterSets(
            allocator: nil, parameterSetCount: sets.count, parameterSetPointers: pointers,
            parameterSetSizes: sets.map(\.count), nalUnitHeaderLength: 4, formatDescriptionOut: &format)
        return format
    }

    private static func sample(_ units: Data, format: CMVideoFormatDescription) -> CMSampleBuffer? {
        guard !units.isEmpty, let block = try? CMBlockBuffer(length: units.count),
            (try? units.withUnsafeBytes({ try block.replaceDataBytes(with: $0) })) != nil
        else { return nil }
        return try? CMSampleBuffer(
            dataBuffer: block, formatDescription: format, numSamples: 1, sampleTimings: [],
            sampleSizes: [units.count])
    }
}

/// Draws the video of a window, stretched over its bounds.
final class ComputerVideoView: UIView {
    override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }

    private var display: AVSampleBufferDisplayLayer { layer as! AVSampleBufferDisplayLayer }

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        display.videoGravity = .resize
        // Somebody glancing at an agent watches no film: the phone goes to sleep as it always does.
        display.preventsDisplaySleepDuringVideoPlayback = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func draw(_ picture: ComputerVideoPicture) {
        guard let format = try? CMVideoFormatDescription(imageBuffer: picture.buffer),
            let sample = try? CMSampleBuffer(
                imageBuffer: picture.buffer, formatDescription: format,
                sampleTiming: CMSampleTimingInfo(
                    duration: .invalid, presentationTimeStamp: .zero, decodeTimeStamp: .invalid))
        else { return }
        sample.sampleAttachments[0][.displayImmediately] = true
        let renderer = display.sampleBufferRenderer
        // The system takes the renderer from an app in the background.
        if renderer.status == .failed || renderer.requiresFlushToResumeDecoding { renderer.flush() }
        renderer.enqueue(sample)
    }
}

struct ComputerVideo: UIViewRepresentable {
    let screen: ComputerVideoScreen

    func makeUIView(context: Context) -> ComputerVideoView { ComputerVideoView() }

    func updateUIView(_ view: ComputerVideoView, context: Context) { screen.add(view) }
}

/// The video with the zoom of any other picture.
struct ComputerVideoZoom: UIViewRepresentable {
    let screen: ComputerVideoScreen
    let name: String
    let size: CGSize

    func makeCoordinator() -> ComputerVideoView { ComputerVideoView() }

    func makeUIView(context: Context) -> ZoomingImageView { ZoomingImageView() }

    func updateUIView(_ view: ZoomingImageView, context: Context) {
        view.imageView.accessibilityLabel = name
        view.show(context.coordinator, size: size)
        screen.add(context.coordinator)
    }
}
