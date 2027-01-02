import AppKit
import ApplicationServices
import ComputerUseCore
import Phantom

struct Snapshot {
    let app: NSRunningApplication
    let revision = UUID()
    let windowID: String
    let windowNumber: CGWindowID?
    /// The window the app named as its key one, which is another when the agent stays with a window on a hidden Space.
    let keyNumber: CGWindowID?
    let wasActive: Bool
    let spaceGeneration: Int
    let fields: [Int: SequenceField]
    let window: AXUIElement
    let frame: CGRect
    let handles: HandleTable
    let capture: CaptureResult?
    /// Why there is no capture, phrased for a click by --x/--y.
    let captureProblem: String?

    func element(_ index: Int) throws -> AXUIElement {
        let (element, lookup) = handles.element(index)
        if let element {
            return element
        }
        if case .gone(let signature) = lookup {
            let named = signature.map { " (\($0.shown))" } ?? ""
            throw AgentError("element \(index)\(named) is no longer in the window; run `cu state` again and take it from there")
        }
        throw AgentError("the last two states have no element \(index); run `cu state` again")
    }
}

enum ChromiumMode {
    case none
    case manual
    case enhanced
}

/// One agent's session: its cursor, what the person did to it, and the windows, handles and screenshots it was shown.
@MainActor
final class Agent {
    static let defaultMaxDepth = 60
    static let defaultMaxElements = 500
    static let defaultMaxText = 100
    static let maxScreenshotWidth: CGFloat = 1280
    /// How much of a window `--find` and `wait` read before they give up on the rest.
    static let searchLimit = 5000
    static let supportsSequence = !CommandLine.arguments.contains("--no-sequence")
    static let commands: Set<String> = ["state", "click", "scroll", "type", "key", "set-value", "open", "menu", "read", "drag", "sequence-step", "sequence-state", "wait"]

    let id: String
    let overlay: Overlay
    unowned let helper: Helper
    var snapshots: [pid_t: Snapshot] = [:]
    var sequence: GuardedSequence?
    var sessionID: String?
    var menuTables: [pid_t: HandleTable] = [:]
    private var queueTail: Task<Void, Never>?
    private var queued: [UUID: Task<Data, Never>] = [:]
    /// Of its own, since a fresh state after a lock only lets the agent that read it go on.
    private var desktop: DesktopSession

    init(id: String, helper: Helper, desktop: DesktopSession) {
        self.id = id
        self.helper = helper
        self.desktop = desktop
        overlay = Overlay(id: id, configPath: helper.home.overlayConfigPath, bar: helper.bar)
        overlay.onEnd = { [weak self] in
            self?.releaseWindows()
            Task {
                await helper.screen.sendHome(of: id)
            }
        }
        overlay.onInterrupt = { [weak self] _ in
            self?.sequence = nil
            self?.cancelAll()
        }
        overlay.onWanted = {
            await helper.screen.sendHome(of: id)
        }
    }

    /// Nothing runs for it, shows of it or has to be told to it, so it can go.
    var isSpent: Bool {
        queued.isEmpty && !overlay.control.isActive && !overlay.control.stopped
    }

    func cancelAll() {
        for task in queued.values {
            task.cancel()
        }
    }

    func desktopChanged(to desktop: DesktopSession) {
        self.desktop = desktop
        cancelAll()
        releaseWindows()
        // A session the person paused or took over must not resume on unlock.
        if overlay.control.mode == .running {
            _ = try? overlay.presence("end", step: nil, ends: false)
        }
    }

    /// The person sends the window the agent works in to the agents' screen.
    func moveToAgentScreen() async throws {
        guard let (window, target) = overlay.operated else {
            throw AgentError("the agent has no window to move", code: "agent-screen")
        }
        guard await AX.answers(target.pid) else {
            throw AgentError("the app does not answer right now", code: "agent-screen")
        }
        try await helper.screen.host(AX.rootWindow(of: window), number: target.id, pid: target.pid, for: id)
    }

