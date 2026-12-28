import AppKit
import ApplicationServices
import ComputerUseCore
import Phantom

extension Agent {
    func snapshot(for app: NSRunningApplication) throws -> Snapshot {
        guard let snapshot = snapshots[app.processIdentifier] else {
            throw AgentError("no state for \(Targets.name(app)) yet; run `cu state \(Targets.name(app))` first")
        }
        return snapshot
    }

    /// A frame without area is an element its container scrolled out of view, which accessibility still reaches.
    func liveFrame(_ element: AXUIElement, index: Int) throws -> CGRect {
        guard let frame = AX.frame(element) else {
            throw AgentError("element \(index) is gone or has no frame any more; run `cu state` again")
        }
        return frame
    }

    /// A mouse event needs a point on the element, which one scrolled out of view does not have.
    func pointableFrame(_ element: AXUIElement, index: Int) throws -> CGRect {
        let frame = try liveFrame(element, index: index)
        guard !Clipping.isOffscreen(frame, within: .infinite) else {
            throw AgentError("element \(index) is scrolled out of view; bring it in by scrolling element \(index) first")
        }
        return frame
    }

    /// The center of the part of an element its window shows; a half scrolled-away row is clicked where it can be seen.
    func visibleCenter(of element: AXUIElement, frame: CGRect) -> CGPoint {
        var visible = frame
        if let window = AX.container(of: element).window, let windowFrame = AX.frame(window) {
            let clipped = frame.intersection(windowFrame)
            if !clipped.isNull && clipped.width >= 1 && clipped.height >= 1 {
                visible = clipped
            }
        }
        return visible.center
    }

    func screenPoint(_ snapshot: Snapshot, _ request: Request) throws -> CGPoint {
        guard let pixelX = request.x, let pixelY = request.y else {
            throw AgentError("pass element N, or both x and y")
        }
        return try screenPoint(snapshot, pixelX: pixelX, pixelY: pixelY)
    }

    func screenPoint(_ snapshot: Snapshot, pixelX: Double, pixelY: Double) throws -> CGPoint {
        guard let capture = snapshot.capture else {
            throw AgentError(snapshot.captureProblem ?? "the last state has no screenshot to map x/y from")
        }
        guard pixelX >= 0, pixelY >= 0, pixelX < Double(capture.pixelWidth), pixelY < Double(capture.pixelHeight) else {
            throw AgentError("(\(pixelX), \(pixelY)) is outside the screenshot (\(capture.pixelWidth)x\(capture.pixelHeight) px)")
        }
        return capture.screenPoint(pixelX: pixelX, pixelY: pixelY)
    }

    /// What a single click at a screen point presses behind the person's work: the smallest element of the last state
    /// around the point that takes the action. The state, not a hit test, since an app behind others answers one with
    /// its menu bar, and a window of another app over the point does not count.
    func pressTarget(at point: CGPoint, in snapshot: Snapshot, action: String) -> (element: AXUIElement, index: Int)? {
        let around = snapshot.handles.frames
            .filter { $0.value.contains(point) && $0.value.width >= 1 && $0.value.height >= 1 }
            .sorted { $0.value.width * $0.value.height < $1.value.width * $1.value.height }
        for (index, _) in around {
            guard let element = snapshot.handles.byIndex[index], AX.actions(element).contains(action) else {
                continue
            }
            return (element, index)
        }
        return nil
    }

    /// What the menu's step line names: the element's label, or the app.
    func targetName(_ element: AXUIElement?, _ app: NSRunningApplication) -> String {
        AX.summary(element)["label"] as? String ?? Targets.name(app)
    }

    func focusedElement(_ app: NSRunningApplication) -> AXUIElement? {
        AX.element(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute)
    }

    private func inputTarget(_ app: NSRunningApplication, _ request: Request) -> InputTarget {
        InputTarget(pid: app.processIdentifier, front: request.front == true, frontmost: Targets.frontmostPid) {
            try self.checkSession(request)
            guard !app.isTerminated else {
                throw AgentError("the app quit during input")
            }
        }
    }

    /// Brings the app forward and checks that the point shows what a synthesized event is meant for.
    private func prepareMouse(_ app: NSRunningApplication, at point: CGPoint, window: AXUIElement?, expecting element: AXUIElement?, index: Int?) async throws -> AXUIElement? {
        try await Targets.activate(app, window: window)
        try checkStopped()
        return try Targets.verifyHit(point, pid: app.processIdentifier, expecting: element, index: index)
    }

