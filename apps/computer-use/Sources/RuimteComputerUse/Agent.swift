import AppKit
import ApplicationServices
import ComputerUseCore
import Phantom

struct Snapshot {
    let app: NSRunningApplication
    let revision = UUID()
    let windowID: String
    let windowNumber: CGWindowID?
    let seenOnScreen: Bool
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

private enum Response {
    static func success(_ result: [String: Any]) -> Data {
        encode(["ok": true, "result": result])
    }

    static func failure(_ message: String, code: String? = nil) -> Data {
        var object: [String: Any] = ["ok": false, "error": message]
        if let code {
            object["code"] = code
        }
        return encode(object)
    }

    static func failure(_ error: AgentError) -> Data {
        failure(error.message, code: error.code)
    }

    private static func encode(_ object: [String: Any]) -> Data {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else {
            return Data(#"{"ok":false,"error":"the agent could not encode its answer"}"#.utf8)
        }
        return data
    }
}

@MainActor
final class Agent {
    static let defaultMaxDepth = 60
    static let defaultMaxElements = 500
    static let defaultMaxText = 100
    static let maxScreenshotWidth: CGFloat = 1280
    /// How much of a window `--find` and `wait` read before they give up on the rest.
    static let searchLimit = 5000
    /// Tells a daemon that the handles it remembers came from another run of this app, which numbers from 0 again.
    static let instance = UUID().uuidString
    static let supportsSequence = !CommandLine.arguments.contains("--no-sequence")
    private static let queuedCommands: Set<String> = ["state", "click", "scroll", "type", "key", "set-value", "open", "menu", "read", "drag", "sequence-step", "sequence-state"]

    let home: Home
    private let trialOwner: pid_t?
    private var trialLockReport: GuardianLockReport?
    let overlay: Overlay
    var snapshots: [pid_t: Snapshot] = [:]
    var sequence: GuardedSequence?
    var sessionID: String?
    /// Releasing AX objects at a turn boundary must not make an old number point at a new element.
    private var nextHandle: [pid_t: Int] = [:]
    var menuTables: [pid_t: HandleTable] = [:]
    private var chromium: [pid_t: ChromiumMode] = [:]
    private var queueTail: Task<Void, Never>?
    private var queued: [UUID: Task<Data, Never>] = [:]
    private var desktop = DesktopSession()
    private var foregroundCalls = 0
    private var quitting = false

    init(home: Home, trialOwner: pid_t? = nil) {
        self.home = home
        self.trialOwner = trialOwner
        overlay = Overlay(home: home, trial: trialOwner != nil)
        overlay.presentationSession = { [weak self] config in
            guard let self, !self.quitting, Home.isDevelopment(bundleIdentifier: Bundle.main.bundleIdentifier),
                  !self.desktop.unavailable else { return nil }
            return GuardianSession(config: config, turn: self.sessionID, control: self.overlay.control,
                                   foregroundBusy: self.foregroundCalls > 0)
        }
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.5)
        overlay.onEnd = { [weak self] in
            self?.releaseWindows()
        }
        overlay.onInterrupt = { [weak self] _ in
            guard let self else {
                return
            }
            self.sequence = nil
            for task in self.queued.values {
                task.cancel()
            }
        }
        observeDesktop()
    }