    func presence(_ request: Request) -> Data {
        do {
            return Response.success(try overlay.presence(request.state, step: request.step, ends: request.ends == true))
        } catch let error as AgentError {
            return Response.failure(error)
        } catch {
            return Response.failure("\(error)")
        }
    }

    func run(_ request: Request) async -> Data {
        guard request.command != "wait" else {
            // Outside the queue, since it only reads and may take two minutes; a pause or a stop still cancels it.
            return await interruptible(Task {
                await self.respond { try await self.perform(request) }
            })
        }
        let started = ContinuousClock.now
        return await enqueue {
            await self.respond { try await self.perform(request, started: started) }
        }
    }

    private func respond(_ body: () async throws -> [String: Any]) async -> Data {
        do {
            return Response.success(try await body())
        } catch is CancellationError {
            if helper.quitting {
                return Response.failure("the Computer Use helper is quitting")
            }
            return Response.failure(overlay.refusal ?? AgentError.stopped)
        } catch let error as AgentError {
            return Response.failure(error)
        } catch {
            return Response.failure("\(error)")
        }
    }

    /// Runs the commands of one agent one at a time, in the order they came.
    private func enqueue(_ work: @escaping @MainActor () async -> Data) async -> Data {
        let previous = queueTail
        let task = Task { @MainActor in
            await previous?.value
            return await work()
        }
        queueTail = Task { _ = await task.value }
        return await interruptible(task)
    }

    /// Waits for the task while a pause, a take-over or a stop can cancel it.
    private func interruptible(_ task: Task<Data, Never>) async -> Data {
        let id = UUID()
        let generation = desktop.generation
        queued[id] = task
        let result = await task.value
        queued[id] = nil
        // The app may have received a write before cancellation. Never return stale results.
        if generation != desktop.generation {
            return Response.failure(overlay.control.stopped ? .stopped : .desktopChanged)
        }
        return result
    }

    func checkDesktop(_ request: Request) throws {
        if overlay.control.stopped && request.command != "state" {
            throw AgentError.stopped
        }
        guard helper.desktopAvailable else { throw AgentError.desktopUnavailable }
        try desktop.checkToken(request.desktopToken)
        try request.checkDeadline(nowMs: Date().timeIntervalSince1970 * 1000)
    }

    /// Finds out whether the app answers before anything on the main thread asks it, since that would hold up every
    /// other agent for as long as the app hangs, and starts keeping its windows.
    private func prepare(_ request: Request) async throws {
        guard request.command != "open", AXIsProcessTrusted(), let app = try? Targets.resolve(request.app) else {
            return
        }
        guard await AX.answers(app.processIdentifier) else {
            throw AgentError.notAnswering(Targets.name(app))
        }
        await helper.windows.watch(app.processIdentifier)
    }

    private func perform(_ request: Request, started: ContinuousClock.Instant = .now) async throws -> [String: Any] {
        try await prepare(request)
        try Task.checkCancellation()
        try checkDesktop(request)
        let target = request.command == "open" ? nil : try Targets.resolve(request.app)
        let previous = target.flatMap { snapshots[$0.processIdentifier] }
        try desktop.check(request, hasSnapshot: sessionID == request.sessionID && previous?.app.isTerminated == false)
        try Permissions.requireAccessibility()
        try bindSession(request)
        let app: NSRunningApplication
        var result: [String: Any]
        if let target {
            app = target
            let pid = app.processIdentifier
            if snapshots[pid]?.app.isTerminated == true {
                snapshots[pid] = nil
                menuTables[pid] = nil
                helper.chromium[pid] = nil
                sequence = nil
            }
            switch request.command {
            case "click", "type", "key", "scroll", "drag", "menu", "set-value":
                try checkAction(app, request)
            case "read":
                try checkRead(app, window: snapshots[pid]?.window)
            default:
                break
            }
            switch request.command {
            case "sequence-step", "sequence-state":
                return try await runSequenceCommand(app, request, started: started)
            case "state":
                overlay.clearStop()
                try checkStopped()
                let state = try await look(app, request)
                try checkStopped()
                desktop.inspected()
                return state
            case "click":
                result = try await click(app, request)
            case "scroll":
                result = try await scroll(app, request)
            case "type":
                result = try await type(app, request)
            case "key":
                result = try await key(app, request)
            case "set-value":
                result = try await setValue(app, request)
            case "menu":
                result = try await menu(app, request)
            case "drag":
                result = try await drag(app, request)
            case "read":
                return try await read(app, request)
            case "wait":
                return try await wait(app, request)
            default:
                throw AgentError("unknown command \"\(request.command)\"")
            }
        } else {
            (app, result) = try await open(request)
        }
        if let activationNote = overlay.takeActivationNote() {
            result["note"] = [result["note"] as? String, activationNote].compactMap { $0 }.joined(separator: "; ")
        }
        if request.withState == true {
            result["settled"] = await settle(app)
            try checkStopped()
            do {
                result["state"] = try await buildState(app, request)
                if request.command == "open" { desktop.inspected() }
            } catch let error as AgentError {
                result["state"] = ["error": error.message]
            }
        }
        return result
    }