    func click(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let buttonName = request.button ?? "left"
        guard buttonName == "left" || buttonName == "right" else {
            throw AgentError("button is left or right, not \"\(buttonName)\"")
        }
        let right = buttonName == "right"
        let count = right ? 1 : min(max(request.count ?? 1, 1), 3)
        let button: CGMouseButton = right ? .right : .left
        let snapshot = try snapshot(for: app)
        let behind = request.front != true

        if let index = request.element {
            let element = try snapshot.element(index)
            let frame = try liveFrame(element, index: index)
            let point = visibleCenter(of: element, frame: frame)
            let axAction = right ? kAXShowMenuAction : (count == 1 ? kAXPressAction : nil)
            let pressable = axAction.map { AX.actions(element).contains($0) } ?? false
            // A click on a field is how an agent puts the focus there; behind the person's work focusing it does the same.
            if behind && !pressable && !right && count == 1 && AX.isSettable(element, kAXFocusedAttribute) {
                return try await act(app, request, at: point, as: ActionLook(state: .click, target: targetName(element, app))) {
                    let target = AX.summary(element)
                    self.overlay.press(target: nil)
                    let result = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                    guard result == .success else {
                        return try await self.clickWindow(app, request, at: point, element: element, count: 1, right: false,
                                                          reason: "\(Targets.name(app)) did not let element \(index) take the focus (AXError \(result.rawValue))")
                    }
                    await Self.settleFocus(on: element, role: AX.role(element))
                    let landing = self.focusLanding(on: element, in: app)
                    guard landing.reached else {
                        return try await self.clickWindow(app, request, at: point, element: element, count: 1, right: false,
                                                          reason: "\(Targets.name(app)) answered the focus on element \(index) with success, but \(landing.focused.map(Self.name(of:)) ?? "no element") has it")
                    }
                    return ["method": "AXFocused", "element": index, "target": target]
                }
            }
            if behind && !pressable {
                _ = try pointableFrame(element, index: index)
                let reason = axAction.map { "Element \(index) has no \($0) action" } ?? "A double click is more than an element takes"
                return try await act(app, request, at: point, as: ActionLook(state: .click, target: targetName(element, app))) {
                    try await self.clickWindow(app, request, at: point, element: element, count: count, right: right, reason: reason)
                }
            }
            return try await act(app, request, at: point, as: ActionLook(state: .click, target: targetName(element, app))) {
                if let axAction, pressable {
                    let (answer, result) = await self.press(element, index: index, action: axAction, behind: behind)
                    if let answer {
                        return answer
                    }
                    if behind {
                        return try await self.clickWindow(app, request, at: point, element: element, count: 1, right: right,
                                                          reason: "\(Targets.name(app)) refused \(axAction) on element \(index) (AXError \(result.rawValue))")
                    }
                }
                _ = try self.pointableFrame(element, index: index)
                let hit = try await self.prepareMouse(app, at: point, window: snapshot.window, expecting: element, index: index)
                let target = AX.summary(hit)
                self.overlay.press(target: nil)
                try await SyntheticInput.click(at: point, count: count, button: button, target: self.inputTarget(app, request))
                return ["method": "mouse", "button": buttonName, "element": index, "count": count, "target": target]
            }
        }
        let point = try screenPoint(snapshot, request)
        if behind {
            let axAction = right ? kAXShowMenuAction : kAXPressAction
            guard snapshot.frame.contains(point) else {
                throw AgentError("the pixel is outside the window of the last state; run `cu state` again")
            }
            guard count == 1, let (element, index) = pressTarget(at: point, in: snapshot, action: axAction) else {
                let reason = count == 1 ? "No element of the last state at that pixel takes \(axAction)" : "A double click is more than an element takes"
                return try await act(app, request, at: point, as: ActionLook(state: .click, target: Targets.name(app))) {
                    try await self.clickWindow(app, request, at: point, element: nil, count: count, right: right, reason: reason)
                }
            }
            return try await act(app, request, at: point, as: ActionLook(state: .click, target: targetName(element, app))) {
                let (pressed, result) = await self.press(element, index: index, action: axAction, behind: true)
                guard var answer = pressed else {
                    return try await self.clickWindow(app, request, at: point, element: nil, count: 1, right: right,
                                                      reason: "\(Targets.name(app)) refused \(axAction) at that pixel (AXError \(result.rawValue))")
                }
                answer["button"] = buttonName
                return answer
            }
        }
        return try await act(app, request, at: point, as: ActionLook(state: .click, target: Targets.name(app))) {
            let hit = try await self.prepareMouse(app, at: point, window: snapshot.window, expecting: nil, index: nil)
            let target = AX.summary(hit)
            self.overlay.press(target: target["label"] as? String)
            try await SyntheticInput.click(at: point, count: count, button: button, target: self.inputTarget(app, request))
            return ["method": "mouse", "button": buttonName, "count": count, "target": target]
        }
    }

    /// The window a click behind the person's work can be sent to. Nil when macOS or the place leaves only the front.
    private func windowUnder(_ point: CGPoint, element: AXUIElement?, in snapshot: Snapshot) -> StackedWindow? {
        guard PrivateAPI.reachesWindows, let root = snapshot.windowNumber else {
            return nil
        }
        let pid = snapshot.app.processIdentifier
        let window: StackedWindow?
        if let element {
            window = WindowCapture.window(id: PrivateAPI.windowNumber(of: element) ?? root, pid: pid)
        } else if let shown = WindowCapture.window(id: root, pid: pid), !shown.onScreen {
            window = shown
        } else {
            window = WindowStack.clickTarget(at: point, root: root, in: WindowCapture.onScreenStack())
        }
        return window.flatMap { $0.frame.contains(point) ? $0 : nil }
    }

    /// Clicks in the app's window without the real pointer, for what accessibility cannot press. Refuses with `reason`
    /// before anything is sent when the window cannot take it.
    private func clickWindow(_ app: NSRunningApplication, _ request: Request, at point: CGPoint, element: AXUIElement?, count: Int, right: Bool, reason: String) async throws -> [String: Any] {
        guard let window = windowUnder(point, element: element, in: try snapshot(for: app)) else {
            throw AgentError.needsFront("\(reason), so it needs the real pointer, and so the app in front")
        }
        let target = AX.summary(element)
        overlay.press(target: nil)
        try await WindowInput.click(at: point, in: window, count: count, right: right, target: inputTarget(app, request))
        var note = "the click was sent to the window, and the app does not confirm one: read the state to see what it did, and do not send it again before that"
        if right {
            note += "; a menu it opened is on screen where the app put it, which may be over the person's work, until you press one of its items or send escape"
        }
        var answer: [String: Any] = ["method": "mouse to the window", "button": right ? "right" : "left", "count": count, "note": note]
        if element != nil {
            answer["target"] = target
        }
        if let index = request.element {
            answer["element"] = index
        }
        return answer
    }

