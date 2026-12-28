import ComputerUseCore
import CoreGraphics
import Foundation

/// Mouse events for one window behind the person's work. The real pointer stays where it is and the app in front hears
/// nothing. macOS gives no answer to them, so a caller says they were sent and never that they worked.
@MainActor
enum WindowInput {
    private static let recordGap: Duration = .milliseconds(20)
    private static let dragSteps = 12

    static func click(at point: CGPoint, in window: StackedWindow, count: Int, right: Bool, target: InputTarget) async throws {
        let gesture = Int64.random(in: 1...999_999)
        let (downType, upType): (CGEventType, CGEventType) = right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp)
        try await whileActive(window, target: target) {
            for click in 1...count {
                let down = try event(downType, at: point, clickState: click, gesture: gesture)
                let up = try event(upType, at: point, clickState: click, gesture: gesture)
                try await target.holding(down: { post(down, at: point, in: window) }, up: { post(up, at: point, in: window) }) {
                    try await Task.sleep(for: .milliseconds(30))
                }
                if click < count {
                    try await Task.sleep(for: .milliseconds(40))
                }
            }
        }
    }

    static func drag(from start: CGPoint, to end: CGPoint, in window: StackedWindow, duration: Double, target: InputTarget) async throws {
        let gesture = Int64.random(in: 1...999_999)
        try await whileActive(window, target: target) {
            let down = try event(.leftMouseDown, at: start, clickState: 1, gesture: gesture)
            var last = start
            try await target.holding(down: { post(down, at: start, in: window) }, up: {
                if let up = try? event(.leftMouseUp, at: last, clickState: 1, gesture: gesture) {
                    post(up, at: last, in: window)
                }
            }) {
                // Many apps start a drag only once the press has lasted a moment.
                try await Task.sleep(for: .milliseconds(120))
                for point in DragPath.points(from: start, to: end, steps: dragSteps) {
                    try target.check()
                    post(try event(.leftMouseDragged, at: point, clickState: 1, gesture: gesture), at: point, in: window)
                    last = point
                    try await Task.sleep(for: .seconds(duration / Double(dragSteps)))
                }
            }
        }
    }

    /// An app that is not active takes the first click on a view of its own as the one that activates it. So the app
    /// hears that this window is active, and afterwards that it no longer is, or it would go on believing it.
    private static func whileActive(_ window: StackedWindow, target: InputTarget, _ body: () async throws -> Void) async throws {
        try target.check()
        guard Targets.frontmostPid() != window.pid else {
            return try await body()
        }
        guard PrivateAPI.send(.activate, to: window.id) else {
            throw AgentError.needsFront("macOS did not let the window take a click behind the person's work, so it needs the real pointer, and so the app in front")
        }
        defer {
            // The app may have come forward by itself, and then it is active for real.
            if Targets.frontmostPid() != window.pid {
                _ = PrivateAPI.send(.activate, to: window.id, active: false)
            }
        }
        for record in [PrivateAPI.WindowRecord.makeKeyDown, .makeKeyUp] {
            try await Task.sleep(for: recordGap)
            _ = PrivateAPI.send(record, to: window.id)
        }
        try await Task.sleep(for: .milliseconds(50))
        try await body()
        try await Task.sleep(for: .milliseconds(100))
    }

    private static func event(_ type: CGEventType, at point: CGPoint, clickState: Int, gesture: Int64) throws -> CGEvent {
        let right = type == .rightMouseDown || type == .rightMouseUp
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: right ? .right : .left) else {
            throw AgentError("could not create the mouse events")
        }
        event.flags = []
        event.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        event.setIntegerValueField(.eventSourceUserData, value: SyntheticInput.marker)
        if !right {
            event.setIntegerValueField(.mouseEventSubtype, value: 3)
        }
        PrivateAPI.setGesture(gesture, on: event)
        return event
    }

    private static func post(_ event: CGEvent, at point: CGPoint, in window: StackedWindow) {
        PrivateAPI.post(event, to: window.id, of: window.pid, at: CGPoint(x: point.x - window.frame.minX, y: point.y - window.frame.minY))
    }
}
