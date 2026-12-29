import UIKit

/// The splash screen: a light goes over the word Ruimte, first its edges and then its fill, and the word flies to where
/// the app has it. Everything moves in Core Animation, so the app can start on the main thread behind it.
///
/// The numbers of the drawing are in points on an iPhone, and in the units of the wordmark for what lies on the word.
final class SplashView: UIView {
    private enum Drawing {
        static let phoneWord: CGFloat = 254
        /// As on the desktop, which has the same room around it.
        static let padWord: CGFloat = 389
        static let halo: CGFloat = 856
        static let haloBefore: CGFloat = 376
        static let haloPast: CGFloat = 298
        /// How far left of the word the front of the light starts, and how far past it it ends.
        static let frontBefore: CGFloat = 540
        static let frontPast: CGFloat = 260
        /// From the front of the light to where it has gone out, across the slanted front.
        static let slant = CGVector(dx: 520, dy: 130)
        static let edge: CGFloat = 9
        static let edgeGlow: CGFloat = 10
        /// The mask reaches past the word on both sides wherever the front stands, the glow of the edges included.
        static let maskBefore: CGFloat = 2600
        static let maskSize = CGSize(width: 5500, height: 688)
        static let maskAbove: CGFloat = 100
        static let spinner: CGFloat = 20
        static let spinnerBelow: CGFloat = 36
        static let spinnerStrength: Float = 0.55
    }

    private struct Paint {
        let edge: UIColor
        /// The word while the light is on it.
        let lit: UIColor
        let halo: UIColor
        let haloStrength: Float

        static let dark = Paint(
            edge: .white, lit: .white, halo: UIColor(red: 0.812, green: 0.847, blue: 1, alpha: 1),
            haloStrength: 0.0275)
        /// White light would not show on a light ground.
        static let light = Paint(
            edge: UIColor(red: 0.45, green: 0.56, blue: 1, alpha: 1), lit: MobileStyle.textColor,
            halo: UIColor(red: 0.45, green: 0.56, blue: 1, alpha: 1), haloStrength: 0.09)
    }

    private let still: Bool
    private let sky = CALayer()
    private let halo = CAGradientLayer()
    private let word = CALayer()
    private let fill = CAShapeLayer()
    private let edges = CAShapeLayer()
    private var spinner: SpinnerBodiesView?
    private var started: ((CFTimeInterval) -> Void)?
    private var plays = false