    /// Presses an element through accessibility. No answer when the app refused, and `result` then says how.
    private func press(_ element: AXUIElement, index: Int, action: String, behind: Bool) async -> (answer: [String: Any]?, result: AXError) {
        // Read before acting: a button that closes its sheet takes its window and label with it.
        var answer: [String: Any] = ["method": action, "element": index, "target": AX.summary(element)]
        let role = AX.role(element)
        let toggleBefore = Self.number(of: element, role: role)
        overlay.press(target: nil)
        let result = await AX.perform(element, action)
        guard result == .success || result == .cannotComplete else {
            guard toggleBefore != nil else {
                return (nil, result)
            }
            try? await Task.sleep(for: .milliseconds(150))
            guard ToggleCheck.pressed(role: role, before: toggleBefore, now: Self.number(of: element, role: role)) else {
                return (nil, result)
            }
            answer["note"] = "the app answered the press with an error, but its value shows it took"
            return (answer, result)
        }
        await Self.settleFocus(on: element, role: role)
        // A press that opens a modal returns only once the modal closes, so the call times out after it worked.
        if result == .cannotComplete {
            answer["note"] = "the app did not answer in time; the action probably opened something modal"
        } else if action == kAXShowMenuAction && behind {
            answer["note"] = "the menu is on screen where the app put it, which may be over the person's work, until you press one of its items or send escape"
        }
        return (answer, result)
    }

    func scroll(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        guard let direction = ScrollDirection(rawValue: request.direction ?? "") else {
            throw AgentError("direction is up, down, left or right")
        }
        let pages = request.pages ?? 1
        guard pages > 0, pages <= 50 else {
            throw AgentError("pages must be above 0 and at most 50")
        }
        let vertical = direction.isVertical
        let snapshot = try snapshot(for: app)
        if request.front != true && request.element == nil {
            throw AgentError.needsFront("A scroll by pixel needs the real pointer, and so the app in front; scroll an element instead")
        }

        let point: CGPoint
        var expected: AXUIElement?
        var pageLength: CGFloat?
        if let index = request.element {
            let element = try snapshot.element(index)
            let frame = try liveFrame(element, index: index)
            point = visibleCenter(of: element, frame: frame)
            expected = element
            pageLength = vertical ? frame.height : frame.width
        } else {
            point = try screenPoint(snapshot, request)
        }
        let index = request.element
        let look = ActionLook(state: .scroll, target: targetName(expected, app), direction: direction)
        if request.front != true, let expected, let index {
            return try await act(app, request, at: point, as: look) {
                var answer = try await Self.scrollBehind(expected, direction: direction, pages: pages, input: self.inputTarget(app, request))
                answer["element"] = index
                answer["target"] = AX.summary(expected)
                return answer
            }
        }
        if let expected, let index {
            _ = try pointableFrame(expected, index: index)
        }
        return try await act(app, request, at: point, as: look) {
            let hit = try await self.prepareMouse(app, at: point, window: snapshot.window, expecting: expected, index: index)
            let target = AX.summary(hit)
            let length = pageLength ?? Self.scrollAreaLength(around: hit, vertical: vertical) ?? AX.frame(snapshot.window).map { vertical ? $0.height : $0.width } ?? 400
            // Most of a page, so a line of context stays in view as it does with Page Down.
            let distance = Double(length) * 0.9 * pages
            let delta = distance * direction.sign
            try await SyntheticInput.scroll(at: point, deltaX: vertical ? 0 : delta, deltaY: vertical ? delta : 0, target: self.inputTarget(app, request))
            var answer: [String: Any] = ["method": "wheel", "direction": direction.rawValue, "pages": pages, "points": distance.rounded(), "target": target]
            if let index {
                answer["element"] = index
            }
            return answer
        }
    }

    /// Presses at the start, moves through a few points to the end and lets go there. Only the start is hit-tested:
    /// the end is wherever the agent drops it, often another element or window.
    func drag(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let snapshot = try snapshot(for: app)
        guard (request.element == nil) != (request.x == nil || request.y == nil) else {
            throw AgentError("drag starts at from N, or at both from_x and from_y, and not both")
        }
        guard (request.toElement == nil) != (request.toX == nil || request.toY == nil) else {
            throw AgentError("drag ends at to N, or at both to_x and to_y, and not both")
        }
        var start: CGPoint
        var grabbed: AXUIElement?
        if let index = request.element {
            let element = try snapshot.element(index)
            start = visibleCenter(of: element, frame: try pointableFrame(element, index: index))
            grabbed = element
        } else {
            start = try screenPoint(snapshot, request)
        }
        let end: CGPoint
        if let index = request.toElement {
            let element = try snapshot.element(index)
            end = visibleCenter(of: element, frame: try pointableFrame(element, index: index))
        } else if let toX = request.toX, let toY = request.toY {
            end = try screenPoint(snapshot, pixelX: toX, pixelY: toY)
        } else {
            throw AgentError("drag needs where it ends")
        }
        let name = targetName(grabbed, app)
        let index = request.element
        if request.front != true {
            return try await dragBehind(app, request, from: start, to: end, grabbed: grabbed, in: snapshot, as: ActionLook(state: .drag, target: name))
        }
        return try await act(app, request, at: start, as: ActionLook(state: .drag, target: name)) {
            let hit = try await self.prepareMouse(app, at: start, window: snapshot.window, expecting: grabbed, index: index)
            let target = AX.summary(hit)
            // The real pointer takes as long as the cursor's arc, so both arrive together.
            let duration = PhantomTravel.duration(distance: hypot(end.x - start.x, end.y - start.y))
            Task {
                try? await self.overlay.glide(to: end, showing: .drag)
            }
            try await SyntheticInput.drag(from: start, to: end, duration: duration, target: self.inputTarget(app, request))
            var answer: [String: Any] = ["method": "mouse", "to": ["x": Double(end.x.rounded()), "y": Double(end.y.rounded())], "target": target]
            if let index {
                answer["element"] = index
            }
            if let toElement = request.toElement {
                answer["toElement"] = toElement
            }
            return answer
        }
    }

