import AppKit
import ComputerUseCore
import Phantom
import QuartzCore

/// The phantom cursor in a small window of its own, right above the window the agent works in. It moves along with
/// that window, may stick out past its edges, and is covered by whatever covers it. Points are global, y down.
@MainActor
final class CursorWindow: NSObject {
    private(set) var target: StackedWindow?
    private let cursor = PhantomCursor()
    private let stage = CALayer()
    private var journey: PhantomJourney?
    /// Set while the cursor drags: a window it drags along must not push it a second time.
    private var drags = false
    private var frameLink: CADisplayLink?
    private var fading = false
    private lazy var window = makeWindow()

    override init() {
        super.init()
        stage.isGeometryFlipped = true
        stage.addSublayer(cursor.layer)
    }

    private var now: TimeInterval {
        ProcessInfo.processInfo.systemUptime
    }

    /// Where the cursor stands or is on its way, global and y down; nil while it has no place in the window.
    var point: CGPoint? {
        journey?.point(at: now)
    }

    private var isShown: Bool {
        frameLink != nil
    }

    /// Undoes a fade, for a session that starts while the last one still goes out.
    func wake() {
        if fading {
            fading = false
            journey = nil
        }
        window.alphaValue = 1
    }

    /// The window the agent works in from now on; nil hides the cursor until there is one again.
    func follow(_ next: StackedWindow?) {
        if let next, next.id == target?.id {
            keepUp(with: next)
        } else {
            if let next, let point = journey?.point(at: now), !WindowStack.keepsCursor(at: point, from: target, to: next) {
                journey = nil
            }
            target = next
        }
        refresh()
    }

    /// Puts the cursor back above its window, or hides it while that window is not on a visible Space: ordered above
    /// a window on a hidden Space, it would show over whatever the person looks at.
    func refresh() {
        guard journey != nil, let live = liveTarget(), live.onScreen else {
            hide()
            return
        }
        keepUp(with: live)
        place()
        let front = WindowStack.front(of: live, in: WindowCapture.onScreenStack(), ignoring: getpid())
        window.order(.above, relativeTo: Int(front.id))
        if frameLink == nil {
            let link = window.displayLink(target: self, selector: #selector(advance))
            link.add(to: .main, forMode: .common)
            frameLink = link
        }
    }

    /// Starts the way to the point and answers how long it takes.
    func glide(to end: CGPoint, dragging: Bool, moves: Bool) -> TimeInterval {
        let start = moves ? startingPoint(for: end) : end
        let distance = hypot(end.x - start.x, end.y - start.y)
        let duration = distance > 1 ? PhantomTravel.duration(distance: distance) : 0
        drags = dragging
        journey = PhantomJourney(from: start, to: end, startedAt: now, duration: duration)
        refresh()
        return duration
    }

    /// Stands at the point at once.
    func jump(to point: CGPoint) {
        _ = glide(to: point, dragging: false, moves: false)
    }

    func show(_ state: PhantomState, scene: PhantomScene, motion: MotionHost, animated: Bool) {
        cursor.show(state, scene: scene, motion: motion, animated: animated && isShown)
    }

    func wear(_ name: String?, color: ProjectColor) {
        cursor.wear(name, color: color)
        if isShown {
            // A label made just now is not at the scale of the screen yet.
            Layers.setScale(stage, window.backingScaleFactor)
            place()
        }
    }

    func replayClick(scene: PhantomScene, motion: MotionHost) {
        cursor.replayClick(scene: scene, motion: motion)
    }

    func fadeOut() {
        fading = true
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = 0.15
            window.animator().alphaValue = 0
        }, completionHandler: { [weak self] in
            MainActor.assumeIsolated {
                guard let self, self.fading else {
                    return
                }
                self.fading = false
                self.journey = nil
                self.target = nil
                self.hide()
            }
        })
    }

    /// From where it stands, else from the person's pointer, unless that is on another screen.
    private func startingPoint(for end: CGPoint) -> CGPoint {
        let screen = Geometry.screen(containingGlobal: end)
        let candidates = [journey?.point(at: now), SyntheticInput.currentPointer()].compactMap { $0 }
        return candidates.first { Geometry.screen(containingGlobal: $0) == screen } ?? CGPoint(x: end.x + 120, y: end.y + 90)
    }

    /// The window where it is now, also while the cursor hides and does not keep up with it by itself.
    func currentTarget() -> StackedWindow? {
        guard let live = liveTarget() else {
            return nil
        }
        keepUp(with: live)
        return live
    }

    private func liveTarget() -> StackedWindow? {
        target.flatMap { WindowCapture.window(id: $0.id, pid: $0.pid) }
    }

    @objc private func advance() {
        guard let live = liveTarget(), live.onScreen else {
            hide()
            return
        }
        keepUp(with: live)
        place()
    }

    private func keepUp(with live: StackedWindow) {
        if let target, let journey, !(drags && journey.isUnderway(at: now)) {
            self.journey = journey.shifted(x: live.frame.minX - target.frame.minX, y: live.frame.minY - target.frame.minY)
        }
        target = live
    }

    private func place() {
        guard let point = journey?.point(at: now) else {
            return
        }
        let center = Geometry.cocoa(fromGlobal: point)
        let room = PhantomCursor.room
        let origin = CGPoint(x: center.x - room.width, y: center.y - room.height)
        if window.frame.origin != origin {
            window.setFrameOrigin(origin)
        }
        if stage.contentsScale != window.backingScaleFactor {
            Layers.setScale(stage, window.backingScaleFactor)
        }
        placeLabel(at: point)
    }

    private func placeLabel(at point: CGPoint) {
        guard let frame = Geometry.screen(containingGlobal: point)?.frame else {
            return
        }
        let corner = Geometry.global(fromCocoa: CGPoint(x: frame.minX, y: frame.maxY))
        let next = NameLabel.Placement.of(width: cursor.label.width, at: point, in: CGRect(origin: corner, size: frame.size))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cursor.label.place(next)
        CATransaction.commit()
    }

    private func hide() {
        frameLink?.invalidate()
        frameLink = nil
        window.orderOut(nil)
    }

    private func makeWindow() -> NSWindow {
        let room = PhantomCursor.room
        let frame = CGRect(x: 0, y: 0, width: room.width * 2, height: room.height * 2)
        let window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.ignoresMouseEvents = true
        window.isReleasedWhenClosed = false
        window.level = .normal
        window.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        window.sharingType = .none
        // macOS otherwise zooms the window in and out as it comes and goes.
        window.animationBehavior = .none
        let root = NSView(frame: frame)
        root.wantsLayer = true
        window.contentView = root
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        stage.frame = frame
        cursor.layer.position = CGPoint(x: room.width, y: room.height)
        root.layer?.addSublayer(stage)
        CATransaction.commit()
        return window
    }
}
