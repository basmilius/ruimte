import AppKit
import ComputerUseCore
import Phantom
import QuartzCore

/// AX and CGEvent use global points with the origin at the top-left of the primary screen; AppKit uses the bottom-left.
@MainActor
enum Geometry {
    static var primaryHeight: CGFloat {
        NSScreen.screens.first?.frame.height ?? 0
    }

    static func cocoa(fromGlobal point: CGPoint) -> CGPoint {
        CGPoint(x: point.x, y: primaryHeight - point.y)
    }

    static func global(fromCocoa point: CGPoint) -> CGPoint {
        CGPoint(x: point.x, y: primaryHeight - point.y)
    }

    static func screen(containingGlobal point: CGPoint) -> NSScreen? {
        let cocoaPoint = cocoa(fromGlobal: point)
        return NSScreen.screens.first { NSMouseInRect(cocoaPoint, $0.frame, false) } ?? NSScreen.main
    }
}

extension CGRect {
    var center: CGPoint {
        CGPoint(x: midX, y: midY)
    }
}

/// What an action shows at the cursor.
struct ActionLook {
    var state: PhantomState
    /// What the action is aimed at, for the step line of the menu.
    var target: String?
    var direction = ScrollDirection.down
}

/// The visible session: the phantom cursor, the session's line in the menu bar item, and noticing the person's own hand on
/// the mouse. It also holds the person's control over the session, which the agent obeys.
@MainActor
final class Overlay {
    /// A session nobody sends a command to for this long ends on its own, unless it waits for the person.
    private static let idleTimeout: Duration = .seconds(120)
    /// Long enough to read why the session ends; `done` needs no words and goes with its own fade.
    private static let endingLinger: Double = 3

    /// Called when the person pauses, takes over or stops, with what an agent command answers from then on.
    var onInterrupt: ((AgentError) -> Void)?
    var onEnd: (() -> Void)?
    /// Called when the person took the operated app, before its window comes to them.
    var onWanted: (() async -> Void)?
    private(set) var spaceGeneration = 0
    private(set) var control = SessionControl()
    var tag = AgentTag()
    private let configPath: String
    private var config = OverlayConfig()
    private let cursor = CursorWindow()
    private var look = ActionLook(state: .idle)
    private var step = ""
    private var takeover = TakeoverDetector()
    /// The key window of the app the agent last acted in, global and y down: where the person's movement takes over.
    private var operatedFrame: CGRect?
    private var operatedPid: pid_t?
    private var operatedWindow: AXUIElement?
    /// The app the agent works in behind the person's work, named in the menu; nil while it works in front.
    private var background: String?
    /// The app it acted in last, wherever that is.
    private var app: String?
    /// Until when the operated app coming to the front is its own launch and not the person.
    private var activationGrace: TimeInterval = 0
    /// The app the person had in front when the agent began an action behind it, and until when it goes back there.
    private var personsApp: NSRunningApplication?
    private var keepFrontUntil: TimeInterval?
    private var activationNote: String?
    private var mouseMonitor: Any?
    private var activationObserver: NSObjectProtocol?
    private var spaceObserver: NSObjectProtocol?
    private var tick: Timer?
    private var holdTask: Task<Void, Never>?
    private var idleTask: Task<Void, Never>?
    private var endTask: Task<Void, Never>?
    private let id: String
    private let bar: SessionBar

    init(id: String, configPath: String, bar: SessionBar) {
        self.id = id
        self.configPath = configPath
        self.bar = bar
    }

    private var now: TimeInterval {
        ProcessInfo.processInfo.systemUptime
    }

    private var reduceMotion: Bool {
        NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }

    private func reloadConfig() {
        let fresh = OverlayConfig.load(from: configPath)
        if config.language != fresh.language {
            step = fresh.step(for: control.agentState, target: look.target)
        }
        config = fresh
    }

    /// The name at the cursor, in the color of the project.
    func wear(_ name: String?) {
        cursor.wear(name, color: tag.color)
    }

    var refusal: AgentError? {
        control.refusal
    }

    /// A new `state` is how an agent picks up again after the person stopped it, or the daemon, which took the stop over.
    func clearStop() {
        control.clearStop()
    }