    /// Drags within one window without the real pointer. A web page sees such a drag without its button held, and what
    /// leaves the window is dropped by where the real pointer is.
    private func dragBehind(_ app: NSRunningApplication, _ request: Request, from start: CGPoint, to end: CGPoint, grabbed: AXUIElement?, in snapshot: Snapshot, as look: ActionLook) async throws -> [String: Any] {
        guard !Self.looksChromiumBased(app.bundleURL), !snapshot.handles.isWeb(at: start) else {
            throw AgentError.needsFront("A drag in a web page needs the real pointer, and so the app in front")
        }
        return try await act(app, request, at: start, as: look) {
            guard let window = self.windowUnder(start, element: grabbed, in: snapshot), window.frame.contains(end) else {
                throw AgentError.needsFront("A drag that leaves its window, or that the window cannot take, needs the real pointer, and so the app in front")
            }
            let duration = PhantomTravel.duration(distance: hypot(end.x - start.x, end.y - start.y))
            Task {
                try? await self.overlay.glide(to: end, showing: .drag)
            }
            var answer: [String: Any] = ["method": "mouse to the window", "to": ["x": Double(end.x.rounded()), "y": Double(end.y.rounded())]]
            if let grabbed {
                answer["target"] = AX.summary(grabbed)
            }
            try await WindowInput.drag(from: start, to: end, in: window, duration: duration, target: self.inputTarget(app, request))
            answer["note"] = "the drag was sent to the window, and the app does not confirm one: read the state to see what it did, and use front if nothing moved"
            if let index = request.element {
                answer["element"] = index
            }
            if let toElement = request.toElement {
                answer["toElement"] = toElement
            }
            return answer
        }
    }

    private static func scrollAreaLength(around element: AXUIElement?, vertical: Bool) -> CGFloat? {
        guard let element else {
            return nil
        }
        let area = ([element] + AX.ancestors(of: element)).first { AX.role($0) == kAXScrollAreaRole }
        return area.flatMap(AX.frame).map { vertical ? $0.height : $0.width }
    }

    /// The virtual pointer shows where the keys go, the focused element; it is not reported as a point since nothing is clicked there.
    private func focusPoint(_ app: NSRunningApplication) -> CGPoint? {
        focusedElement(app).flatMap(AX.frame)?.center
    }

    /// Puts the focus on the element `type` or `key` names, before anything is typed, so a refusal sends no key.
    private func focus(_ app: NSRunningApplication, _ request: Request) async throws {
        guard let index = request.element else {
            return
        }
        let snapshot = try snapshot(for: app)
        let element = try snapshot.element(index)
        // A web page behind the person's work may answer the focus with success and keep the keys where they were, and
        // keys that land in another element cannot be taken back. set-value fills such a field without keys (Electron, 2026-11-09).
        if request.front != true, snapshot.handles.webIndices.contains(index) {
            throw AgentError("element \(index) is in a web page, where focusing it behind the person's work may leave the keys elsewhere; set-value fills a field there, or type without element into the field that has the focus")
        }
        let result = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        guard result == .success else {
            throw AgentError("element \(index) does not take the focus (AXError \(result.rawValue)); click it first, then type without element")
        }
        await Self.settleFocus(on: element, role: AX.role(element))
        try await Task.sleep(for: .milliseconds(80))
        let landing = focusLanding(on: element, in: app)
        guard landing.reached else {
            guard let focused = landing.focused else {
                throw AgentError("element \(index) (\(Self.name(of: element))) was asked for the focus, but the app names no focused element, so no key was sent; click it first, then go on without element")
            }
            throw AgentError("element \(index) (\(Self.name(of: element))) did not take the focus, which stayed on \(Self.name(of: focused)), so no key was sent; click it first, or set-value fills it")
        }
    }

    /// An app may answer a focus request with success and keep the focus elsewhere, so what holds it is read back.
    private func focusLanding(on element: AXUIElement, in app: NSRunningApplication) -> (reached: Bool, focused: AXUIElement?) {
        let focused = focusedElement(app)
        let reached = FocusLanding.reached(element, focused: focused, focusedAncestors: focused.map { AX.ancestors(of: $0) } ?? [])
        return (reached, focused)
    }

    private static func name(of element: AXUIElement) -> String {
        AX.roleAndLabel(AX.summary(element))
    }

    func type(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        guard let text = request.text, !text.isEmpty else {
            throw AgentError("type needs text")
        }
        try TypingLimit.check(text: text)
        try await focus(app, request)
        let window = snapshots[app.processIdentifier]?.window
        let look = ActionLook(state: .type, target: targetName(focusedElement(app), app))
        if request.front != true {
            let keys = try keyTarget(app)
            return try await act(app, request, at: focusPoint(app), as: look, reportPoint: false) {
                try self.checkKeyTarget(keys, in: app)
                let target = AX.summary(keys.focused ?? keys.window)
                if let field = keys.focused, await Self.insert(text, into: field) {
                    return ["typed": text.count, "method": "AXSelectedText", "target": target]
                }
                var answer: [String: Any] = ["typed": text.count, "method": "keys to the app", "target": target]
                answer["note"] = try await self.typeBehind(text, app: app, keys, request: request)
                return answer
            }
        }
        return try await act(app, request, at: focusPoint(app), as: look, reportPoint: false) {
            try await Targets.activate(app, window: window)
            try self.checkStopped()
            let target = AX.summary(self.focusedElement(app))
            try await SyntheticInput.type(text, target: self.inputTarget(app, request))
            return ["typed": text.count, "target": target]
        }
    }