    func buildState(_ app: NSRunningApplication, _ request: Request, expected: AXUIElement? = nil) async throws -> [String: Any] {
        try checkSession(request)
        let pid = app.processIdentifier
        let appElement = AXUIElementCreateApplication(pid)
        var mode = await prepareChromium(app, appElement)
        try checkSession(request)
        let keyWindow = try targetWindow(app, expected: expected)
        let generation = overlay.spaceGeneration
        let root = AX.rootWindow(of: keyWindow)
        let rootFrame = AX.frame(root) ?? .zero
        let windowTarget = WindowCapture.window(of: root, pid: pid, frame: rootFrame)
        let earlier = snapshots[pid]
        let sameWindow = earlier.flatMap { CFEqual($0.window, root) ? $0 : nil }
        // Never retire handles into a different window, where an identical label could redirect an action.
        let previous = sameWindow?.handles ?? HandleTable(startingAt: helper.nextHandle[pid] ?? 0)
        let subtree = try request.within.map { index in
            guard earlier != nil else {
                throw AgentError("no state for \(Targets.name(app)) yet; run `cu state \(Targets.name(app))` first, then name one of its elements in within")
            }
            guard let snapshot = sameWindow else {
                throw AgentError("the window changed; run `cu state` again before reading a subtree")
            }
            return try snapshot.element(index)
        }

        var walker = walkTree(appElement, root: root, keyWindow: keyWindow, request: request, previous: previous, from: subtree)
        if subtree == nil && mode == .manual && walker.handles.count < 5 {
            // Some Chromium builds only fill their tree for AXEnhancedUserInterface, which is kept away from native apps.
            AXUIElementSetAttributeValue(appElement, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
            helper.chromium[pid] = .enhanced
            mode = .enhanced
            try await Task.sleep(for: .milliseconds(600))
            walker = walkTree(appElement, root: root, keyWindow: keyWindow, request: request, previous: previous, from: subtree)
        }
        guard walker.readRoot else {
            throw AgentError("accessibility lost the requested window or element while reading it")
        }
        var handles = walker.handles
        if sameWindow != nil {
            if subtree != nil {
                handles.keep(previous)
            } else {
                handles.retire(previous)
            }
        }
        var lines = walker.lines
        var truncation = walker.truncation
        var matches: Int?
        if let query = request.find, !query.isEmpty {
            let kept = TreeQuery.find(query, in: walker.elements)
            let limit = max(1, request.maxElements ?? Self.defaultMaxElements)
            matches = walker.elements.filter { $0.contains(query) }.count
            lines = kept.prefix(limit).map { walker.lines[$0] }
            truncation = truncation.map { "searched only part of the window: \($0)" }
            if kept.count > limit {
                truncation = [truncation, "listed \(limit) of \(kept.count) lines (raise with max_elements)"].compactMap { $0 }.joined(separator: "; ")
            }
        }

        var notes: [String] = []
        var screenshot: [String: Any] = [:]
        var capture: CaptureResult?
        var shot: WindowCapture.Shot?
        var captureProblem: String?
        let outOfSight = windowTarget?.onScreen != true && (app.isHidden || AX.attribute(root, kAXMinimizedAttribute) as? Bool != false)
        if windowTarget == nil || outOfSight || (sameWindow?.windowNumber != nil && sameWindow?.windowNumber != windowTarget?.id) {
            captureProblem = "the window is hidden, minimized, or could not be matched uniquely"
            screenshot["error"] = captureProblem
            notes.append("no current picture of the original window is available")
        } else if request.screenshot == false {
            screenshot["error"] = "skipped (no_screenshot)"
            // Pixels the agent reads off its last picture still map while the window has not moved or changed size.
            if let sameWindow, let picture = sameWindow.capture, sameWindow.frame == rootFrame {
                capture = picture
            } else {
                captureProblem = "the window moved or changed size since the last screenshot, and this state was taken with no_screenshot; run `cu state \(Targets.name(app))` without it"
            }
        } else if !CGPreflightScreenCaptureAccess() {
            screenshot["error"] = "Screen Recording is not granted to \(Permissions.appName); run `cu doctor`"
            captureProblem = "the last state has no screenshot because Screen Recording is not granted; run `cu doctor`"
        } else if let windowTarget {
            try checkSession(request)
            do {
                shot = try await WindowCapture.capture(
                    pid: pid,
                    windowID: windowTarget.id,
                    windowFrame: rootFrame,
                    label: app.bundleIdentifier ?? "pid-\(pid)",
                    maxWidth: Self.maxScreenshotWidth,
                    directory: URL(fileURLWithPath: helper.home.screenshotDirectory, isDirectory: true)
                )
                capture = shot?.result
                screenshot = capture?.json ?? [:]
            } catch {
                let message = (error as? AgentError)?.message ?? "capture failed: \(error.localizedDescription)"
                screenshot["error"] = message
                captureProblem = "the last state has no screenshot (\(message))"
            }
        }
        try checkSession(request)
        if let shot {
            let current = WindowCapture.window(of: root, pid: pid, frame: AX.frame(root))
            guard current?.id == shot.windowID, current?.frame == windowTarget?.frame else {
                throw AgentError("the original window changed while taking its screenshot. Read a fresh state")
            }
        }
        guard !app.isTerminated, snapshots[pid]?.revision == earlier?.revision else {
            throw AgentError("the session changed while reading the window. Read a fresh state")
        }
        let snapshot = Snapshot(
            app: app, windowID: sameWindow?.windowID ?? UUID().uuidString,
            windowNumber: sameWindow?.windowNumber ?? windowTarget?.id,
            keyNumber: AX.keyWindow(of: appElement).map(AX.rootWindow).flatMap(PrivateAPI.windowNumber),
            wasActive: app.isActive, spaceGeneration: generation, fields: walker.sequenceFields, window: root,
            frame: rootFrame, handles: handles, capture: capture, captureProblem: captureProblem
        )
        sequence = nil
        snapshots[pid] = snapshot
        helper.gaveHandles(to: pid, upTo: handles.nextIndex)

        var window: [String: Any] = [
            "title": VisibleText.clean(AX.string(root, kAXTitleAttribute)) ?? "",
            "frame": [
                "x": Double(rootFrame.minX), "y": Double(rootFrame.minY),
                "width": Double(rootFrame.width), "height": Double(rootFrame.height),
            ],
        ]
        if AX.role(keyWindow) == kAXSheetRole {
            window["sheet"] = AX.sheetLabel(keyWindow)
        }
        var result: [String: Any] = [
            "app": Targets.descriptor(app),
            "window": window,
            "windowID": snapshot.windowID,
            "screenshot": screenshot,
            "elements": lines.count,
            "tree": lines,
            "instance": Helper.instance,
        ]
        if Self.supportsSequence, request.offersSequence, let sessionID = request.sessionID {
            offerSequence(snapshot, sessionID: sessionID, walker: walker, result: &result)
        }
        if let truncation {
            result["truncated"] = truncation
        }
        if let matches {
            result["matches"] = matches
        }
        if let within = request.within {
            result["within"] = within
        }
        if app.isHidden {
            result["hidden"] = true
            notes.append("the app is hidden: its windows are off screen, cannot be captured, and AppKit reports them with subrole Dialog; `cu open \(Targets.name(app))` shows it")
        }
        if AX.attribute(root, kAXMinimizedAttribute) as? Bool == true {
            notes.append("the window is minimized. Its contents may be stale and keys cannot reach it without front")
        } else if let windowTarget, !windowTarget.onScreen, !app.isHidden {
            // Chromium goes on answering and taking clicks there, but draws nothing new.
            notes.append("the window is on a Space the person does not see now" + (mode == .none ? "" : ", where this app stops drawing: its picture may be old, so go by the elements"))
        } else if mode != .none, let windowTarget, WindowStack.isCovered(windowTarget.id, in: WindowCapture.onScreenStack().filter { $0.pid != getpid() }) {
            // Chromium stops drawing and updating its tree for a window nothing of which shows.
            notes.append("no part of this window is visible. Its picture and accessibility tree may be stale")
        }
        switch mode {
        case .manual:
            notes.append("Chromium accessibility switched on with AXManualAccessibility")
        case .enhanced:
            notes.append("Chromium accessibility switched on with AXEnhancedUserInterface")
        case .none:
            break
        }
        if !notes.isEmpty {
            result["note"] = notes.joined(separator: "; ")
        }
        return result
    }

    /// Walks the window, its sheet and its open menus, or only the subtree of `from`. A search reads further than it lists.
    private func walkTree(_ appElement: AXUIElement, root: AXUIElement, keyWindow: AXUIElement, request: Request, previous: HandleTable, from subtree: AXUIElement? = nil) -> TreeWalker {
        let searching = request.find.map { !$0.isEmpty } ?? false
        var walker = TreeWalker(
            maxDepth: max(1, request.maxDepth ?? Self.defaultMaxDepth),
            maxElements: searching ? Self.searchLimit : max(1, request.maxElements ?? Self.defaultMaxElements),
            maxText: max(10, request.maxText ?? Self.defaultMaxText),
            previous: previous
        )
        walker.collectFields = request.command != "poll"
        let rootFrame = AX.frame(root) ?? .infinite
        if let subtree {
            walker.walk(subtree, visible: rootFrame)
            return walker
        }
        walker.walk(root, visible: rootFrame)
        if !CFEqual(root, keyWindow) && walker.handles.index(of: keyWindow) == nil {
            walker.walk(keyWindow, visible: AX.frame(keyWindow) ?? .infinite)
        }
        for menu in AX.openMenus(of: appElement) {
            walker.walk(menu, visible: .infinite)
        }
        return walker
    }

    /// Waits until the tree stops changing: the same text three polls in a row, or a timeout.
    func settle(_ app: NSRunningApplication) async -> Bool {
        let expected = snapshots[app.processIdentifier]?.window
        let clock = ContinuousClock()
        let deadline = clock.now + .seconds(3)
        var stability = TreeStability()
        try? await Task.sleep(for: .milliseconds(120))
        while !Task.isCancelled && clock.now < deadline {
            guard await AX.answers(app.processIdentifier) else {
                return false
            }
            if stability.observe(walkKeyWindow(app, expected: expected, maxElements: 400)?.lines) {
                return true
            }
            try? await Task.sleep(for: .milliseconds(120))
        }
        return false
    }

    /// The key window as it is now, with handles of its own: for a check that compares text and keeps nothing.
    func walkKeyWindow(_ app: NSRunningApplication, expected: AXUIElement?, maxElements: Int) -> TreeWalker? {
        let appElement = AXUIElementCreateApplication(app.processIdentifier)
        guard let keyWindow = try? targetWindow(app, expected: expected) else {
            return nil
        }
        var request = Request(command: "poll")
        request.maxElements = maxElements
        let walker = walkTree(appElement, root: AX.rootWindow(of: keyWindow), keyWindow: keyWindow, request: request, previous: HandleTable())
        return walker.readRoot ? walker : nil
    }

    /// Chromium and Electron build their accessibility tree only once an assistive app asks for it.
    private func prepareChromium(_ app: NSRunningApplication, _ appElement: AXUIElement) async -> ChromiumMode {
        let pid = app.processIdentifier
        if let known = helper.chromium[pid] {
            return known
        }
        guard Self.looksChromiumBased(app.bundleURL) else {
            helper.chromium[pid] = ChromiumMode.none
            return .none
        }
        AXUIElementSetAttributeValue(appElement, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        helper.chromium[pid] = .manual
        try? await Task.sleep(for: .milliseconds(400))
        return .manual
    }

    /// Every Chromium-based bundle ships renderer helper apps, either beside its frameworks or inside one of them.
    static func looksChromiumBased(_ bundleURL: URL?) -> Bool {
        guard let frameworks = bundleURL?.appendingPathComponent("Contents/Frameworks", isDirectory: true) else {
            return false
        }
        let manager = FileManager.default
        let entries = (try? manager.contentsOfDirectory(atPath: frameworks.path)) ?? []
        let isRenderer = { (name: String) in name.hasSuffix("Helper (Renderer).app") }
        if entries.contains(where: { isRenderer($0) || $0.hasPrefix("Electron Framework") || $0.contains("Chromium") }) {
            return true
        }
        for framework in entries where framework.hasSuffix(".framework") {
            let helpers = frameworks.appendingPathComponent("\(framework)/Versions/Current/Helpers").path
            if ((try? manager.contentsOfDirectory(atPath: helpers)) ?? []).contains(where: isRenderer) {
                return true
            }
        }
        return false
    }

    func checkStopped() throws {
        if let refusal = overlay.refusal {
            throw refusal
        }
        if Task.isCancelled {
            throw AgentError.stopped
        }
    }

    func keyWindow(_ app: NSRunningApplication) -> AXUIElement? {
        AX.keyWindow(of: AXUIElementCreateApplication(app.processIdentifier))
    }

    /// An element or pixel belongs to the window we inspected, even if another window is now key.
    func actionWindow(_ app: NSRunningApplication, _ request: Request) -> AXUIElement? {
        if request.command != "menu", request.element != nil || request.x != nil || request.command == "drag" {
            return snapshots[app.processIdentifier]?.window
        }
        return keyWindow(app)
    }

    /// Starts or keeps the session for a call on the app: the person's hand in `window`
    /// takes over. Behind the person's work, which is unless the call asked for the front, the menu names the app.
    func begin(_ app: NSRunningApplication, _ request: Request, window: AXUIElement?) {
        overlay.begin(in: Targets.name(app), background: request.front != true)
        overlay.operating(in: window, pid: app.processIdentifier)
    }

    /// A `state` shows as looking.
    private func look(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        begin(app, request, window: try? targetWindow(app))
        defer {
            overlay.finishAction()
        }
        overlay.show(ActionLook(state: .look, target: Targets.name(app)))
        return try await buildState(app, request)
    }

    /// Wraps one action in the overlay: the cursor glides to the target first and shows the action there.
    func act(_ app: NSRunningApplication, _ request: Request, at point: CGPoint?, as action: ActionLook, reportPoint: Bool = true, _ body: () async throws -> [String: Any]) async throws -> [String: Any] {
        try checkStopped()
        begin(app, request, window: actionWindow(app, request))
        defer {
            overlay.finishAction()
        }
        if let point {
            try await overlay.glide(to: point)
        }
        // The way there holds nobody up; only the action itself waits for an agent that has the front.
        var result = try await helper.gate.hold(front: request.front == true) {
            if request.front != true {
                overlay.keepPersonInFront(for: 3)
            }
            try checkAction(app, request)
            var shown = action
            // A click points first and presses at the moment the event goes out.
            if action.state == .click {
                shown.state = .hover
            }
            overlay.show(shown)
            return try await body()
        }
        if let point, reportPoint {
            result["point"] = ["x": Double(point.x.rounded()), "y": Double(point.y.rounded())]
        }
        result["app"] = Targets.descriptor(app)
        return result
    }
}
