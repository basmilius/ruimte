import CoreGraphics
import Foundation
import ImageIO
import Testing

@testable import ComputerUseCore

@Suite struct CornerFillTests {
    /// A dark window with see-through round corners, as macOS captures one.
    private func window() throws -> CGImage {
        let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try #require(
            CGContext(
                data: nil, width: 200, height: 120, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setFillColor(CGColor(srgbRed: 0.1, green: 0.1, blue: 0.1, alpha: 1))
        context.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 200, height: 120), cornerWidth: 26, cornerHeight: 26, transform: nil))
        context.fillPath()
        return try #require(context.makeImage())
    }

    private func corner(of data: Data) throws -> UInt8 {
        let source = try #require(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        var pixel: [UInt8] = [0, 0, 0, 0]
        let space = try #require(CGColorSpace(name: CGColorSpace.sRGB))
        try pixel.withUnsafeMutableBytes { bytes in
            let context = try #require(
                CGContext(
                    data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: space,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        return pixel[0]
    }

    @Test func fillsTheRoundCornersWithTheWindowItself() throws {
        let data = try #require(JPEG.data(window(), cornerReach: JPEG.cornerReach))
        #expect(try corner(of: data) < 60)
    }
}