    func key(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        try TypingLimit.check(combos: request.combos ?? [])
        let combos = try (request.combos ?? []).map(KeyCombo.parse)
        guard !combos.isEmpty else {
            throw AgentError("key needs at least one combo")
        }
        let window = snapshots[app.processIdentifier]?.window
        let look = ActionLook(state: .type, target: targetName(focusedElement(app), app))
        if request.front != true, let edit = combos.first(where: \.editsFocusedText) {
            throw AgentError.needsFront("\(edit.name) edits the focused text through the key window, which an app behind the person's work does not have, so it does nothing there; set-value replaces a text in the background")
        }
        try await focus(app, request)
        let keys = request.front == true ? nil : try keyTarget(app)
        return try await act(app, request, at: focusPoint(app), as: look, reportPoint: false) {
            var answer: [String: Any] = ["pressed": combos.map(\.name)]
            if let keys {
                try self.checkKeyTarget(keys, in: app)
                answer["target"] = AX.summary(keys.focused ?? keys.window)
                answer["method"] = "keys to the app"
                Self.aimKeys(keys)
            } else {
                try await Targets.activate(app, window: window)
                answer["target"] = AX.summary(self.focusedElement(app))
            }
            let target = self.inputTarget(app, request)
            var pressedItems: [String] = []
            for combo in combos {
                try self.checkStopped()
                if let keys {
                    try self.checkAction(app, request)
                    try self.checkKeyTarget(keys, in: app)
                }
                if keys != nil, let item = Self.menuItem(for: combo, in: app) {
                    let result = await AX.perform(item, kAXPressAction)
                    guard result == .success || result == .cannotComplete else {
                        throw AgentError("\(combo.name) is \"\(Menus.path(of: item).path)\" in the menu, which \(Targets.name(app)) refused (AXError \(result.rawValue)); it may be disabled behind the person's work, so it may need front")
                    }
                    pressedItems.append(Menus.path(of: item).path)
                } else {
                    try await SyntheticInput.press(combo, target: target)
                }
                try await Task.sleep(for: .milliseconds(60))
            }
            if !pressedItems.isEmpty {
                answer["menu"] = pressedItems
                answer["note"] = "a key with cmd behind the person's work reaches no menu shortcut, so its menu item was pressed instead; one for the window or the text in focus, such as save, does nothing there, so if the state shows no change, it needs front"
            }
            return answer
        }
    }

