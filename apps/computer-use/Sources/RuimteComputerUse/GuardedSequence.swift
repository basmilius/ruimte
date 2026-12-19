import AppKit
import ApplicationServices
import ComputerUseCore
import Phantom

struct GuardedSequence {
    let ticket: SequenceTicket
    let fields: [Int: SequenceField]
    let deadline: ContinuousClock.Instant
}

extension Request {
    var offersSequence: Bool {
        command == "state" && sessionID?.isEmpty == false && screenshot == false && front != true && find == nil && within == nil
    }
}

extension Agent {
    func offerSequence(_ snapshot: Snapshot, sessionID: String, walker: TreeWalker, result: inout [String: Any]) {
        let budget = ContinuousClock.now + .milliseconds(300)
        guard !walker.hasDialog, !walker.sequenceFields.isEmpty,
              (try? checkSequenceWindow(snapshot, until: budget)) != nil else {
            return
        }
        let fields = walker.sequenceFields.filter { index, _ in
            guard ContinuousClock.now < budget, let element = snapshot.handles.byIndex[index] else {
                return false
            }
            return Self.writableField(element)
        }
        guard !fields.isEmpty else {
            return
        }
        let ticket = SequenceTicket(sessionID: sessionID, windowID: snapshot.windowID, token: UUID().uuidString, elements: Set(fields.keys))
        sequence = GuardedSequence(ticket: ticket, fields: fields, deadline: .now + .seconds(120))
        result["sequenceToken"] = ticket.token
        result["sequenceElements"] = fields.keys.sorted()
    }

    private static func writableField(_ element: AXUIElement) -> Bool {
        guard let flags = AX.values(element, [kAXEnabledAttribute, "AXProtectedContent", kAXHiddenAttribute]) else {
            return false
        }
        return flags[0] as? Bool == true && flags[1] as? Bool != true && flags[2] as? Bool != true
            && AX.isSettable(element, kAXValueAttribute)
    }

    /// AppKit can expose a modal as a sheet, a separate window, or the focused control's containing dialog.
    private static func clearOfDialogs(_ element: AXUIElement, until deadline: ContinuousClock.Instant) -> Bool {
        guard ContinuousClock.now < deadline,
              let attributes = AX.values(element, [kAXRoleAttribute, kAXSubroleAttribute, kAXModalAttribute]),
              let role = attributes[0] as? String else {
            return false
        }
        let subrole = attributes[1] as? String
        return role != kAXSheetRole && subrole != kAXDialogSubrole && subrole != kAXSystemDialogSubrole
            && subrole != "AXApplicationAlert" && subrole != "AXApplicationDialog" && attributes[2] as? Bool != true
    }

    private func checkSequenceWindow(_ snapshot: Snapshot, until deadline: ContinuousClock.Instant) throws {
        let app = snapshot.app
        let pid = app.processIdentifier
        let application = AXUIElementCreateApplication(pid)
        try checkTakeover(snapshot)
        guard !app.isTerminated, !app.isHidden, snapshots[pid]?.revision == snapshot.revision,
              overlay.spaceGeneration == snapshot.spaceGeneration, ContinuousClock.now < deadline,
              let key = AX.keyWindow(of: application), CFEqual(key, snapshot.window),
              AX.string(key, kAXSubroleAttribute) == kAXStandardWindowSubrole,
              AX.attribute(key, kAXMinimizedAttribute) as? Bool != true,
              AX.attribute(key, kAXModalAttribute) as? Bool != true,
              let children = AX.attribute(key, kAXChildrenAttribute) as? [AXUIElement],
              children.count <= 64, children.allSatisfy({ Self.clearOfDialogs($0, until: deadline) }),
              AX.openMenus(of: application).isEmpty,
              let windows = AX.attribute(application, kAXWindowsAttribute) as? [AXUIElement],
              windows.count <= 32, windows.contains(where: { CFEqual($0, key) }),
              windows.allSatisfy({ Self.clearOfDialogs($0, until: deadline) }),
              let frame = AX.frame(key), frame == snapshot.frame,
              let target = WindowStack.cursorTarget(pid: pid, frame: frame, in: WindowCapture.stack(includingOtherSpaces: true)),
              target.id == snapshot.windowNumber, target.onScreen,
              !WindowStack.isCovered(target.id, in: WindowCapture.onScreenStack().filter { $0.pid != getpid() }) else {
            throw AgentError("the original window is unavailable, covered, or has a dialog or menu open")
        }
        if let focused = AX.element(application, kAXFocusedUIElementAttribute) {
            var current: AXUIElement? = focused
            for _ in 0..<64 {
                guard let node = current, Self.clearOfDialogs(node, until: deadline) else {
                    throw AgentError("the focused control is no longer in the original window")
                }
                if CFEqual(node, key) {
                    return
                }
                current = AX.element(node, kAXParentAttribute)
            }
            throw AgentError("the focused control's window cannot be verified")
        }
    }