    /// Starts the session, or keeps it going.
    func begin(in app: String?, background: Bool) {
        self.app = app
        self.background = background ? app : nil
        endTask?.cancel()
        endTask = nil
        holdTask?.cancel()
        takeover.reset()
        config = OverlayConfig.load(from: configPath)
        cursor.wake()
        if !control.isActive {
            control.begin(at: now)
            installMouseMonitor()
            installActivationObserver()
            installSpaceObserver()
            let tick = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.reloadConfig()
                    self?.cursor.refresh()
                    self?.refreshChrome()
                }
            }
            // Common modes, so the time in the open menu goes on while it tracks.
            RunLoop.main.add(tick, forMode: .common)
            self.tick = tick
        }
        armIdleTimeout()
        refreshChrome()
    }

    /// The window the agent acts in now, which the person's movement has to be in to take over.
    func operating(in window: AXUIElement?, pid: pid_t) {
        operatedFrame = window.flatMap(AX.frame)
        operatedPid = pid
        operatedWindow = window
        cursor.follow(window.flatMap { WindowCapture.window(of: $0, pid: pid, frame: operatedFrame) })
    }

    /// The app is about to come up by the agent's own doing, which is not the person bringing it forward.
    func expectActivation(for duration: TimeInterval) {
        activationGrace = now + duration
    }

    /// While the agent works behind the person's work, the operated app activating itself puts the person's app back.
    func keepPersonInFront(for duration: TimeInterval) {
        guard let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != operatedPid, front.processIdentifier != getpid() else {
            return
        }
        personsApp = front
        keepFrontUntil = now + duration
    }

    /// Puts the person's app back when the operated app came forward by itself.
    private func undoActivation() -> ActivationUndo.Outcome {
        guard let personsApp, !personsApp.isTerminated else {
            return .left
        }
        let sinceMouseDown = min(
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .leftMouseDown),
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .rightMouseDown)
        )
        let sinceKey = min(
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown),
            CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .flagsChanged)
        )
        let outcome = ActivationUndo.undo(now: now, keepUntil: keepFrontUntil, sinceMouseDown: sinceMouseDown, sinceKey: sinceKey) {
            personsApp.activate()
        }
        if outcome == .refused {
            NSLog("Ruimte Computer Use: macOS refused to put \(personsApp.localizedName ?? "the person's app") back in front")
        }
        return outcome
    }

    /// What macOS kept in front without a take-over since the last result; reading it clears it.
    func takeActivationNote() -> String? {
        defer {
            activationNote = nil
        }
        return activationNote
    }

    /// A locally verified sequence can advance faster than a glide can finish.
    func point(at globalPoint: CGPoint) {
        cursor.jump(to: globalPoint)
    }

    /// Moves the cursor to the target, showing `state` on the way; the real pointer stays put.
    func glide(to globalPoint: CGPoint, showing state: PhantomState = .move) async throws {
        show(ActionLook(state: state, target: look.target))
        let duration = cursor.glide(to: globalPoint, dragging: state == .drag, moves: !reduceMotion)
        if duration > 0 {
            try await Task.sleep(for: .seconds(duration))
        }
    }

    func show(_ action: ActionLook) {
        holdTask?.cancel()
        look = action
        control.show(action.state)
        step = config.step(for: action.state, target: action.target)
        render(animated: true)
    }

    /// The moment of a click: the press and the ring, again for each click.
    func press(target: String?) {
        if control.agentState == .click {
            cursor.replayClick(scene: scene, motion: LiveMotion(reduceMotion: reduceMotion))
        } else {
            show(ActionLook(state: .click, target: target ?? look.target))
        }
    }

    /// The action is over: after a moment the cursor rests again.
    func finishAction() {
        armIdleTimeout()
        holdTask?.cancel()
        let hold = OverlayStyle.Motion.actionHold
        holdTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(hold))
            guard !Task.isCancelled, let self, self.control.isActive, self.control.agentState.isAction else {
                return
            }
            self.control.show(.idle)
            self.look = ActionLook(state: .idle)
            self.step = self.config.step(for: .idle, target: nil)
            self.render(animated: true)
        }
    }

    /// What the agent is when it is not acting: set by the daemon, which knows.
    func presence(_ name: String?, step stepText: String?, ends: Bool) throws -> [String: Any] {
        guard let request = PresenceRequest(name) else {
            throw AgentError("presence takes one of \(PresenceRequest.names.joined(separator: ", "))")
        }
        guard case let .show(state) = request else {
            // In any mode: with the agent gone there is nothing left for the person to hold or resume.
            if control.isActive {
                endSession()
            }
            return ["session": false, "shown": NSNull()]
        }
        let settles = state == .done || ends
        if control.stopped && !settles {
            throw AgentError.stopped
        }
        if !control.isActive {
            guard !settles else {
                return ["session": false, "shown": NSNull()]
            }
            begin(in: app, background: background != nil)
        }
        config = OverlayConfig.load(from: configPath)
        holdTask?.cancel()
        armIdleTimeout()
        look = ActionLook(state: state)
        control.show(state)
        step = stepText.flatMap { $0.isEmpty ? nil : $0 } ?? config.step(for: state, target: nil)
        render(animated: true)
        if settles {
            endTask?.cancel()
            let linger = state == .done ? OverlayStyle.Motion.doneFade : Self.endingLinger
            endTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(linger))
                guard !Task.isCancelled, let self, self.control.agentState == state else {
                    return
                }
                self.endSession()
            }
        }
        return ["session": true, "shown": control.shownState.rawValue, "mode": control.mode.rawValue]
    }

    func togglePause() {
        guard control.isActive else {
            return
        }
        let wasRunning = control.mode == .running
        control.togglePause(at: now)
        if wasRunning {
            onInterrupt?(.paused)
        } else {
            armIdleTimeout()
        }
        render(animated: true)
    }

    func takeOver(because refusal: AgentError = .takenOver) {
        guard control.isActive, control.mode != .takenOver else {
            return
        }
        control.takeOver(at: now, because: refusal)
        onInterrupt?(refusal)
        render(animated: true)
        personWantsWindow()
    }

    private func personWantsWindow() {
        Task {
            await onWanted?()
        }
    }

    /// A take-over ends by itself once the person's mouse and keys rest, so a test they interrupted for a moment goes on.
    /// Behind their work, the operated app in front stays theirs however long they rest in it.
    private func handBackIfQuiet() {
        guard control.mode == .takenOver else {
            return
        }
        let idle = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
        control.personActed(at: now - idle)
        let holding = background != nil && NSWorkspace.shared.frontmostApplication?.processIdentifier == operatedPid
        if control.handBackIfQuiet(at: now, holding: holding) {
            armIdleTimeout()
            render(animated: true)
        }
    }

    func stop() {
        guard control.isActive else {
            return
        }
        control.stop(at: now)
        onInterrupt?(.stopped)
        endSession()
    }

    /// The window the agent works in and where its cursor is, for a picture of it.
    var scenery: (window: StackedWindow, point: CGPoint?)? {
        guard control.isActive, let window = cursor.currentTarget() else {
            return nil
        }
        return (window, cursor.point)
    }

    /// The element and the number of the window the agent works in.
    var operated: (element: AXUIElement, window: StackedWindow)? {
        guard control.isActive, let operatedWindow, let target = cursor.currentTarget() else {
            return nil
        }
        return (operatedWindow, target)
    }

    /// Hands the window to the person who asked for it in Ruimte, where they may not even see it.
    private func bringToPerson() {
        keepFrontUntil = nil
        guard let operatedPid, let app = NSRunningApplication(processIdentifier: operatedPid) else {
            return
        }
        let window = operatedWindow
        Task {
            guard await AX.answers(operatedPid) else {
                return
            }
            await onWanted?()
            try? await Targets.activate(app, window: window)
        }
    }

    /// What the menu's items do, for a person who presses them in Ruimte instead.
    func press(_ action: SessionAction) {
        if action.applies(to: control) {
            switch action {
            case .pause, .resume:
                togglePause()
            case .stop:
                stop()
            case .takeOver:
                takeOver()
                bringToPerson()
            }
        }
    }

    /// Only the person's own input: the helper's events carry the marker, and the grace after them covers what
    /// the system derives from them.
    private func installMouseMonitor() {
        guard mouseMonitor == nil else {
            return
        }
        let kinds: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDown, .rightMouseDown, .otherMouseDown, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]
        mouseMonitor = NSEvent.addGlobalMonitorForEvents(matching: kinds) { [weak self] event in
            let synthetic = event.cgEvent?.getIntegerValueField(.eventSourceUserData) == SyntheticInput.marker
            let isPress = [.leftMouseDown, .rightMouseDown, .otherMouseDown].contains(event.type)
            let distance = hypot(event.deltaX, event.deltaY)
            let time = event.timestamp
            MainActor.assumeIsolated {
                self?.personMoved(synthetic: synthetic, press: isPress, distance: distance, at: time)
            }
        }
    }

    private func personMoved(synthetic: Bool, press: Bool, distance: CGFloat, at time: TimeInterval) {
        // What an action in front posts moves the real pointer. Behind, keys go to one app, and another agent's typing
        // must not hide the person's click.
        guard !synthetic, background != nil || !SyntheticInput.postedRecently, control.acceptsTakeover else {
            return
        }
        let pointer = Geometry.global(fromCocoa: NSEvent.mouseLocation)
        let inside = (cursor.target?.frame ?? operatedFrame)?.contains(pointer) ?? false
        if background != nil {
            // Behind the person's work their hand is expected: only a click that lands in the app's own window takes over.
            if press, inside, let operatedPid, WindowStack.owner(at: pointer, in: WindowCapture.onScreenStack(), ignoring: getpid()) == operatedPid {
                takeOver()
            }
            return
        }
        if takeover.note(press: press, distance: distance, inside: inside, at: time) {
            takeOver()
        }
    }

    private func installSpaceObserver() {
        guard spaceObserver == nil else {
            return
        }
        spaceObserver = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.spaceGeneration += 1
                self?.cursor.refresh()
            }
        }
    }

    /// Bringing the app the agent works in to the front takes over, in the background; in front the agent brought it there.
    private func installActivationObserver() {
        guard activationObserver == nil else {
            return
        }
        activationObserver = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] notification in
            let activated = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            let pid = activated?.processIdentifier
            let operatedName = activated?.localizedName ?? "the operated app"
            MainActor.assumeIsolated {
                self?.cursor.refresh()
                guard let self, let pid, self.background != nil, pid == self.operatedPid else {
                    return
                }
                let outcome = self.undoActivation()
                if outcome != .restored, self.now > self.activationGrace {
                    // Also while paused, when nothing takes over: the app in front must not have its window out of sight.
                    self.personWantsWindow()
                }
                let consequence = ActivationUndo.consequence(of: outcome, inGrace: self.now <= self.activationGrace, acceptsTakeover: self.control.acceptsTakeover)
                let refusal = ActivationUndo.refusal(operated: operatedName, person: self.personsApp?.localizedName ?? "the person's app")
                switch consequence {
                case .nothing:
                    return
                case .takeOver:
                    self.takeOver()
                case .keptInFront:
                    self.takeOver(because: .keptInFront(refusal))
                case .note:
                    self.activationNote = refusal
                }
            }
        }
    }

    private var scene: PhantomScene {
        var scene = PhantomScene()
        scene.scrollDirection = look.direction
        return scene
    }

    private func render(animated: Bool) {
        guard control.isActive else {
            return
        }
        let state = control.shownState
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        cursor.show(state, scene: scene, motion: LiveMotion(reduceMotion: reduceMotion), animated: animated)
        CATransaction.commit()
        refreshChrome()
    }

    private func refreshChrome() {
        guard control.isActive else {
            return
        }
        handBackIfQuiet()
        let shown = control.shownState
        let time = SessionControl.clock(control.elapsed(at: now))
        let held = control.mode != .running
        let stepLine = held ? config.step(for: shown, target: nil) : step
        bar.show(StatusMenu.Content(
            id: id,
            tag: tag,
            app: app,
            title: config.menuTitle(background: background),
            state: shown,
            mode: control.mode,
            time: time,
            step: stepLine
        ), of: self, config: config)
    }

    private func armIdleTimeout() {
        idleTask?.cancel()
        idleTask = Task { [weak self] in
            try? await Task.sleep(for: Self.idleTimeout)
            guard !Task.isCancelled, let self, self.control.isActive, self.control.mode == .running, !self.control.agentState.waitsOnPerson else {
                return
            }
            self.endSession()
        }
    }

    private func endSession() {
        onEnd?()
        if control.isActive {
            control.end(at: now)
        }
        for task in [holdTask, idleTask, endTask] {
            task?.cancel()
        }
        endTask = nil
        tick?.invalidate()
        tick = nil
        if let mouseMonitor {
            NSEvent.removeMonitor(mouseMonitor)
        }
        mouseMonitor = nil
        for observer in [activationObserver, spaceObserver].compactMap({ $0 }) {
            NSWorkspace.shared.notificationCenter.removeObserver(observer)
        }
        activationObserver = nil
        spaceObserver = nil
        background = nil
        app = nil
        operatedPid = nil
        operatedWindow = nil
        activationGrace = 0
        personsApp = nil
        keepFrontUntil = nil
        activationNote = nil
        operatedFrame = nil
        bar.remove(self, config: config)
        look = ActionLook(state: .idle)
        cursor.fadeOut()
    }
}