    /// `still` is Reduce Motion: the word stands in the middle, and fades into the app.
    init(still: Bool) {
        self.still = still
        super.init(frame: .zero)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var paint: Paint { traitCollection.userInterfaceStyle == .dark ? .dark : .light }
    private var text: CGColor { MobileStyle.textColor.resolvedColor(with: traitCollection).cgColor }
    private var wordWidth: CGFloat {
        traitCollection.userInterfaceIdiom == .pad ? Drawing.padWord : Drawing.phoneWord
    }
    /// Points per unit of the wordmark.
    private var unit: CGFloat { wordWidth / WordmarkPath.size.width }

    /// Starts the light. `started` hears when its first frame showed, on the clock of `CACurrentMediaTime`.
    func play(started: @escaping (CFTimeInterval) -> Void) {
        self.started = started
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !bounds.isEmpty else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if sky.superlayer == nil { build() }
        place()
        if started != nil, !plays {
            plays = true
            light()
        }
        CATransaction.commit()
    }

    private func build() {
        sky.backgroundColor = UIColor(named: "SplashGround")?.resolvedColor(with: traitCollection).cgColor
        layer.addSublayer(sky)
        layer.addSublayer(word)

        let color = paint.halo.cgColor
        halo.type = .radial
        halo.colors = [color, color.copy(alpha: 0) ?? color]
        halo.startPoint = CGPoint(x: 0.5, y: 0.5)
        halo.endPoint = CGPoint(x: 1, y: 1)
        halo.bounds.size = CGSize(width: Drawing.halo, height: Drawing.halo)
        halo.opacity = 0
        if !still { sky.addSublayer(halo) }

        word.anchorPoint = .zero
        word.bounds.size = CGSize(width: wordWidth, height: WordmarkPath.size.height * unit)
        let path = WordmarkPath.path(width: wordWidth)
        for shape in [fill, edges] {
            shape.path = path
            shape.fillRule = .evenOdd
            shape.contentsScale = traitCollection.displayScale
        }
        fill.fillColor = still ? text : paint.lit.resolvedColor(with: traitCollection).cgColor
        edges.fillColor = nil
        edges.strokeColor = paint.edge.cgColor
        edges.lineWidth = Drawing.edge * unit
        edges.shadowColor = paint.edge.cgColor
        edges.shadowRadius = Drawing.edgeGlow * unit
        edges.shadowOffset = .zero
        edges.shadowOpacity = 1
        word.addSublayer(fill)
    }

    private func place() {
        sky.frame = bounds
        word.position = CGPoint(
            x: bounds.midX - word.bounds.width / 2, y: bounds.midY - word.bounds.height / 2)
        halo.position = CGPoint(x: word.position.x + word.bounds.width + Drawing.haloPast, y: bounds.midY)
        spinner?.frame = CGRect(
            x: bounds.midX - Drawing.spinner / 2, y: word.position.y + word.bounds.height + Drawing.spinnerBelow,
            width: Drawing.spinner, height: Drawing.spinner)
    }

    /// Says under the word that the app is still at it.
    func spin() {
        guard spinner == nil else { return }
        let spinner = SpinnerBodiesView()
        spinner.color = MobileStyle.textColor.resolvedColor(with: traitCollection)
        spinner.still = still
        spinner.isAccessibilityElement = true
        spinner.accessibilityLabel = String(localized: "Loading")
        spinner.accessibilityTraits = .image
        self.spinner = spinner
        addSubview(spinner)
        place()
        spinner.layer.add(
            fade("opacity", from: 0, to: Drawing.spinnerStrength, in: SplashTimeline.spinnerFade), forKey: "fade")
        UIAccessibility.post(notification: .layoutChanged, argument: spinner)
    }

    private func light() {
        guard !still else {
            let marker = CABasicAnimation(keyPath: "opacity")
            marker.fromValue = 1
            marker.duration = SplashTimeline.light
            marker.delegate = SplashStart { [weak self] in self?.began() }
            word.add(marker, forKey: "light")
            return
        }

        // The edges in a layer of their own, or the mask would not cut off their glow.
        let litEdges = CALayer()
        litEdges.addSublayer(edges)
        word.addSublayer(litEdges)
        let fillMask = lightMask([(0, 1), (0.5, 0)])
        fill.mask = fillMask
        let edgeMask = lightMask([(0.2, 0), (0.62, 1), (0.75, 1), (1, 0)])
        litEdges.mask = edgeMask

        let anchor = -Drawing.maskBefore * unit
        let from = anchor - Drawing.frontBefore * unit
        let to = anchor + (WordmarkPath.size.width + Drawing.frontPast) * unit
        let sweep = move("position.x", from: from, to: to, in: SplashTimeline.light)
        edgeMask.add(sweep, forKey: "light")
        fillMask.add(sweep, forKey: "light")
        edgeMask.position.x = to
        fillMask.position.x = to

        let travel = move(
            "position.x", from: word.position.x - Drawing.haloBefore, to: halo.position.x, in: SplashTimeline.light)
        travel.delegate = SplashStart { [weak self] in self?.began() }
        halo.add(travel, forKey: "light")
        halo.add(fade("opacity", from: 0, to: paint.haloStrength, in: SplashTimeline.haloAppears), forKey: "appear")
        halo.opacity = paint.haloStrength
    }

    private func began() {
        let animation = (still ? word : halo).animation(forKey: "light")
        started?(animation.map { layer.convertTime($0.beginTime, to: nil) } ?? CACurrentMediaTime())
        started = { _ in }
    }

    /// Sends the word to `landing`, in this view, and shows the app behind it. Without one the word goes out where it is.
    func leave(to landing: CGRect?) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let appears = fade("opacity", from: 1, to: 0, in: SplashTimeline.ends - SplashTimeline.appBegins)
        appears.beginTime = begin(after: SplashTimeline.appBegins)
        sky.add(appears, forKey: "leave")
        if let shown = spinner?.layer.presentation()?.opacity {
            // Before the app shows through, whatever the spinner had faded in to.
            spinner?.layer.add(fade("opacity", from: shown, to: 0, in: SplashTimeline.appBegins), forKey: "fade")
        }
        edges.superlayer?.removeFromSuperlayer()
        fill.mask = nil
        if let landing, !still {
            fly(to: landing)
        } else {
            word.add(appears, forKey: "leave")
        }
        CATransaction.commit()
    }