    private func observeDesktop() {
        let workspace = NSWorkspace.shared.notificationCenter
        let distributed = DistributedNotificationCenter.default()
        // The distributed signals are advisory. A lock invalidates work, an unlock never
        // authorizes a write. Neither the screen waking nor a quiet input device is an unlock.
        let changes: [(NotificationCenter, Notification.Name, DesktopSession.Change)] = [
            (workspace, NSWorkspace.sessionDidResignActiveNotification, .leftConsole),
            (workspace, NSWorkspace.sessionDidBecomeActiveNotification, .returnedToConsole),
            (distributed, Notification.Name("com.apple.screenIsLocked"), .locked),
            (distributed, Notification.Name("com.apple.screenIsUnlocked"), .unlocked),
        ]
        for (center, name, change) in changes {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.desktopChanged(change)
                }
            }
        }
    }

    private func desktopChanged(_ change: DesktopSession.Change) {
        let hadTrialWindow = trialOwner.map { snapshots[$0] != nil } ?? false
        desktop.receive(change)
        for task in queued.values {
            task.cancel()
        }
        releaseWindows()
        if trialOwner != nil {
            let released = snapshots.isEmpty && menuTables.isEmpty && sequence == nil && sessionID == nil
            var report = trialLockReport ?? .interrupted
            report.receive(change, desktop: desktop, hadWindow: hadTrialWindow, windowsReleased: released)
            trialLockReport = report
        }
        if overlay.guardian != nil {
            overlay.stop(presentFeedback: false)
            return
        }
        // A session the person paused or took over must not resume on unlock.
        if overlay.control.mode == .running {
            _ = try? overlay.presence("end", step: nil, ends: false)
        }
    }

    func prepareForTermination() {
        guard !quitting else { return }
        quitting = true
        for task in queued.values {
            task.cancel()
        }
        overlay.dismissGuardian()
    }

    func handle(_ data: Data) async -> Data {
        if let refusal = authenticate(data) {
            return Response.failure(refusal, code: "home-refused")
        }
        guard !quitting else {
            return Response.failure("the Computer Use helper is quitting")
        }
        let request: Request
        do {
            request = try JSONDecoder().decode(Request.self, from: data)
        } catch {
            return Response.failure("malformed request: \(error)")
        }
        if let trialOwner {
            guard GuardianTrial.allows(request, parent: trialOwner, lockReport: trialLockReport) else {
                return Response.failure("outside the guardian preview")
            }
            if request.command == GuardianLockReport.command {
                // Revoke input before asking the person to lock, even if a notification is lost.
                let report = trialLockReport ?? (snapshots[trialOwner] != nil && queued.isEmpty ? .ready : .interrupted)
                trialLockReport = report
                for task in queued.values {
                    task.cancel()
                }
                return Response.success(["instance": Self.instance, "phase": report.rawValue])
            }
        }
        if let action = SessionAction(rawValue: request.command) {
            return Response.success(overlay.press(action))
        }
        switch request.command {
        case "doctor":
            return await respond {
                var result = Permissions.doctor(prompt: (request.prompt ?? true) && self.desktopAvailable, only: request.grant)
                result["session"] = self.overlay.control.summary
                result["instance"] = Self.instance
                result["desktop"] = ["token": self.desktop.token, "unavailable": !self.desktopAvailable] as [String: Any]
                result["sequence"] = Self.supportsSequence
                return result
            }
        case "apps":
            return await respond {
                try self.checkDesktop(request)
                return Targets.list()
            }
        case "quit":
            prepareForTermination()
            Task {
                try? await Task.sleep(for: .milliseconds(150))
                NSApp.terminate(nil)
            }
            return Response.success(["stopped": true])
        case "presence":
            if desktop.unavailable && request.state != "end" {
                return Response.success(["session": false, "shown": NSNull()])
            }
            return await respond { try self.overlay.presence(request.state, step: request.step, ends: request.ends == true) }
        case "clear-stop":
            // The daemon tells the stopped agent itself, so another agent it serves is not refused for that stop.
            overlay.clearStop()
            return Response.success(["session": overlay.control.summary])
        case let command where Self.queuedCommands.contains(command):
            let started = ContinuousClock.now
            return await enqueue {
                await self.respond { try await self.perform(request, started: started) }
            }
        case "wait":
            // Outside the queue, since it only reads and may take two minutes; a pause or a stop still cancels it.
            return await interruptible(Task {
                await self.respond { try await self.perform(request) }
            })
        default:
            return Response.failure("unknown command \"\(request.command)\"")
        }
    }

    /// Security boundary: this app holds Accessibility and Screen Recording, so a caller has to prove it is the
    /// Ruimte of this home the same way a local process proves it to the daemon.
    private func authenticate(_ data: Data) -> String? {
        guard let secret = LocalSecret.read(at: home.secretPath) else {
            return "refused: there is no local secret at \(home.secretPath) yet; the daemon writes it on its first start"
        }
        guard let credential = try? JSONDecoder().decode(Credential.self, from: data),
              let presented = credential.secret,
              LocalSecret.matches(presented, secret) else {
            return "refused: the request does not carry the local secret of \(home.path)"
        }
        return nil
    }

    private func respond(_ body: () async throws -> [String: Any]) async -> Data {
        do {
            return Response.success(try await body())
        } catch is CancellationError {
            if quitting {
                return Response.failure("the Computer Use helper is quitting")
            }
            return Response.failure(overlay.refusal ?? AgentError.stopped)
        } catch let error as AgentError {
            return Response.failure(error)
        } catch {
            return Response.failure("\(error)")
        }
    }

    /// Runs commands one at a time: two clients interleaving clicks and keys would race for the focus.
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
            return Response.failure(overlay.recovering || overlay.control.stopped ? .stopped : .desktopChanged)
        }
        return result
    }

    // A helper started after a switch may have missed the notification.
    private var desktopAvailable: Bool {
        guard !desktop.unavailable, let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        return session[kCGSessionOnConsoleKey] as? Bool == true
            && session[kCGSessionLoginDoneKey] as? Bool == true
            && NSWorkspace.shared.frontmostApplication?.bundleIdentifier != "com.apple.loginwindow"
    }

    func checkDesktop(_ request: Request) throws {
        if overlay.recovering || (overlay.control.stopped && request.command != "state") {
            throw AgentError.stopped
        }
        guard desktopAvailable else { throw AgentError.desktopUnavailable }
        try desktop.checkToken(request.desktopToken)
        try request.checkDeadline(nowMs: Date().timeIntervalSince1970 * 1000)
    }

    private func perform(_ request: Request, started: ContinuousClock.Instant = .now) async throws -> [String: Any] {
        try Task.checkCancellation()
        try checkDesktop(request)
        let target = request.command == "open" ? nil : try Targets.resolve(request.app)
        let previous = target.flatMap { snapshots[$0.processIdentifier] }
        try desktop.check(request, hasSnapshot: sessionID == request.sessionID && previous?.app.isTerminated == false)
        if let guardian = overlay.guardian {
            if guardian.turn != request.sessionID {
                overlay.dismissGuardian(restoreFocus: true)
            }
            try guardian.check(request)
        }
        let foreground = request.front == true
        if foreground { foregroundCalls += 1 }
        defer {
            if foreground { foregroundCalls -= 1 }
        }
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
                chromium[pid] = nil
                sequence = nil
            }
            switch request.command {
            case "click", "type", "key", "scroll", "drag", "menu", "set-value":
                try checkAction(app, request)
            case "read", "wait":
                if let index = request.element, let snapshot = snapshots[pid],
                   snapshot.spaceGeneration != overlay.spaceGeneration, snapshot.handles.byIndex[index] == nil {
                    throw AgentError("the Space changed. Read a fresh state before using an older element")
                }
                if request.command == "read" {
                    try checkRead(app, window: snapshots[pid]?.window)
                }
            default:
                break
            }
            switch request.command {
            case "sequence-step", "sequence-state":
                return try await runSequenceCommand(app, request, started: started)
            case "state":
                overlay.clearStop()
                try checkStopped()
                var state = try await look(app, request)
                try checkStopped()
                if let trialOwner {
                    let fields = snapshots[trialOwner]?.handles.byIndex.filter {
                        AX.role($0.value) == kAXTextFieldRole && AX.string($0.value, kAXIdentifierAttribute) == GuardianTrial.field
                    }
                    guard fields?.count == 1, let index = fields?.first?.key else {
                        throw AgentError("the guardian sample field is missing or ambiguous")
                    }
                    state["sample"] = index
                }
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
                if let trialOwner {
                    guard let index = request.element, let field = snapshots[trialOwner]?.handles.byIndex[index],
                          AX.role(field) == kAXTextFieldRole,
                          AX.string(field, kAXIdentifierAttribute) == GuardianTrial.field else {
                        throw AgentError("outside the guardian sample field")
                    }
                }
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
        // A sheet is its own AX element and its own window on screen; the tree and the picture start at its parent.
        let root = AX.container(of: keyWindow).window ?? keyWindow
        let rootFrame = AX.frame(root) ?? .zero
        let windowTarget = WindowStack.cursorTarget(pid: pid, frame: rootFrame, in: WindowCapture.stack(includingOtherSpaces: true))
        let earlier = snapshots[pid]
        let sameWindow = earlier.flatMap { CFEqual($0.window, root) ? $0 : nil }
        // Never retire handles into a different window, where an identical label could redirect an action.
        let previous = sameWindow?.handles ?? HandleTable(startingAt: nextHandle[pid] ?? 0)
        let sameSpace = sameWindow?.spaceGeneration == generation
        if let earlier, sameWindow == nil, earlier.spaceGeneration != generation {
            // A sibling on this Space may have replaced the app's key window while the agent was away.
            snapshots[pid] = nil
            throw AgentError("the Space and window changed. Read a fresh state before operating another window")
        }
        if let index = request.within, !sameSpace, sameWindow?.handles.byIndex[index] == nil {
            throw AgentError("the window or Space changed. Read the full state first")
        }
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
            chromium[pid] = .enhanced
            mode = .enhanced
            try await Task.sleep(for: .milliseconds(600))
            walker = walkTree(appElement, root: root, keyWindow: keyWindow, request: request, previous: previous, from: subtree)
        }
        guard walker.readRoot else {
            throw AgentError("accessibility lost the requested window or element while reading it")
        }
        var handles = walker.handles
        if sameSpace {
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
        if windowTarget?.onScreen != true || (sameWindow?.windowNumber != nil && sameWindow?.windowNumber != windowTarget?.id) {
            captureProblem = "the window is outside the active Space, minimized, or could not be matched uniquely"
            screenshot["error"] = captureProblem
            notes.append("no current picture of the original window is available")
        } else if request.screenshot == false {
            screenshot["error"] = "skipped (no_screenshot)"
            // Pixels the agent reads off its last picture still map while the window has not moved or changed size.
            if sameSpace, let sameWindow, let picture = sameWindow.capture, sameWindow.frame == rootFrame {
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
                    directory: URL(fileURLWithPath: home.screenshotDirectory, isDirectory: true)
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
            let current = WindowStack.cursorTarget(pid: pid, frame: AX.frame(root) ?? .zero, in: WindowCapture.stack(includingOtherSpaces: true))
            guard current?.id == shot.windowID, current?.onScreen == true, current?.frame == windowTarget?.frame else {
                throw AgentError("the original window changed while taking its screenshot. Read a fresh state")
            }
        }
        guard generation == overlay.spaceGeneration, !app.isTerminated, snapshots[pid]?.revision == earlier?.revision else {
            throw AgentError("the session or Space changed while reading the window. Read a fresh state")
        }
        let snapshot = Snapshot(
            app: app, windowID: sameWindow?.windowID ?? UUID().uuidString,
            windowNumber: sameWindow?.windowNumber ?? windowTarget?.id,
            seenOnScreen: sameWindow?.seenOnScreen == true || windowTarget?.onScreen == true,
            wasActive: app.isActive, spaceGeneration: generation, fields: walker.sequenceFields, window: root,
            frame: rootFrame, handles: handles, capture: capture, captureProblem: captureProblem
        )
        sequence = nil
        snapshots[pid] = snapshot
        nextHandle[pid] = handles.nextIndex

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
            "instance": Self.instance,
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
        } else if mode != .none, let windowTarget, !windowTarget.onScreen || WindowStack.isCovered(windowTarget.id, in: WindowCapture.onScreenStack().filter { $0.pid != getpid() }) {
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
    func settle(_ app: NSRunningApplication, timeout: Duration = .seconds(3)) async -> Bool {
        let expected = snapshots[app.processIdentifier]?.window
        let clock = ContinuousClock()
        let deadline = clock.now + timeout
        var stability = TreeStability()
        try? await Task.sleep(for: .milliseconds(120))
        while !Task.isCancelled && clock.now < deadline {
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
        let walker = walkTree(appElement, root: AX.container(of: keyWindow).window ?? keyWindow, keyWindow: keyWindow, request: request, previous: HandleTable())
        return walker.readRoot ? walker : nil
    }

    /// Chromium and Electron build their accessibility tree only once an assistive app asks for it.
    private func prepareChromium(_ app: NSRunningApplication, _ appElement: AXUIElement) async -> ChromiumMode {
        let pid = app.processIdentifier
        if let known = chromium[pid] {
            return known
        }
        guard Self.looksChromiumBased(app.bundleURL) else {
            chromium[pid] = ChromiumMode.none
            return .none
        }
        AXUIElementSetAttributeValue(appElement, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        chromium[pid] = .manual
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

    func keyWindowFrame(_ app: NSRunningApplication) -> CGRect? {
        AX.keyWindow(of: AXUIElementCreateApplication(app.processIdentifier)).flatMap(AX.frame)
    }

    /// An element or pixel belongs to the window we inspected, even if another window is now key.
    func actionWindowFrame(_ app: NSRunningApplication, _ request: Request) -> CGRect? {
        if request.command != "menu", request.element != nil || request.x != nil || request.command == "drag" {
            return snapshots[app.processIdentifier].flatMap { AX.frame($0.window) }
        }
        return keyWindowFrame(app)
    }

    /// Starts or keeps the session for a call on the app: `point` picks the screen, and the person's hand in
    /// `window` takes over. Behind the person's work, which is unless the call asked for the front, the menu names the app.
    func begin(_ app: NSRunningApplication, _ request: Request, near point: CGPoint?, window: CGRect?) {
        overlay.begin(near: point, background: request.front == true ? nil : Targets.name(app))
        overlay.operating(in: window, pid: app.processIdentifier)
    }

    /// A `state` shows as looking.
    private func look(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let frame = keyWindowFrame(app)
        begin(app, request, near: frame?.center, window: frame)
        defer {
            overlay.finishAction()
        }
        overlay.show(ActionLook(state: .look, target: Targets.name(app)))
        return try await buildState(app, request)
    }

    /// Wraps one action in the overlay: in front the cursor glides to the target first and shows the action there.
    func act(_ app: NSRunningApplication, _ request: Request, at point: CGPoint?, as action: ActionLook, reportPoint: Bool = true, _ body: () async throws -> [String: Any]) async throws -> [String: Any] {
        try checkStopped()
        begin(app, request, near: point, window: actionWindowFrame(app, request))
        if request.front != true {
            overlay.expectGuardianActivation(of: app.processIdentifier, for: 3)
            overlay.keepPersonInFront(for: 3)
        }
        defer {
            overlay.finishAction()
        }
        if let point {
            try await overlay.glide(to: point)
        }
        try checkAction(app, request)
        var shown = action
        // A click points first and presses at the moment the event goes out.
        if action.state == .click {
            shown.state = .hover
        }
        overlay.show(shown)
        var result = try await body()
        if let point, reportPoint {
            result["point"] = ["x": Double(point.x.rounded()), "y": Double(point.y.rounded())]
        }
        result["app"] = Targets.descriptor(app)
        return result
    }
}