    func setValue(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        guard let index = request.element, let text = request.value else {
            throw AgentError("set-value needs element and a value")
        }
        let element = try snapshot(for: app).element(index)
        let frame = try liveFrame(element, index: index)
        guard AX.isSettable(element, kAXValueAttribute) else {
            let role = AX.role(element) ?? "element"
            throw AgentError("element \(index) (\(role)) does not accept a value; click it and use `cu type` instead")
        }
        let newValue: CFTypeRef
        let numeric = AX.attribute(element, kAXValueAttribute) is NSNumber
        if numeric {
            guard let number = ValueMatch.number(text) else {
                throw AgentError("element \(index) holds a number; \"\(text)\" is not one")
            }
            newValue = NSNumber(value: number)
        } else {
            newValue = text as CFString
        }
        return try await act(app, request, at: visibleCenter(of: element, frame: frame), as: ActionLook(state: .type, target: targetName(element, app))) {
            let target = AX.summary(element)
            let confirmation = try await AXValueWait.confirm(element, pid: app.processIdentifier, wanted: text, numeric: numeric) {
                try self.checkSetValue(app, request, element: element)
                let result = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, newValue)
                guard result == .success else {
                    throw AgentError("the app refused the value (AXError \(result.rawValue))")
                }
            }
            var answer: [String: Any] = ["element": index, "target": target]
            if let readBack = confirmation.value {
                answer["value"] = readBack
            }
            if !confirmation.met {
                answer["note"] = "the app said yes, but element \(index) holds \"\(confirmation.value ?? "")\" a second later: the value may not have taken; read the state, or click the field and type"
            }
            return answer
        }
    }

    /// Activates a running app (showing it when hidden) or launches it, then waits for a window.
    func open(_ request: Request) async throws -> (NSRunningApplication, [String: Any]) {
        try checkSession(request)
        guard let query = request.app?.trimmingCharacters(in: .whitespaces), !query.isEmpty else {
            throw AgentError("`cu open` needs an app name or bundle id")
        }
        let behind = request.front != true
        var launched = false
        let app: NSRunningApplication
        if let running = try Targets.running(query) {
            app = running
            if app.isHidden {
                app.unhide()
            }
            if !behind {
                try await helper.gate.hold(front: true) {
                    try checkSession(request)
                    try await Targets.activate(app, window: nil)
                }
            }
        } else {
            guard let url = Targets.applicationURL(for: query) else {
                throw AgentError("no app \"\(query)\" found in /Applications, /System/Applications or ~/Applications; pass its bundle id")
            }
            try checkSession(request)
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = !behind
            let name = url.deletingPathExtension().lastPathComponent
            overlay.begin(in: name, background: behind)
            defer {
                overlay.finishAction()
            }
            overlay.show(ActionLook(state: .look, target: name))
            overlay.expectActivation(for: 10)
            if behind {
                overlay.keepPersonInFront(for: 10)
            }
            do {
                app = try await helper.gate.hold(front: !behind) {
                    try await NSWorkspace.shared.openApplication(at: url, configuration: configuration)
                }
            } catch {
                throw AgentError("could not launch \(url.path): \(error.localizedDescription)")
            }
            try checkSession(request)
            // Many apps activate themselves once they finished launching, whatever the configuration asked.
            overlay.operating(in: nil, pid: app.processIdentifier)
            launched = true
        }
        let appElement = AXUIElementCreateApplication(app.processIdentifier)
        var window: AXUIElement?
        for _ in 0..<50 {
            window = AX.keyWindow(of: appElement)
            // An app may make its window well before it shows it, and until then the window server has none.
            if let window, WindowCapture.window(of: AX.rootWindow(of: window), pid: app.processIdentifier, frame: AX.frame(window)) != nil {
                break
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        if launched, let window {
            // So a card shows the window right away, and not only after the first state.
            overlay.operating(in: AX.rootWindow(of: window), pid: app.processIdentifier)
        }
        var result: [String: Any] = ["app": Targets.descriptor(app), "launched": launched]
        var notes: [String] = []
        if let window {
            result["window"] = VisibleText.clean(AX.string(window, kAXTitleAttribute)) ?? ""
        } else {
            notes.append("no window appeared within 5 seconds; the app may show one only after a menu command")
        }
        if behind, launched, request.agentScreen == true {
            do {
                await helper.windows.watch(app.processIdentifier)
                if let window {
                    helper.windows.keep(AX.rootWindow(of: window), of: app.processIdentifier)
                }
                try await helper.screen.follow(app.processIdentifier, for: id)
            } catch let error as AgentError {
                notes.append("the window stayed on the person's screen: \(error.message)")
            }
            try checkSession(request)
        }
        if behind && launched && Targets.frontmostPid() == app.processIdentifier {
            notes.append("the app came to the front by itself as it started")
        }
        if !notes.isEmpty {
            result["note"] = notes.joined(separator: "; ")
        }
        return (app, result)
    }

    func menu(_ app: NSRunningApplication, _ request: Request) async throws -> [String: Any] {
        let pid = app.processIdentifier
        let appElement = AXUIElementCreateApplication(pid)
        guard let target = request.path?.trimmingCharacters(in: .whitespaces), !target.isEmpty else {
            let listing = try Menus.list(appElement, previous: menuTables[pid] ?? HandleTable())
            menuTables[pid] = listing.handles
            var result: [String: Any] = ["app": Targets.descriptor(app), "items": listing.handles.count, "menu": listing.lines]
            if listing.truncated {
                result["truncated"] = "stopped at \(Menus.maxItems) items"
            }
            return result
        }

        let item: AXUIElement
        if let index = Int(target) {
            guard let table = menuTables[pid] else {
                throw AgentError("no menu listing for \(Targets.name(app)) yet; run `cu menu \(Targets.name(app))` first, or pass a path like \"File > Save\"")
            }
            guard let found = table.byIndex[index] else {
                throw AgentError("the last menu listing has no item \(index); run `cu menu \(Targets.name(app))` again")
            }
            item = found
        } else {
            item = try Menus.resolve(target, in: appElement)
        }
        let (path, topItem) = Menus.path(of: item)
        if request.front != true, let shortcut = Menus.shortcut(of: item), (try? KeyCombo.parse(shortcut))?.editsFocusedText == true {
            throw AgentError.needsFront("\"\(path)\" (\(shortcut)) edits the focused text through the key window, which an app behind the person's work does not have, so it does nothing there; set-value replaces a text in the background")
        }
        // Apps refresh AXEnabled of menu items only when a menu opens, so a stale "disabled" is not a reason to refuse.
        let reportedDisabled = !(AX.attribute(item, kAXEnabledAttribute) as? Bool ?? true)
        let point = (topItem.flatMap(AX.frame) ?? AX.frame(item))?.center
        return try await act(app, request, at: point, as: ActionLook(state: .click, target: path), reportPoint: false) {
            if request.front == true {
                try await Targets.activate(app, window: nil)
            }
            try self.inputTarget(app, request).check()
            let target = AX.summary(item)
            self.overlay.press(target: nil)
            let result = await AX.perform(item, kAXPressAction)
            guard result == .success || result == .cannotComplete else {
                let reason = reportedDisabled ? "; the item is disabled" : ""
                throw AgentError("the app refused to run \"\(path)\" (AXError \(result.rawValue))\(reason)")
            }
            var answer: [String: Any] = ["menu": path, "method": "AXPress", "target": target]
            if result == .cannotComplete {
                answer["note"] = "the app did not answer in time; the item probably opened something modal"
            } else if request.front != true {
                answer["note"] = "behind the person's work an item for the window or the text in focus, such as save, export or print, does nothing, since the app has no key window: if the state shows no change, it needs front"
            }
            return answer
        }
    }

    /// Where keys go behind the person's work: the focused element of the app's window, once that window can take them.
    struct KeyTarget {
        let window: AXUIElement
        /// Nil for an app that takes keys in the window itself.
        let focused: AXUIElement?
        /// What gets the focus before the keys, nil to leave it where the app keeps it (`KeyAiming`).
        let aim: AXUIElement?
    }

    private func keyTarget(_ app: NSRunningApplication) throws -> KeyTarget {
        let name = Targets.name(app)
        guard let window = AX.keyWindow(of: AXUIElementCreateApplication(app.processIdentifier)) else {
            if Targets.hasWindowElsewhere(app.processIdentifier) {
                throw AgentError.needsFront("The window of \(name) is on another Space or minimized, so keys need the app in front")
            }
            throw AgentError("\(name) has no window open to type in")
        }
        if AX.attribute(window, kAXMinimizedAttribute) as? Bool == true {
            throw AgentError.needsFront("The window of \(name) is minimized, so keys need the app in front")
        }
        let focused = focusedControl(app)
        return KeyTarget(window: window, focused: focused, aim: focused.flatMap(Self.aim(at:)))
    }

    private func focusedControl(_ app: NSRunningApplication) -> AXUIElement? {
        focusedElement(app).flatMap { element -> AXUIElement? in
            AX.role(element) == kAXApplicationRole || AX.role(element) == kAXWindowRole ? nil : element
        }
    }

    /// The window can stay key while another control takes the input during a glide or between keys.
    /// Read only the approved app. Avoid walking a browser's ancestors on every character.
    private func checkKeyTarget(_ keys: KeyTarget, in app: NSRunningApplication) throws {
        try checkStopped()
        let window = AX.keyWindow(of: AXUIElementCreateApplication(app.processIdentifier))
        let focused = focusedControl(app)
        let owner = focused == keys.focused ? keys.aim : focused.flatMap(Self.aim(at:))
        guard !app.isTerminated, !app.isHidden,
              FocusLanding.unchanged(window: keys.window, focused: keys.focused, owner: keys.aim,
                                     currentWindow: window, currentFocus: focused, currentOwner: owner) else {
            throw AgentError("the input target changed. No further keys were sent. Check what reached the field before continuing")
        }
    }

    private static func aim(at focused: AXUIElement) -> AXUIElement? {
        let read = { (element: AXUIElement) in
            AimElement(node: element, role: AX.role(element), activeDescendant: AX.element(element, "AXActiveDescendant"))
        }
        switch KeyAiming.aim(focused: read(focused), ancestors: AX.ancestors(of: focused).map(read)) {
        case .focus(let element):
            return element
        case .leave:
            return nil
        }
    }

    /// Focuses the aimed element in its own window and makes that window the app's main one, which raises it among the
    /// windows behind the person's work but never activates the app.
    private static func aimKeys(_ keys: KeyTarget) {
        if let aim = keys.aim {
            AXUIElementSetAttributeValue(aim, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }
        if AX.attribute(keys.window, kAXMainAttribute) as? Bool != true {
            AXUIElementSetAttributeValue(keys.window, kAXMainAttribute as CFString, kCFBooleanTrue)
        }
    }

    /// The value of a checkbox or radio button as a number, to tell afterwards whether a press took.
    private static func number(of element: AXUIElement, role: String?) -> Double? {
        guard let role, ToggleCheck.roles.contains(role) else {
            return nil
        }
        return (AX.attribute(element, kAXValueAttribute) as? NSNumber)?.doubleValue
    }

    /// A text field in a web page takes the focus a moment after the press, so typing right after it would go nowhere.
    private static func settleFocus(on element: AXUIElement, role: String?) async {
        guard role == kAXTextFieldRole || role == kAXTextAreaRole,
              AX.ancestors(of: element, limit: 40).contains(where: { AX.role($0) == "AXWebArea" }) else {
            return
        }
        for _ in 0..<16 where AX.attribute(element, kAXFocusedAttribute) as? Bool != true {
            try? await Task.sleep(for: .milliseconds(50))
        }
    }

    /// The menu item a combo with cmd stands for, which keys posted to an app behind the person's work never reach.
    private static func menuItem(for combo: KeyCombo, in app: NSRunningApplication) -> AXUIElement? {
        guard let shortcut = MenuShortcut.canonical(combo.name) else {
            return nil
        }
        return Menus.item(withShortcut: shortcut, in: AXUIElementCreateApplication(app.processIdentifier))
    }

    /// Writes the text at the insertion point of a native field in one go, so no key event exists that could reach
    /// another app. False when the field does not take it, or took it without the text showing in its value;
    /// then the keys go as before, and nothing was typed twice.
    private static func insert(_ text: String, into field: AXUIElement) async -> Bool {
        let insideWebArea = ([field] + AX.ancestors(of: field, limit: 40)).contains { AX.role($0) == "AXWebArea" }
        guard TextInsertion.fits(text, role: AX.role(field), insideWebArea: insideWebArea, settable: AX.isSettable(field, kAXSelectedTextAttribute)) else {
            return false
        }
        // A value that cannot be read cannot show whether the write landed, and keys after a write that did would type twice.
        guard let before = AX.attribute(field, kAXValueAttribute) as? String else {
            return false
        }
        let selected = AX.attribute(field, kAXSelectedTextAttribute) as? String
        guard AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, text as CFString) == .success else {
            return false
        }
        for _ in 0..<5 {
            try? await Task.sleep(for: .milliseconds(60))
            if TextInsertion.landed(before: before, after: AX.attribute(field, kAXValueAttribute) as? String, replacing: selected, with: text) {
                return true
            }
        }
        return false
    }

    /// One character at a time to the app's process, with its window made main first, since some apps take keys behind
    /// the person's work only there. Returns the note for an answer when the focused value did not change.
    private func typeBehind(_ text: String, app: NSRunningApplication, _ keys: KeyTarget, request: Request) async throws -> String? {
        let target = inputTarget(app, request)
        let valueNow = { keys.aim.flatMap { AX.describe(AX.attribute($0, kAXValueAttribute)) } }
        let before = valueNow()
        try checkAction(app, request)
        try checkKeyTarget(keys, in: app)
        let generation = overlay.spaceGeneration
        Self.aimKeys(keys)
        return try await KeysBehind.type(text, before: before, send: { character in
            try self.checkKeyTarget(keys, in: app)
            guard self.overlay.spaceGeneration == generation else {
                throw AgentError("the Space changed while typing. Check what reached the field")
            }
            try await SyntheticInput.type(character, target: target)
            try await Task.sleep(for: SyntheticInput.characterGap)
        }, after: {
            try? await Task.sleep(for: .milliseconds(150))
            return valueNow()
        })
    }

    /// Scrolls through accessibility, since wheel events posted to an app behind the person's work never scroll:
    /// the page actions of the element or what it sits in, the value of a scroll area's scroll bar, or else what
    /// Chromium offers for any element it scrolls, bringing an element into view.
    private static func scrollBehind(_ element: AXUIElement, direction: ScrollDirection, pages: Double, input: InputTarget) async throws -> [String: Any] {
        let chain = [element] + AX.ancestors(of: element)
        let name = direction.rawValue
        let pageAction = "AXScroll\(name.prefix(1).uppercased() + name.dropFirst())ByPage"
        let times = max(1, Int(pages.rounded()))
        // Some apps list the page actions and refuse them; the scroll bar is tried next.
        if let scrollable = chain.first(where: { AX.actions($0).contains(pageAction) }),
           AXUIElementPerformAction(scrollable, pageAction as CFString) == .success {
            var scrolled = 1
            while scrolled < times {
                await Task.yield()
                try input.check()
                // An app that did not answer in time may still have scrolled.
                let result = AXUIElementPerformAction(scrollable, pageAction as CFString)
                guard result == .success || result == .cannotComplete else {
                    break
                }
                scrolled += 1
            }
            return ["method": pageAction, "direction": name, "pages": scrolled]
        }
        let vertical = direction.isVertical
        let barAttribute = vertical ? kAXVerticalScrollBarAttribute : kAXHorizontalScrollBarAttribute
        for area in chain where AX.role(area) == kAXScrollAreaRole {
            guard let bar = AX.element(area, barAttribute), AX.isSettable(bar, kAXValueAttribute),
                  let now = (AX.attribute(bar, kAXValueAttribute) as? NSNumber)?.doubleValue,
                  let visible = AX.frame(area),
                  let content = (AX.attribute(area, kAXContentsAttribute) as? [AXUIElement])?.compactMap(AX.frame).first else {
                continue
            }
            let seen = vertical ? visible.height : visible.width
            let whole = vertical ? content.height : content.width
            guard whole > seen else {
                return ["method": "AXValue of the scroll bar", "direction": name, "moved": false, "note": "the area shows all it holds; there is nothing to scroll"]
            }
            let target = min(1, max(0, now + direction.sign * Double(seen) * 0.9 * pages / Double(whole - seen)))
            try input.check()
            let result = AXUIElementSetAttributeValue(bar, kAXValueAttribute as CFString, NSNumber(value: target))
            guard result == .success else {
                throw AgentError.needsFront("The app refused to move its scroll bar (AXError \(result.rawValue)), so scrolling needs the wheel, and so the app in front")
            }
            return ["method": "AXValue of the scroll bar", "direction": name, "pages": pages, "moved": target != now]
        }
        if chain.contains(where: { AX.actions($0).contains(scrollToVisible) }) {
            return try await revealBehind(element, chain: chain, direction: direction, steps: times, input: input)
        }
        throw AgentError.needsFront("Nothing around this element scrolls through accessibility, so scrolling it needs the wheel, and so the app in front")
    }

    private static let scrollToVisible = "AXScrollToVisible"

    /// Chromium gives a scrolling element neither page actions nor a scroll bar, only a way to bring any element into
    /// view. A step brings in the next element hidden past the edge, from inside the element or else from what it sits
    /// in, and Chromium centers it, so a step is about half a page; an element that is itself out of view comes in first.
    private static func revealBehind(_ element: AXUIElement, chain: [AXUIElement], direction: ScrollDirection, steps: Int, input: InputTarget) async throws -> [String: Any] {
        let web = chain.filter { AX.actions($0).contains(scrollToVisible) }
        var revealed = 0
        var note = "nothing is hidden past that edge; there is nothing to scroll"
        for step in 0..<steps {
            guard let target = revealTarget(element, within: web, direction: direction, first: step == 0) else {
                break
            }
            let before = AX.frame(target)
            try input.check()
            let result = AXUIElementPerformAction(target, scrollToVisible as CFString)
            guard result == .success || result == .cannotComplete else {
                if revealed == 0 {
                    throw AgentError.needsFront("The app refused \(scrollToVisible) (AXError \(result.rawValue)), so scrolling needs the wheel, and so the app in front")
                }
                break
            }
            // The page scrolls a moment later, and the next step reads where things went.
            let clock = ContinuousClock()
            let deadline = clock.now + .milliseconds(500)
            while clock.now < deadline, AX.frame(target) == before {
                try await Task.sleep(for: .milliseconds(25))
            }
            guard AX.frame(target) != before else {
                note = "the app was asked to bring in what is hidden past that edge, but nothing moved within half a second"
                break
            }
            revealed += 1
        }
        var answer: [String: Any] = ["method": scrollToVisible, "direction": direction.rawValue, "pages": revealed, "moved": revealed > 0]
        if revealed == 0 {
            answer["note"] = note
        }
        return answer
    }

    /// Reads the outermost scrolling element once; what each nearer one holds is a stretch of that read.
    private static func revealTarget(_ element: AXUIElement, within web: [AXUIElement], direction: ScrollDirection, first: Bool) -> AXUIElement? {
        if first, let frame = AX.frame(element), Clipping.isOffscreen(frame, within: .infinite) {
            return element
        }
        guard let outermost = web.last else {
            return nil
        }
        let laid = AX.layout(of: outermost, limit: 5000)
        let containers = web.compactMap { container in laid.firstIndex { CFEqual($0.element, container) } }
        return Clipping.revealTarget(in: laid.map(\.laid), containers: containers, direction: direction).map { laid[$0].element }
    }
}
