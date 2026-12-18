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
        if let key = AX.keyWindow(of: AXUIElementCreateApplication(pid)) {
            let root = AX.container(of: key).window ?? key
            if let expected, !CFEqual(expected, root) {
                throw AgentError("the window changed. Read a fresh state")
            }
            return key
        }
        // AXWindows can be empty on a different Space. Reuse an actual live AX object only when its original
        // window number still belongs to this process and its frame is unambiguous. Never use cached text.
        if let previous, !app.isHidden, previous.seenOnScreen, !previous.app.isTerminated,
           expected.map({ CFEqual($0, previous.window) }) ?? true,
           AX.role(previous.window) == kAXWindowRole, AX.pid(previous.window) == pid,
           AX.attribute(previous.window, kAXMinimizedAttribute) as? Bool == false,
           let frame = AX.frame(previous.window),
           let target = WindowStack.cursorTarget(pid: pid, frame: frame, in: WindowCapture.stack(includingOtherSpaces: true)),
           !target.onScreen, target.id == previous.windowNumber {
            return previous.window
        }
        if let previous, AX.attribute(previous.window, kAXMinimizedAttribute) as? Bool == true {
            throw AgentError("the window of \(Targets.name(app)) is minimized")
        }
        if Targets.hasWindowElsewhere(pid) {
            throw AgentError("accessibility cannot currently find a window of \(Targets.name(app)). It may be minimized or on another Space")
        }
        throw AgentError("\(Targets.name(app)) has no window open that accessibility can see")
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
        if let snapshot, snapshot.spaceGeneration != overlay.spaceGeneration {
            if request.x != nil || request.toX != nil {
                throw AgentError("the Space changed. Take a new screenshot before using pixels")
            }
            for index in [request.element, request.toElement].compactMap({ $0 }) where snapshot.handles.byIndex[index] == nil {
                throw AgentError("the Space changed and the element is no longer in the last state")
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
        let application = AXUIElementCreateApplication(pid)
        guard !app.isTerminated, !app.isHidden, let key = AX.keyWindow(of: application) else {
            // A windowless app can still offer an application menu, e.g. File > New.
            if request.command == "menu", snapshot == nil, !app.isHidden, !app.isTerminated, !Targets.hasWindowElsewhere(pid) {
                return
            }
            throw AgentError("the application window is unavailable for background input")
        }
        let root = AX.container(of: key).window ?? key
        guard snapshot.map({ CFEqual($0.window, root) }) ?? true,
              AX.attribute(root, kAXMinimizedAttribute) as? Bool != true,
              let frame = AX.frame(root),
              let target = WindowStack.cursorTarget(pid: pid, frame: frame, in: WindowCapture.stack(includingOtherSpaces: true)),
              snapshot?.windowNumber.map({ $0 == target.id }) ?? true else {
            throw AgentError("the original window cannot be identified. Read a fresh state")
        }
        if request.x != nil || request.toX != nil {
            guard snapshot?.frame == frame, snapshot?.windowNumber == target.id else {
                throw AgentError("the window changed. Take a new screenshot before using pixels")
            }
        }
        if !target.onScreen {
            guard request.command == "set-value", let snapshot, snapshot.seenOnScreen, snapshot.windowNumber == target.id,
                  let index = request.element, snapshot.handles.byIndex[index] != nil else {
                throw AgentError("this action requires the original window on the current Space")
            }
        }
    }

    func checkSetValue(_ app: NSRunningApplication, _ request: Request, element: AXUIElement) throws {
        try checkAction(app, request)
        guard let snapshot = snapshots[app.processIdentifier], request.front != true else {
            return
        }
        let onScreen = WindowCapture.onScreenStack().contains { $0.id == snapshot.windowNumber && $0.pid == app.processIdentifier }
        guard !onScreen || snapshot.spaceGeneration != overlay.spaceGeneration else {
            return
        }
        guard !Self.looksChromiumBased(app.bundleURL), let index = request.element,
              let original = snapshot.handles.byIndex[index], CFEqual(original, element),
              let expected = snapshot.fields[index], let info = ElementInfo.read(element),
              info.sequenceField(visible: snapshot.frame, maxText: .max) == expected,
              AX.pid(element) == app.processIdentifier,
              let parent = AX.container(of: element).window, CFEqual(parent, snapshot.window),
              let key = AX.keyWindow(of: AXUIElementCreateApplication(app.processIdentifier)), CFEqual(key, parent),
              AX.attribute(parent, kAXModalAttribute) as? Bool != true,
              AX.attribute(parent, kAXMinimizedAttribute) as? Bool == false,
              let children = AX.attribute(parent, kAXChildrenAttribute) as? [AXUIElement],
              children.count <= 64, !children.contains(where: { AX.role($0) == kAXSheetRole }),
              AX.attribute(element, "AXProtectedContent") as? Bool != true else {
            throw AgentError("the original field cannot be verified after the Space changed")
        }
    }
}
