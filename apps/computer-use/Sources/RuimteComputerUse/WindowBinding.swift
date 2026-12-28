import AppKit
import ApplicationServices
import ComputerUseCore

extension Agent {
    func releaseWindows() {
        sequence = nil
        snapshots.removeAll()
        menuTables.removeAll()
        sessionID = nil
    }

    /// The daemon may hand the helper to another caller while the previous cursor is fading.
    func bindSession(_ request: Request) throws {
        if request.command == "sequence-step" || request.command == "sequence-state" {
            guard request.sessionID != nil, request.sessionID == sessionID else {
                throw AgentError("this sequence belongs to an earlier session")
            }
            return
        }
        sequence = nil
        if sessionID != request.sessionID {
            releaseWindows()
            sessionID = request.sessionID
        }
    }

    func targetWindow(_ app: NSRunningApplication, expected: AXUIElement? = nil) throws -> AXUIElement {
        let pid = app.processIdentifier
        let previous = snapshots[pid]
        guard !app.isTerminated else {
            throw AgentError("the app closed")
        }
        let key = AX.keyWindow(of: AXUIElementCreateApplication(pid))
        if let previous, staysWithWindow(previous, key: key), expected.map({ CFEqual($0, previous.window) }) ?? true {
            return previous.window
        }
        if let key {
            let root = AX.rootWindow(of: key)
            if let expected, !CFEqual(expected, root) {
                throw AgentError("the window changed. Read a fresh state")
            }
            return key
        }
        if !app.isHidden, let hidden = helper.windows.hidden(of: pid).first(where: { window in expected.map { CFEqual($0, window) } ?? true }) {
            return hidden
        }
        if let previous, AX.attribute(previous.window, kAXMinimizedAttribute) as? Bool == true {
            throw AgentError("the window of \(Targets.name(app)) is minimized")
        }
        if Targets.hasWindowElsewhere(pid) {
            throw AgentError("accessibility cannot find the window of \(Targets.name(app)). It is minimized, or on another Space where it was not read before; ask the person to show it once")
        }
        throw AgentError("\(Targets.name(app)) has no window open that accessibility can see")
    }

    /// Accessibility names no window of a hidden Space, or one of the same app on the visible Space instead. The window of
    /// the last state goes on answering there, and its number still tells it apart from every other.
    private func staysWithWindow(_ previous: Snapshot, key: AXUIElement?) -> Bool {
        let app = previous.app
        let root = key.map(AX.rootWindow)
        guard let number = previous.windowNumber, !app.isHidden, !app.isTerminated, root.map({ !CFEqual($0, previous.window) }) ?? true,
              let window = WindowCapture.window(of: previous.window, pid: app.processIdentifier, frame: AX.frame(previous.window)), window.id == number,
              AX.role(previous.window) == kAXWindowRole, AX.attribute(previous.window, kAXMinimizedAttribute) as? Bool == false else {
            return false
        }
        return WindowStack.staysWithWindow(
            onScreen: window.onScreen,
            spaceChanged: previous.spaceGeneration != overlay.spaceGeneration,
            key: root.flatMap(PrivateAPI.windowNumber),
            keyBefore: previous.keyNumber
        )
    }

    func checkRead(_ app: NSRunningApplication, window: AXUIElement?) throws {
        try checkStopped()
        _ = try targetWindow(app, expected: window)
    }

    /// A Space switch can activate the target before the activation notification reaches the main actor.
    /// An app already in front at the initial state is allowed to stay there.
    func checkTakeover(_ snapshot: Snapshot) throws {
        if snapshot.app.isActive && !snapshot.wasActive {
            overlay.takeOver()
            throw AgentError.takenOver
        }
    }

    // A wait can overlap a queued action and outlive the session that started it.
    func checkSession(_ request: Request) throws {
        try checkStopped()
        try checkDesktop(request)
        guard request.sessionID == sessionID else {
            throw AgentError("the computer use session changed")
        }
    }

    /// Keys, clicks and menus can move focus. In the background they require a current, on-screen target.
    func checkAction(_ app: NSRunningApplication, _ request: Request) throws {
        try checkSession(request)
        let pid = app.processIdentifier
        let snapshot = snapshots[pid]
        if let snapshot, request.x != nil || request.toX != nil {
            let frame = AX.frame(snapshot.window)
            guard frame == snapshot.frame, WindowCapture.window(of: snapshot.window, pid: pid, frame: frame)?.id == snapshot.windowNumber else {
                throw AgentError("the window changed. Take a new screenshot before using pixels")
            }
        }
        guard request.front != true else {
            return
        }
        if let snapshot, snapshot.spaceGeneration != overlay.spaceGeneration {
            try checkTakeover(snapshot)
        }
        if request.command == "menu", request.path == nil {
            return
        }
        guard !app.isTerminated, !app.isHidden, let key = try? targetWindow(app) else {
            // A windowless app can still offer an application menu, e.g. File > New.
            if request.command == "menu", snapshot == nil, !app.isHidden, !app.isTerminated, !Targets.hasWindowElsewhere(pid) {
                return
            }
            throw AgentError("the application window is unavailable for background input")
        }
        let root = AX.rootWindow(of: key)
        guard snapshot.map({ CFEqual($0.window, root) }) ?? true,
              AX.attribute(root, kAXMinimizedAttribute) as? Bool != true,
              let frame = AX.frame(root),
              let target = WindowCapture.window(of: root, pid: pid, frame: frame),
              snapshot?.windowNumber.map({ $0 == target.id }) ?? true else {
            throw AgentError("the original window cannot be identified. Read a fresh state")
        }
        if !target.onScreen {
            guard snapshot?.windowNumber == target.id, ["click", "scroll", "set-value"].contains(request.command) else {
                throw AgentError.needsFront("The window is on another Space, where only click, scroll and set-value reach it")
            }
        }
    }

    func checkSetValue(_ app: NSRunningApplication, _ request: Request, element: AXUIElement) throws {
        try checkAction(app, request)
        guard let snapshot = snapshots[app.processIdentifier], request.front != true else {
            return
        }
        // Nobody sees a hidden Space, so the value may only go to the window the agent read.
        guard AX.container(of: element).window.map({ CFEqual($0, snapshot.window) }) ?? false else {
            throw AgentError("the field is no longer in the window of the last state. Read a fresh state")
        }
    }
}
