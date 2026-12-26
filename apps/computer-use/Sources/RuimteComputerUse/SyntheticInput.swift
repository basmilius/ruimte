import ComputerUseCore
import CoreGraphics
import Foundation

@MainActor
enum SyntheticInput {
    /// Stamped on every event this agent posts, so its own clicks are not taken for the person taking over.
    static let marker: Int64 = 0x5275_696D_7465
    /// How long after its own input a mouse event may still be the system's echo of it, such as the warp back.
    private static let echo: TimeInterval = 0.35
    private static var lastPost: TimeInterval = 0

    static var postedRecently: Bool {
        ProcessInfo.processInfo.systemUptime - lastPost < echo
    }

    /// The app drops characters posted to its process faster than this, since it reads them as it gets to them.
    static let characterGap: Duration = .milliseconds(40)

    /// Posts to the system's event stream, or with `pid` to that process alone: then it never passes the focus, so
    /// keys reach an app behind the person's work. Wheel events posted to a process do not scroll, measured on macOS 27.
    private static func post(_ event: CGEvent?, to pid: pid_t? = nil) {
        guard let event else {
            return
        }
        event.setIntegerValueField(.eventSourceUserData, value: marker)
        guard let pid else {
            lastPost = ProcessInfo.processInfo.systemUptime
            event.post(tap: .cghidEventTap)
            return
        }
        event.postToPid(pid)
    }

    private static var source: CGEventSource? {
        CGEventSource(stateID: .hidSystemState)
    }

    static func currentPointer() -> CGPoint {
        CGEvent(source: nil)?.location ?? .zero
    }

