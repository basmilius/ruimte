import MetalKit
import SwiftUI

/// The galaxy of the website, moving at 30 frames a second while `moves`, and standing still otherwise.
struct SpiralGalaxy: UIViewRepresentable {
    let framing: SpiralGalaxyRenderer.Framing
    let ground: UIColor
    let moves: Bool
    /// Speeds the flight up while a finger is on the sky.
    var interaction: EclipseInteraction?

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> MTKView {
        let view = MTKView(frame: .zero, device: context.coordinator.renderer?.device)
        view.colorPixelFormat = SpiralGalaxyRenderer.pixelFormat
        view.preferredFramesPerSecond = 30
        view.isOpaque = true
        view.isUserInteractionEnabled = false
        (view.layer as? CAMetalLayer)?.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: MTKView, context: Context) {
        let coordinator = context.coordinator
        coordinator.framing = framing
        coordinator.interaction = interaction
        coordinator.ground = ground.resolvedColor(
            with: UITraitCollection(userInterfaceStyle: context.environment.colorScheme == .dark ? .dark : .light))
        coordinator.moves = moves
        view.backgroundColor = coordinator.ground
        view.enableSetNeedsDisplay = !moves
        view.isPaused = !moves
        if !moves { view.setNeedsDisplay() }
    }

    static func dismantleUIView(_ view: MTKView, coordinator: Coordinator) {
        view.isPaused = true
        view.delegate = nil
    }

    final class Coordinator: NSObject, MTKViewDelegate {
        private static let revealSeconds = 2.6
        /// How much faster the camera flies under a finger.
        private static let heldSpeed = 16.0

        let renderer = SpiralGalaxyRenderer()
        var framing = SpiralGalaxyRenderer.Framing(center: .zero, scale: 1, roll: 0, sky: 1)
        var ground = UIColor.black
        var interaction: EclipseInteraction?
        var moves = false {
            didSet { if !moves { last = nil } }
        }
        private var time = 0.0
        private var last: Date?

        func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

        func draw(in view: MTKView) {
            guard let renderer, let drawable = view.currentDrawable, view.bounds.width > 0 else { return }
            let now = Date.now
            // A pause leaves no jump behind.
            time += moves ? min(now.timeIntervalSince(last ?? now), 0.1) : 0
            last = now
            let touch = moves ? interaction?.frame(in: view.convert(view.bounds, to: nil), at: now) : nil
            let reveal = moves || time > 0 ? 1 - pow(1 - min(1, time / Self.revealSeconds), 3) : 1
            var red: CGFloat = 0
            var green: CGFloat = 0
            var blue: CGFloat = 0
            ground.getRed(&red, green: &green, blue: &blue, alpha: nil)
            let command = renderer.draw(
                into: drawable.texture, scale: Double(drawable.texture.width) / view.bounds.width, framing: framing,
                ground: SIMD3(Float(red), Float(green), Float(blue)), time: time,
                travel: time + (touch?.travel ?? 0) * Self.heldSpeed, reveal: reveal)
            command?.present(drawable)
            command?.commit()
        }
    }
}
