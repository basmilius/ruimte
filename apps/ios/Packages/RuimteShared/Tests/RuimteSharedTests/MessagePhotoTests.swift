import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import XCTest

@testable import RuimteShared

final class MessagePhotoTests: XCTestCase {
    func testAPhotoInTheFormatOfThePhoneBecomesAJPEG() throws {
        let file = try XCTUnwrap(Bundle.module.url(forResource: "photo", withExtension: "heic"))
        let photo = try XCTUnwrap(MessagePhoto(Data(contentsOf: file), room: MessageLimits.bytes))
        XCTAssertEqual(photo.mime, "image/jpeg")
        XCTAssertEqual(photo.name("Photo 1.heic"), "Photo 1.jpeg")
        XCTAssertEqual(try size(photo.data), CGSize(width: 64, height: 32))
    }

    func testALargePhotoShrinksToItsLongSide() throws {
        let photo = try XCTUnwrap(MessagePhoto(picture(.jpeg, width: 3000, height: 4000), room: MessageLimits.bytes))
        XCTAssertEqual(photo.type, .jpeg)
        XCTAssertEqual(try size(photo.data), CGSize(width: 1536, height: 2048))
    }

    func testAPhotoTakenOnItsSideStandsUprightAfterShrinking() throws {
        let sideways = try picture(.jpeg, width: 4000, height: 3000, [kCGImagePropertyOrientation: 6])
        let photo = try XCTUnwrap(MessagePhoto(sideways, room: MessageLimits.bytes))
        XCTAssertEqual(try size(photo.data), CGSize(width: 1536, height: 2048))
    }

    func testAPictureTheAgentCanSeeThatFitsStaysAsItIs() throws {
        for (type, width) in [(UTType.png, 2868), (.jpeg, 2048), (.gif, 2100)] {
            let data = try picture(type, width: width, height: 100)
            let photo = try XCTUnwrap(MessagePhoto(data, room: MessageLimits.bytes))
            XCTAssertEqual(photo.data, data, type.identifier)
            XCTAssertEqual(photo.type, type)
        }
    }

    func testAScreenshotWithoutRoomInTheMessageShrinks() throws {
        let data = try picture(.png, width: 1320, height: 2868)
        let photo = try XCTUnwrap(MessagePhoto(data, room: data.count - 1))
        XCTAssertEqual(photo.type, .jpeg)
        XCTAssertEqual(photo.name("Screenshot.png"), "Screenshot.jpeg")
        XCTAssertEqual(try size(photo.data).height, 2048)
    }

    func testTransparencyTurnsWhite() throws {
        let clear = try picture(.tiff, width: 20, height: 20, color: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 0))
        let photo = try XCTUnwrap(MessagePhoto(clear, room: MessageLimits.bytes))
        let source = try XCTUnwrap(CGImageSourceCreateWithData(photo.data as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = CGContext(
            data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        context?.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        XCTAssertGreaterThan(pixel[0], 250)
    }

    func testDataThatIsNoPictureIsLeftToTheCaller() {
        XCTAssertNil(MessagePhoto(Data("<svg/>".utf8), room: MessageLimits.bytes))
    }

    func testANameKeepsWhatIsNoExtensionOfAPicture() throws {
        let photo = try XCTUnwrap(MessagePhoto(picture(.png, width: 10, height: 10), room: MessageLimits.bytes))
        XCTAssertEqual(photo.name("Photo 1"), "Photo 1.png")
        XCTAssertEqual(photo.name("Version 1.2"), "Version 1.2.png")
        XCTAssertEqual(photo.name("Shot.PNG"), "Shot.PNG")
    }

    private func picture(
        _ type: UTType, width: Int, height: Int, _ properties: [CFString: Any] = [:],
        color: CGColor = CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)
    ) throws -> Data {
        let context = try XCTUnwrap(
            CGContext(
                data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.setFillColor(color)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let data = NSMutableData()
        let destination = try XCTUnwrap(
            CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try XCTUnwrap(context.makeImage()), properties as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return data as Data
    }

    private func size(_ data: Data) throws -> CGSize {
        let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
        let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
        return CGSize(width: image.width, height: image.height)
    }
}
