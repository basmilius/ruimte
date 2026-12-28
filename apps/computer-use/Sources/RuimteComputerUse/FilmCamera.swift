import ComputerUseCore
import CoreMedia
import CoreVideo
import Foundation
@preconcurrency import ScreenCaptureKit
import Synchronization
import VideoToolbox

/// Photographs the window over and over and hands what changed to the encoder. A `SCStream` would send only changes by
/// itself, but macOS draws a sharing mark over the buttons of every window in one, on the Mac as well as in the picture.
/// `queue` owns everything below it.
final class FilmCamera: @unchecked Sendable {
    private static let framesPerSecond = 30
    /// Between two photos of a window at rest, which is how late a movement can start to show.
    private static let restingPause: Duration = .milliseconds(100)
    private static let restsAfter: Duration = .seconds(1)
    /// The last frame of a movement is a rough one, so a picture that came to rest is sent again this often, this many times.
    private static let polishAfter: DispatchTimeInterval = .milliseconds(200)
    private static let polishes = 3

    private let feed: FilmFeed
    private let aim = Mutex<WindowCapture.Aim?>(nil)
    private let queue = DispatchQueue(label: "app.ruimte.computer-use.film", qos: .userInitiated)

    private var encoder: FilmEncoder?
    private var last: CVPixelBuffer?
    private var keyFrameWanted = false
    private var sequence: UInt32 = 0
    private var movement = 0

    init(feed: FilmFeed) {
        self.feed = feed
    }

    /// Nil films nothing.
    func point(at next: WindowCapture.Aim?) {
        next?.configuration.pixelFormat = kCVPixelFormatType_32BGRA
        next?.configuration.colorSpaceName = CGColorSpace.sRGB
        aim.withLock { $0 = next }
    }

    /// Films until the feed ends.
    @concurrent
    func run() async {
        let framePause = Duration.seconds(1) / Self.framesPerSecond
        var movedAt = ContinuousClock.now
        while !feed.ended {
            let began = ContinuousClock.now
            if await shoot() {
                movedAt = began
            }
            let pause = began - movedAt < Self.restsAfter ? framePause : Self.restingPause
            try? await Task.sleep(until: began + pause, tolerance: .milliseconds(1))
        }
    }

    func requestKeyFrame() {
        queue.async { [self] in
            keyFrameWanted = true
            // A window at rest sends no frame of its own to put it in.
            if let last {
                encode(last)
            }
        }
    }

    /// Whether the window looks different from the photo before.
    private func shoot() async -> Bool {
        guard let aim = aim.withLock({ $0 }),
              let photo = try? await SCScreenshotManager.captureSampleBuffer(contentFilter: aim.filter, configuration: aim.configuration),
              let taken = photo.imageBuffer else {
            return false
        }
        // Nobody else has this photo, so handing it to the queue is safe.
        nonisolated(unsafe) let buffer = taken
        let reach = Int(JPEG.cornerReach * Double(aim.configuration.width) / Double(max(1, aim.region.width)))
        return await withCheckedContinuation { done in
            queue.async { [self] in
                done.resume(returning: take(buffer, cornerReach: reach))
            }
        }
    }

    // MARK: - On `queue`

    private func take(_ buffer: CVPixelBuffer, cornerReach: Int) -> Bool {
        fillCorners(of: buffer, reach: cornerReach)
        if let last, Self.same(last, buffer) {
            return false
        }
        last = buffer
        encode(buffer)
        movement &+= 1
        polish(after: movement, left: Self.polishes)
        return true
    }

    private static func same(_ one: CVPixelBuffer, _ other: CVPixelBuffer) -> Bool {
        let bytes = CVPixelBufferGetBytesPerRow(one) * CVPixelBufferGetHeight(one)
        guard CVPixelBufferGetWidth(one) == CVPixelBufferGetWidth(other),
              bytes == CVPixelBufferGetBytesPerRow(other) * CVPixelBufferGetHeight(other),
              CVPixelBufferLockBaseAddress(one, .readOnly) == kCVReturnSuccess else {
            return false
        }
        defer {
            CVPixelBufferUnlockBaseAddress(one, .readOnly)
        }
        guard CVPixelBufferLockBaseAddress(other, .readOnly) == kCVReturnSuccess else {
            return false
        }
        defer {
            CVPixelBufferUnlockBaseAddress(other, .readOnly)
        }
        guard let first = CVPixelBufferGetBaseAddress(one), let second = CVPixelBufferGetBaseAddress(other) else {
            return false
        }
        // Both are locked, and `bytes` is the size of each.
        return memcmp(first, second, bytes) == 0
    }

    private func polish(after movement: Int, left: Int) {
        guard left > 0 else {
            return
        }
        queue.asyncAfter(deadline: .now() + Self.polishAfter) { [weak self] in
            guard let self, self.movement == movement, let last else {
                return
            }
            encode(last)
            polish(after: movement, left: left - 1)
        }
    }

