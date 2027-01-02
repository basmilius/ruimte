import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

public enum PNG {
    public static func data(_ image: CGImage) -> Data? {
        ImageData.encoded(image, as: .png)
    }

    public static func write(_ image: CGImage, to url: URL) throws {
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
            throw AgentError("could not create \(url.path)")
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw AgentError("could not write \(url.path)")
        }
    }
}

public enum JPEG {
    /// Enough to read small text in a window, at about a tenth of the bytes of a PNG.
    public static let quality = 0.7

    /// Past the see-through corner of a window with the roundest corners macOS draws, in points.
    public static let cornerReach = 12.0

    /// JPEG has no transparency and turns the round corners of a window white, so its own pixels from
    /// `cornerReach` pixels further in go under them.
    public static func data(_ image: CGImage, cornerReach: Double = 0) -> Data? {
        ImageData.encoded(filled(image, reach: cornerReach) ?? image, as: .jpeg, options: [kCGImageDestinationLossyCompressionQuality: quality])
    }

    private static func filled(_ image: CGImage, reach: Double) -> CGImage? {
        guard reach > 0, let space = CGColorSpace(name: CGColorSpace.sRGB) else {
            return nil
        }
        let context = CGContext(
            data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
            space: image.colorSpace?.model == .rgb ? image.colorSpace ?? space : space,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        )
        let whole = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        context?.draw(image, in: whole.insetBy(dx: -reach, dy: -reach))
        context?.draw(image, in: whole)
        return context?.makeImage()
    }
}

private enum ImageData {
    static func encoded(_ image: CGImage, as type: UTType, options: [CFString: Any] = [:]) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else {
            return nil
        }
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }
}

public struct CaptureResult: Sendable {
    public let path: String
    public let pixelWidth: Int
    public let pixelHeight: Int
    /// Top-left of the captured area in global screen points, the space AX and CGEvent use.
    public let origin: CGPoint
    public let pointSize: CGSize

    public init(path: String, pixelWidth: Int, pixelHeight: Int, origin: CGPoint, pointSize: CGSize) {
        self.path = path
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
        self.origin = origin
        self.pointSize = pointSize
    }

    /// Screenshot pixels per screen point.
    public var scale: Double {
        pointSize.width > 0 ? Double(pixelWidth) / Double(pointSize.width) : 1
    }

    public func screenPoint(pixelX: Double, pixelY: Double) -> CGPoint {
        CGPoint(x: origin.x + pixelX / scale, y: origin.y + pixelY / scale)
    }

    public var json: [String: Any] {
        [
            "path": path,
            "width": pixelWidth,
            "height": pixelHeight,
            "scale": (scale * 10_000).rounded() / 10_000,
            "origin": ["x": Double(origin.x), "y": Double(origin.y)],
        ]
    }
}
