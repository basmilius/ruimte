import UIKit

/// Layers that move on their own without end. Core Animation runs them outside the app, so a spinner costs the main
/// thread nothing while it turns, where a `TimelineView` updates the whole SwiftUI graph for every step.
class LoopingLayersView: UIView {
    /// Reduce Motion: the layers stand as they rest.
    var still = false {
        didSet { if still != oldValue { setNeedsLayout() } }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    /// Puts the layers where they rest. Runs without implicit animations.
    func place() {}

    /// Starts the loops, on layers that carry none.
    func loop() {}

    private func stopLoops() {
        for sublayer in layer.sublayers ?? [] { sublayer.removeAllAnimations() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        place()
        stopLoops()
        if !still && window != nil && !bounds.isEmpty { loop() }
        CATransaction.commit()
    }

    // A view that leaves the window loses its animations.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { setNeedsLayout() }
    }
}

extension CAAnimation {
    /// Repeats without end on the clock every loop shares, so two of them side by side move as one.
    func loops(every duration: TimeInterval, frames: Float) {
        self.duration = duration
        // Zero would mean now.
        beginTime = 0.001
        repeatCount = .infinity
        // Otherwise the app going to the background takes it away.
        isRemovedOnCompletion = false
        preferredFrameRateRange = CAFrameRateRange(
            minimum: min(10, frames), maximum: max(30, frames), preferred: frames)
    }
}