    private func encode(_ buffer: CVPixelBuffer) {
        let width = CVPixelBufferGetWidth(buffer)
        let height = CVPixelBufferGetHeight(buffer)
        if encoder?.width != width || encoder?.height != height {
            encoder = FilmEncoder(width: width, height: height, framesPerSecond: Self.framesPerSecond) { [weak self] data, isKey in
                guard let self else {
                    return
                }
                queue.async {
                    self.send(data, isKey: isKey, width: width, height: height)
                }
            }
        }
        encoder?.encode(buffer, keyFrame: keyFrameWanted)
        keyFrameWanted = false
    }

    private func send(_ data: Data, isKey: Bool, width: Int, height: Int) {
        // One that was still in the encoder of the size before this one would only be a gap to the reader.
        guard encoder?.width == width, encoder?.height == height else {
            return
        }
        feed.sendFrame(FilmWire.frame(sequence: sequence, width: width, height: height, data: data), isKey: isKey)
        sequence &+= 1
    }

    private func fillCorners(of buffer: CVPixelBuffer, reach: Int) {
        guard CVPixelBufferLockBaseAddress(buffer, []) == kCVReturnSuccess else {
            return
        }
        defer {
            CVPixelBufferUnlockBaseAddress(buffer, [])
        }
        guard let base = CVPixelBufferGetBaseAddress(buffer) else {
            return
        }
        CornerFill.apply(
            to: base.assumingMemoryBound(to: UInt8.self),
            width: CVPixelBufferGetWidth(buffer),
            height: CVPixelBufferGetHeight(buffer),
            bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
            reach: reach
        )
    }
}

/// H.264 of one size, in Annex-B, every frame out as soon as it is in.
final class FilmEncoder: @unchecked Sendable {
    let width: Int
    let height: Int
    private let onFrame: @Sendable (Data, Bool) -> Void
    private var session: VTCompressionSession?
    private var first = true

    init?(width: Int, height: Int, framesPerSecond: Int, onFrame: @escaping @Sendable (Data, Bool) -> Void) {
        self.width = width
        self.height = height
        self.onFrame = onFrame
        let created = VTCompressionSessionCreate(
            allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264,
            encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil,
            outputCallback: nil, refcon: nil, compressionSessionOut: &session
        )
        guard created == noErr, let session else {
            return nil
        }
        // Enough for small text at the sizes a card asks for, and a third of it on a small window.
        let bitsPerSecond = max(1_500_000, min(5_000_000, width * height * 3))
        let properties: [CFString: Any] = [
            kVTCompressionPropertyKey_RealTime: true,
            kVTCompressionPropertyKey_ProfileLevel: kVTProfileLevel_H264_High_AutoLevel,
            kVTCompressionPropertyKey_AllowFrameReordering: false,
            kVTCompressionPropertyKey_ExpectedFrameRate: framesPerSecond,
            kVTCompressionPropertyKey_AverageBitRate: bitsPerSecond,
            // A reader that needs a key frame asks for one, so they do not have to come by the clock.
            kVTCompressionPropertyKey_MaxKeyFrameInterval: 3_600,
            kVTCompressionPropertyKey_ColorPrimaries: kCVImageBufferColorPrimaries_ITU_R_709_2,
            kVTCompressionPropertyKey_TransferFunction: kCVImageBufferTransferFunction_ITU_R_709_2,
            kVTCompressionPropertyKey_YCbCrMatrix: kCVImageBufferYCbCrMatrix_ITU_R_709_2,
        ]
        VTSessionSetProperties(session, propertyDictionary: properties as CFDictionary)
    }

    deinit {
        if let session {
            VTCompressionSessionInvalidate(session)
        }
    }

    func encode(_ buffer: CVPixelBuffer, keyFrame: Bool) {
        guard let session else {
            return
        }
        let forced = keyFrame || first
        first = false
        let onFrame = self.onFrame
        VTCompressionSessionEncodeFrame(
            session, imageBuffer: buffer, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), duration: .invalid,
            frameProperties: forced ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil, infoFlagsOut: nil
        ) { status, _, sample in
            guard status == noErr, let sample, let (data, isKey) = Self.accessUnit(of: sample) else {
                return
            }
            onFrame(data, isKey)
        }
    }

    private static func accessUnit(of sample: CMSampleBuffer) -> (Data, Bool)? {
        guard let block = sample.dataBuffer, let format = sample.formatDescription, let encoded = try? block.dataBytes() else {
            return nil
        }
        let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
        let isKey = attachments?.first?[kCMSampleAttachmentKey_NotSync] as? Bool != true
        var count = 0
        var lengthBytes: Int32 = 4
        guard CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
            format, parameterSetIndex: 0, parameterSetPointerOut: nil, parameterSetSizeOut: nil,
            parameterSetCountOut: &count, nalUnitHeaderLengthOut: &lengthBytes
        ) == noErr else {
            return nil
        }
        var sets: [Data] = []
        for i in 0..<(isKey ? count : 0) {
            var bytes: UnsafePointer<UInt8>?
            var size = 0
            guard CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                format, parameterSetIndex: i, parameterSetPointerOut: &bytes, parameterSetSizeOut: &size,
                parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil
            ) == noErr, let bytes else {
                return nil
            }
            sets.append(Data(bytes: bytes, count: size))
        }
        return AnnexB.accessUnit(lengthPrefixed: encoded, lengthBytes: Int(lengthBytes), parameterSets: sets).map { ($0, isKey) }
    }
}
