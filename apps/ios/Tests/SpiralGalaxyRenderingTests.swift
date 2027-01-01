import Metal
import XCTest

@testable import Ruimte

final class SpiralGalaxyRenderingTests: XCTestCase {
    private static let width = 200
    private static let height = 150

    func testTheCoreOutshinesTheEdgeOfTheSky() throws {
        let pixels = try render(time: 4, reveal: 1)
        let core = brightness(of: pixels, x: 90..<110, y: 65..<85)
        let corner = brightness(of: pixels, x: 0..<20, y: 0..<20)
        XCTAssertGreaterThan(core, 100)
        XCTAssertGreaterThan(core, corner * 3)
    }

    func testTheGalaxyStartsInTheDark() throws {
        let start = brightness(of: try render(time: 0, reveal: 0), x: 0..<Self.width, y: 0..<Self.height)
        let there = brightness(of: try render(time: 0, reveal: 1), x: 0..<Self.width, y: 0..<Self.height)
        XCTAssertLessThan(start, there / 4)
    }

    func testTimeTurnsTheGalaxyAndTravelMovesTheCamera() throws {
        let still = try render(time: 4, reveal: 1)
        XCTAssertEqual(still, try render(time: 4, reveal: 1))
        XCTAssertNotEqual(still, try render(time: 8, reveal: 1))
        XCTAssertNotEqual(still, try render(time: 4, travel: 12, reveal: 1))
    }

    /// The mean of a part of the picture, from 0 to 255.
    private func brightness(of pixels: [UInt8], x: Range<Int>, y: Range<Int>) -> Double {
        var sum = 0
        for row in y {
            for column in x {
                let start = (row * Self.width + column) * 4
                sum += Int(pixels[start]) + Int(pixels[start + 1]) + Int(pixels[start + 2])
            }
        }
        return Double(sum) / Double(x.count * y.count * 3)
    }

    private func render(time: Double, travel: Double? = nil, reveal: Double) throws -> [UInt8] {
        let renderer = try XCTUnwrap(SpiralGalaxyRenderer())
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: SpiralGalaxyRenderer.pixelFormat, width: Self.width, height: Self.height, mipmapped: false)
        descriptor.usage = .renderTarget
        descriptor.storageMode = .shared
        let target = try XCTUnwrap(renderer.device.makeTexture(descriptor: descriptor))
        let framing = SpiralGalaxyRenderer.Framing(center: CGPoint(x: 100, y: 75), scale: 60, roll: -24, sky: 150)
        let command = try XCTUnwrap(
            renderer.draw(
                into: target, scale: 1, framing: framing, ground: .zero, time: time, travel: travel ?? time,
                reveal: reveal))
        command.commit()
        command.waitUntilCompleted()
        if let error = command.error { throw error }
        var pixels = [UInt8](repeating: 0, count: Self.width * Self.height * 4)
        target.getBytes(
            &pixels, bytesPerRow: Self.width * 4, from: MTLRegionMake2D(0, 0, Self.width, Self.height), mipmapLevel: 0)
        return pixels
    }
}