    private static func mouseEvent(_ type: CGEventType, at point: CGPoint, button: CGMouseButton = .left, clickState: Int64? = nil, source: CGEventSource?) -> CGEvent? {
        let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button)
        event?.flags = []
        if let clickState {
            event?.setIntegerValueField(.mouseEventClickState, value: clickState)
        }
        return event
    }

    /// Moves the real pointer, clicks, and puts the pointer back where the person left it.
    static func click(at point: CGPoint, count: Int, button: CGMouseButton, target: InputTarget) async throws {
        try target.check()
        let source = self.source
        let previous = currentPointer()
        let (downType, upType): (CGEventType, CGEventType) = button == .right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp)
        post(mouseEvent(.mouseMoved, at: point, button: button, source: source))
        try await Task.sleep(for: .milliseconds(40))
        for click in 1...count {
            guard let down = mouseEvent(downType, at: point, button: button, clickState: Int64(click), source: source),
                  let up = mouseEvent(upType, at: point, button: button, clickState: Int64(click), source: source) else {
                throw AgentError("could not create the mouse events")
            }
            try await target.holding(down: { post(down) }, up: { post(up) }) {
                try await Task.sleep(for: .milliseconds(30))
            }
            if click < count {
                try await Task.sleep(for: .milliseconds(60))
            }
        }
        try await restorePointer(previous, target: target)
    }

    private static let dragSteps = 12

    /// Presses at `start`, drags through a few points over `duration` seconds and lets go at `end`. The button
    /// always comes up again, also when the person interrupts halfway, or it would stay down for them.
    static func drag(from start: CGPoint, to end: CGPoint, duration: Double, target: InputTarget) async throws {
        try target.check()
        let source = self.source
        let previous = currentPointer()
        let event = { (type: CGEventType, point: CGPoint) in
            mouseEvent(type, at: point, clickState: 1, source: source)
        }
        post(event(.mouseMoved, start))
        try await Task.sleep(for: .milliseconds(40))
        guard let down = event(.leftMouseDown, start), let up = event(.leftMouseUp, start) else {
            throw AgentError("could not create the mouse events")
        }
        try await target.holding(down: { post(down) }, up: { post(up) }) {
            // Many apps start a drag only once the press has lasted a moment.
            try await Task.sleep(for: .milliseconds(120))
            for point in DragPath.points(from: start, to: end, steps: dragSteps) {
                try target.check()
                post(event(.leftMouseDragged, point))
                up.location = point
                try await Task.sleep(for: .seconds(duration / Double(dragSteps)))
            }
        }
        try await restorePointer(previous, target: target)
    }

    /// Scroll wheel events go to the window under the pointer, so the pointer visits the point for the duration.
    /// A positive `deltaY` reveals content further down, a positive `deltaX` content further right.
    static func scroll(at point: CGPoint, deltaX: Double, deltaY: Double, target: InputTarget) async throws {
        try target.check()
        let source = self.source
        let previous = currentPointer()
        post(mouseEvent(.mouseMoved, at: point, source: source))
        try await Task.sleep(for: .milliseconds(40))
        let steps = max(1, Int((max(abs(deltaX), abs(deltaY)) / 40).rounded(.up)))
        var sentX = 0
        var sentY = 0
        try await Paced.run(Array(1...steps), gap: .milliseconds(12)) { step in
            try target.check()
            let targetX = Int((deltaX * Double(step) / Double(steps)).rounded())
            let targetY = Int((deltaY * Double(step) / Double(steps)).rounded())
            let event = CGEvent(
                scrollWheelEvent2Source: source,
                units: .pixel,
                wheelCount: 2,
                wheel1: Int32(-(targetY - sentY)),
                wheel2: Int32(-(targetX - sentX)),
                wheel3: 0
            )
            event?.location = point
            event?.flags = []
            post(event)
            sentX = targetX
            sentY = targetY
        }
        try await restorePointer(previous, target: target)
    }

    private static func restorePointer(_ point: CGPoint, target: InputTarget) async throws {
        try await Task.sleep(for: .milliseconds(80))
        try target.check()
        lastPost = ProcessInfo.processInfo.systemUptime
        CGWarpMouseCursorPosition(point)
        CGAssociateMouseAndMouseCursorPosition(1)
    }

    private static func keyEvents(_ combo: KeyCombo) -> [CGEvent?] {
        let source = self.source
        return [true, false].map { down in
            let event = CGEvent(keyboardEventSource: source, virtualKey: combo.keyCode, keyDown: down)
            event?.flags = combo.flags
            return event
        }
    }

    /// One character per event: some apps read only the first character of a longer unicode string.
    private static func textEvents(_ character: Character) -> [CGEvent?] {
        let source = self.source
        let units = Array(String(character).utf16)
        return [true, false].map { down in
            let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
            event?.flags = []
            event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            return event
        }
    }

    /// The key a character goes as, nil for one that goes as text.
    private static func key(for character: Character) -> KeyCombo? {
        switch character {
        case "\n", "\r":
            return KeyCombo(keyCode: 36, flags: [], name: "return")
        case "\t":
            return KeyCombo(keyCode: 48, flags: [], name: "tab")
        default:
            return nil
        }
    }

    static func press(_ combo: KeyCombo, target: InputTarget) async throws {
        let events = keyEvents(combo)
        guard let down = events[0], let up = events[1] else {
            throw AgentError("could not create the key events")
        }
        let pid = target.keyRecipient
        try await target.holding(down: { post(down, to: pid) }, up: { post(up, to: pid) }) {
            try await Task.sleep(for: .milliseconds(25))
        }
    }

    static func type(_ character: Character, target: InputTarget) async throws {
        if let combo = key(for: character) {
            try await press(combo, target: target)
        } else {
            let events = textEvents(character)
            guard let down = events[0], let up = events[1] else {
                throw AgentError("could not create the key events")
            }
            try target.check()
            post(down, to: target.keyRecipient)
            post(up, to: target.keyRecipient)
        }
    }

    static func type(_ text: String, target: InputTarget) async throws {
        for character in text.replacingOccurrences(of: "\r\n", with: "\n") {
            try await type(character, target: target)
            try await Task.sleep(for: .milliseconds(12))
        }
    }
}