    private func fly(to landing: CGRect) {
        let scale = landing.width / word.bounds.width
        let flight = SplashTimeline.flight
        word.add(move("position.x", from: word.position.x, to: landing.minX, in: flight), forKey: "x")
        word.add(move("position.y", from: word.position.y, to: landing.minY, in: flight), forKey: "y")
        word.add(move("transform.scale", from: 1, to: scale, in: flight), forKey: "scale")

        let color = CABasicAnimation(keyPath: "fillColor")
        color.toValue = text
        color.duration = flight
        fill.add(held(color), forKey: "color")

        // On top of the light, which is still on its way when the word leaves.
        let along = move("position.x", from: 0, to: landing.midX - halo.position.x, in: flight)
        along.isAdditive = true
        halo.add(along, forKey: "x")
        halo.add(move("position.y", from: halo.position.y, to: landing.midY, in: flight), forKey: "y")
        let out = fade("opacity", from: paint.haloStrength, to: 0, in: SplashTimeline.haloFade)
        out.beginTime = begin(after: SplashTimeline.haloFades)
        halo.add(out, forKey: "out")
    }

    private func begin(after delay: Double) -> CFTimeInterval {
        layer.convertTime(CACurrentMediaTime(), from: nil) + delay
    }

    /// Slow, fast, slow, on a cube each way, which two curves describe exactly.
    private func move(_ key: String, from: CGFloat, to: CGFloat, in duration: Double) -> CAKeyframeAnimation {
        let animation = CAKeyframeAnimation(keyPath: key)
        animation.values = [from, (from + to) / 2, to]
        animation.keyTimes = [0, 0.5, 1]
        animation.timingFunctions = [
            CAMediaTimingFunction(controlPoints: 1 / 3, 0, 2 / 3, 0),
            CAMediaTimingFunction(controlPoints: 1 / 3, 1, 2 / 3, 1),
        ]
        animation.duration = duration
        return held(animation)
    }

    private func fade(_ key: String, from: Float, to: Float, in duration: Double) -> CABasicAnimation {
        let animation = CABasicAnimation(keyPath: key)
        animation.fromValue = from
        animation.toValue = to
        animation.duration = duration
        return held(animation)
    }

    private func held<Animation: CAAnimation>(_ animation: Animation) -> Animation {
        animation.fillMode = .both
        animation.isRemovedOnCompletion = false
        animation.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        return animation
    }

    /// A slanted front of light, at `stops` from its front (0) to where it has gone out (1). Its position is that of the
    /// front, `maskBefore` in from the left.
    private func lightMask(_ stops: [(at: Double, alpha: CGFloat)]) -> CAGradientLayer {
        let mask = CAGradientLayer()
        mask.anchorPoint = .zero
        mask.bounds.size = CGSize(width: Drawing.maskSize.width * unit, height: Drawing.maskSize.height * unit)
        mask.position.y = -Drawing.maskAbove * unit
        mask.colors = stops.map { UIColor(white: 0, alpha: $0.alpha).cgColor }
        mask.locations = stops.map { NSNumber(value: $0.at) }

        // A gradient layer works in parts of its size, so the slant is stretched along with it.
        let slant = Drawing.slant
        let reach = slant.dx * slant.dx + slant.dy * slant.dy
        let across = Drawing.maskSize.width * slant.dx / reach
        let down = Drawing.maskSize.height * slant.dy / reach
        let length = across * across + down * down
        mask.startPoint = CGPoint(
            x: Drawing.maskBefore / Drawing.maskSize.width, y: Drawing.maskAbove / Drawing.maskSize.height)
        mask.endPoint = CGPoint(x: mask.startPoint.x + across / length, y: mask.startPoint.y + down / length)
        return mask
    }
}

private final class SplashStart: NSObject, CAAnimationDelegate {
    private let started: @MainActor @Sendable () -> Void

    init(_ started: @escaping @MainActor @Sendable () -> Void) { self.started = started }

    nonisolated func animationDidStart(_ anim: CAAnimation) {
        let started = started
        MainActor.assumeIsolated { started() }
    }
}
