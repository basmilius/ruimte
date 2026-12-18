import AppKit
import ApplicationServices
import ComputerUseCore
import Phantom

struct Snapshot {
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
    private static let queuedCommands: Set<String> = ["state", "click", "scroll", "type", "key", "set-value", "open", "menu", "read", "drag"]

    let home: Home
    let overlay: Overlay
    var snapshots: [pid_t: Snapshot] = [:]
    var menuTables: [pid_t: HandleTable] = [:]
    private var chromium: [pid_t: ChromiumMode] = [:]
    private var queueTail: Task<Void, Never>?
    private var queued: [UUID: Task<Data, Never>] = [:]

    init(home: Home) {
        self.home = home
        overlay = Overlay(configPath: home.overlayConfigPath)
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.5)
        overlay.onInterrupt = { [weak self] _ in
            guard let self else {
                return
            }
            for task in self.queued.values {
                task.cancel()
            }
        }
    }

    func handle(_ data: Data) async -> Data {
        if let refusal = authenticate(data) {
            return Response.failure(refusal, code: "home-refused")
        }
        let request: Request
        do {
            request = try JSONDecoder().decode(Request.self, from: data)
        } catch {
            return Response.failure("malformed request: \(error)")
        }
        if let action = SessionAction(rawValue: request.command) {
            return Response.success(overlay.press(action))
        }
        switch request.command {
        case "doctor":
            return await respond {
                var result = Permissions.doctor(prompt: request.prompt ?? true, only: request.grant)
                result["session"] = self.overlay.control.summary
                return result
            }
        case "apps":
            return await respond { Targets.list() }
        case "quit":
            Task {
                try? await Task.sleep(for: .milliseconds(150))
                NSApp.terminate(nil)
            }
            return Response.success(["stopped": true])
        case "presence":
            return await respond { try self.overlay.presence(request.state, step: request.step, ends: request.ends == true) }
        case "clear-stop":
            // The daemon tells the stopped agent itself, so another agent it serves is not refused for that stop.
            overlay.clearStop()
            return Response.success(["session": overlay.control.summary])
        case let command where Self.queuedCommands.contains(command):
            return await enqueue {
                await self.respond { try await self.perform(request) }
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
        queued[id] = task
        let result = await task.value
        queued[id] = nil
        return result
    }

    private func perform(_ request: Request) async throws -> [String: Any] {
        try Permissions.requireAccessibility()
        let app: NSRunningApplication
        var result: [String: Any]
        if request.command == "open" {
            (app, result) = try await open(request)
        } else {
            app = try Targets.resolve(request.app)
            switch request.command {
            case "state":
                overlay.clearStop()
                try checkStopped()
                return try await look(app, request)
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
        }
        if let activationNote = overlay.takeActivationNote() {
            result["note"] = [result["note"] as? String, activationNote].compactMap { $0 }.joined(separator: "; ")
        }
        if request.withState == true {
            result["settled"] = await settle(app)
            try checkStopped()
            do {
                result["state"] = try await buildState(app, request)
            } catch let error as AgentError {
                result["state"] = ["error": error.message]
            }
        }
        return result
    }

    func buildState(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let pid = app.processIdentifier
        let appElement = AXUIElementCreateApplication(pid)
        var mode = await prepareChromium(app, appElement)
        guard let keyWindow = AX.keyWindow(of: appElement) else {
            if Targets.hasWindowElsewhere(pid) {
                throw AgentError("accessibility cannot currently find a window of \(Targets.name(app)). It may be minimized or on another Space")
            }
            throw AgentError("\(Targets.name(app)) has no window open that accessibility can see")
        }
        // A sheet is its own AX element and its own window on screen; the tree and the picture start at its parent.
        let root = AX.container(of: keyWindow).window ?? keyWindow
        let rootFrame = AX.frame(root) ?? .zero
        let earlier = snapshots[pid]
        let sameWindow = earlier.flatMap { CFEqual($0.window, root) ? $0 : nil }
        // Never retire handles into a different window, where an identical label could redirect an action.
        let previous = sameWindow?.handles ?? HandleTable(startingAt: earlier?.handles.nextIndex ?? 0)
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
        if subtree != nil {
            handles.keep(previous)
        } else {
            handles.retire(previous)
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
        if request.screenshot == false {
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
        } else {
            do {
                shot = try await WindowCapture.capture(
                    pid: pid,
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
        snapshots[pid] = Snapshot(window: root, frame: rootFrame, handles: handles, capture: capture, captureProblem: captureProblem)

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
            "screenshot": screenshot,
            "elements": lines.count,
            "tree": lines,
            "instance": Self.instance,
        ]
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
            notes.append("the window is minimized: the picture is the last frame it showed, and keys cannot reach it without front")
        } else if mode != .none, let shot, !shot.onScreen || WindowStack.isCovered(shot.windowID, in: WindowCapture.onScreenStack()) {
            // Chromium stops drawing and updating its tree for a window nothing of which shows.
            notes.append("other windows cover this window whole, so the picture and the tree may be stale until part of it shows")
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
        let appElement = AXUIElementCreateApplication(app.processIdentifier)
        let clock = ContinuousClock()
        let deadline = clock.now + timeout
        var stability = TreeStability()
        try? await Task.sleep(for: .milliseconds(120))
        while !Task.isCancelled && clock.now < deadline {
            if stability.observe(walkKeyWindow(appElement, maxElements: 400)?.lines) {
                return true
            }
            try? await Task.sleep(for: .milliseconds(120))
        }
        return false
    }

    /// The key window as it is now, with handles of its own: for a check that compares text and keeps nothing.
    func walkKeyWindow(_ appElement: AXUIElement, maxElements: Int) -> TreeWalker? {
        guard let keyWindow = AX.keyWindow(of: appElement) else {
            return nil
        }
        var request = Request(command: "state")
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
    private static func looksChromiumBased(_ bundleURL: URL?) -> Bool {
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
            overlay.keepPersonInFront(for: 3)
        }
        defer {
            overlay.finishAction()
        }
        if let point {
            try await overlay.glide(to: point)
        }
        try checkStopped()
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