    private func checkField(_ element: AXUIElement, expected: SequenceField, in snapshot: Snapshot, until deadline: ContinuousClock.Instant) throws {
        try checkSequenceWindow(snapshot, until: deadline)
        guard AX.pid(element) == snapshot.app.processIdentifier, Self.writableField(element),
              let parent = AX.element(element, kAXWindowAttribute) ?? AX.container(of: element).window,
              CFEqual(parent, snapshot.window),
              let info = ElementInfo.read(element), info.sequenceField(visible: snapshot.frame, maxText: .max) == expected else {
            throw AgentError("the original text field, its value, or its availability changed")
        }
    }

    func runSequenceCommand(_ app: NSRunningApplication, _ request: Request, started: ContinuousClock.Instant) async throws -> [String: Any] {
        try checkStopped()
        let nowMs = Date().timeIntervalSince1970 * 1000
        guard let current = sequence, let snapshot = snapshots[app.processIdentifier],
              current.ticket.matches(request, windowID: snapshot.windowID, nowMs: nowMs),
              let timeout = request.timeout, let deadlineMs = request.deadlineMs else {
            throw AgentError("this sequence no longer matches the inspected window. Read a fresh state")
        }
        // Consume before the first suspension. Stop, takeover or cancellation must leave no way to retry a write.
        sequence = nil
        let deadline = min(current.deadline, started + .seconds(timeout), .now + .milliseconds(min(45_000, deadlineMs - nowMs)))
        guard ContinuousClock.now < deadline else {
            throw AgentError("the sequence expired. Read a fresh state")
        }
        if request.command == "sequence-state" {
            var final = Request(command: "sequence-state")
            final.screenshot = false
            final.sessionID = request.sessionID
            final.desktopToken = request.desktopToken
            final.deadlineMs = request.deadlineMs
            return try await buildState(app, final, expected: snapshot.window)
        }
        guard let index = request.element, let value = request.value, current.ticket.allows(index, value: value),
              let expected = current.fields[index], let element = snapshot.handles.byIndex[index] else {
            throw AgentError("invalid or already used sequence field or value")
        }

        var attempted = false
        var confirmed = false
        var note: String?
        let point = expected.frame.center
        begin(app, request, near: point, window: snapshot.frame)
        defer { overlay.finishAction() }
        do {
            overlay.point(at: point)
            overlay.show(ActionLook(state: .type, target: Targets.name(app)))
            await Task.yield()
            let confirmation = try await AXValueWait.confirm(element, pid: app.processIdentifier, wanted: value, deadline: deadline) {
                try self.checkStopped()
                try self.checkField(element, expected: expected, in: snapshot, until: deadline)
                try self.checkSession(request)
                try self.checkTakeover(snapshot)
                guard ContinuousClock.now < deadline else {
                    throw AgentError("the sequence expired before the write")
                }
                attempted = true
                guard AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, value as CFString) == .success else {
                    throw AgentError("the app did not acknowledge the write. Read the field before deciding what to do next")
                }
            }
            confirmed = confirmation.met
            if !confirmed {
                note = "the app did not confirm the requested value"
            }
            try checkSequenceWindow(snapshot, until: deadline)
        } catch let error as AgentError {
            note = error.message
        } catch {
            note = "the sequence was interrupted"
        }

        var result: [String: Any] = ["confirmed": confirmed, "attempted": attempted]
        if let note {
            result["note"] = note
        }
        if !Task.isCancelled, overlay.refusal == nil, sessionID == request.sessionID,
           snapshots[app.processIdentifier]?.revision == snapshot.revision, ContinuousClock.now < deadline {
            let ticket = current.ticket.after(index, token: UUID().uuidString, confirmed: confirmed && note == nil)
            sequence = GuardedSequence(ticket: ticket, fields: current.fields, deadline: deadline)
            result["sequenceToken"] = ticket.token
        }
        return result
    }
}
