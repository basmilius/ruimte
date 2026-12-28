import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// A picture as a message takes it: in a format every agent can see, and small enough that several fit in one message.
public struct MessagePhoto: Sendable {
    public static let longSide = 2048

    public let data: Data
    public let type: UTType

    /// `room` is what the message has left, in bytes. Nil for data that holds no readable picture.
    public init?(_ data: Data, room: Int) {
        // The type comes from the bytes, since a picker may name another one than it hands over.
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
            let type = (CGImageSourceGetType(source) as String?).flatMap({ UTType($0) })
        else { return nil }
        if Self.stays(source, type: type, fits: data.count <= room) {
            self.data = data
            self.type = type
        } else {
            guard let jpeg = Self.jpeg(source) else { return nil }
            self.data = jpeg
            self.type = .jpeg
        }
    }

    public var mime: String { type.preferredMIMEType ?? "application/octet-stream" }

    /// `original` with the extension of the format the picture is in now.
    public func name(_ original: String) -> String {
        let given = UTType(filenameExtension: (original as NSString).pathExtension)
        if given == type { return original }
        let base = given?.conforms(to: .image) == true ? (original as NSString).deletingPathExtension : original
        return base + "." + (type.preferredFilenameExtension ?? "jpg")
    }

    private static func stays(_ source: CGImageSource, type: UTType, fits: Bool) -> Bool {
        switch type {
        // A JPEG would lose the animation.
        case .gif: true
        // A screenshot is a PNG, and its small text suffers from scaling down.
        case .png: fits
        case .jpeg, .webP: fits && (CGImageSourceGetCount(source) > 1 || pixels(source) <= longSide)
        default: false
        }
    }

    private static func pixels(_ source: CGImageSource) -> Int {
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let width = properties?[kCGImagePropertyPixelWidth] as? Int ?? 0
        let height = properties?[kCGImagePropertyPixelHeight] as? Int ?? 0
        return max(width, height)
    }

    private static func jpeg(_ source: CGImageSource) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: longSide,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        guard
            let image = CGImageSourceCreateThumbnailAtIndex(
                source, CGImageSourceGetPrimaryImageIndex(source), options as CFDictionary),
            let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        // JPEG has no transparency, which would come out black.
        let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        context.fill(bounds)
        context.draw(image, in: bounds)
        let encoded = NSMutableData()
        guard let flat = context.makeImage(),
            let destination = CGImageDestinationCreateWithData(encoded, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(
            destination, flat, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? encoded as Data : nil
    }
}
