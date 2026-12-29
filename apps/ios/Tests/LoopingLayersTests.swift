import SwiftUI
import Testing
import UIKit

@testable import Ruimte

@Suite(.serialized) @MainActor struct LoopingLayersTests {
    @Test func theSpinnerDrawsInTheColorAroundIt() async throws {
        let window = UIWindow.showing(
            UIHostingController(
                rootView: ZStack {
                    Color.black
                    Spinner(size: 96).foregroundStyle(Color(red: 1, green: 0, blue: 0))
                }.ignoresSafeArea()), size: CGSize(width: 96, height: 96))
        defer { window.close() }
        await displayFrames(10)

        let colors = try drawn(window)
        // The loop runs on the shared clock, and halfway a turn both bodies are at three quarters of the color.
        #expect(colors.contains { $0.red > 170 && $0.green < 60 && $0.blue < 60 })
        #expect(colors.contains { $0.red < 20 })
    }

    @Test func aSpinnerLoopsUntilItStandsStill() throws {
        let view = SpinnerBodiesView(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
        let window = UIWindow(frame: view.frame)
        window.addSubview(view)
        view.layoutIfNeeded()
        let bodies = try #require(view.layer.sublayers)
        #expect(bodies.count == 2)
        #expect(bodies.allSatisfy { $0.animationKeys() == ["spin"] })

        view.still = true
        view.layoutIfNeeded()
        #expect(bodies.allSatisfy { $0.animationKeys() == nil })
        #expect(bodies[0].position == CGPoint(x: 5.5, y: 12))
    }

    @Test func theLoopHoldsOnePeriod() {
        #expect(SpinnerMotion.period == 24)
        #expect(SpinnerMotion.loop.count == 360)
        #expect(SpinnerMotion.loop[6] == SpinnerMotion.bodies(at: 0.4))
    }

    private struct Pixel {
        let red: UInt8
        let green: UInt8
        let blue: UInt8
    }

    private func drawn(_ window: UIWindow) throws -> [Pixel] {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: window.bounds.size, format: format).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let source = try #require(image.cgImage)
        var bytes = [UInt8](repeating: 0, count: source.width * source.height * 4)
        let context = try #require(
            CGContext(
                data: &bytes, width: source.width, height: source.height, bitsPerComponent: 8,
                bytesPerRow: source.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(source, in: CGRect(x: 0, y: 0, width: source.width, height: source.height))
        return stride(from: 0, to: bytes.count, by: 4).map {
            Pixel(red: bytes[$0], green: bytes[$0 + 1], blue: bytes[$0 + 2])
        }
    }
}
