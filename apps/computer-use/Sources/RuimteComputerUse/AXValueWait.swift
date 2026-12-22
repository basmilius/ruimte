import ApplicationServices
import ComputerUseCore
import Foundation

@MainActor
enum AXValueWait {
    private static let pollingOnly = CommandLine.arguments.contains("--poll-only")

    static func confirm(
        _ element: AXUIElement,
        pid: pid_t,
        wanted: String,
        numeric: Bool = false,
        deadline: ContinuousClock.Instant? = nil,
        write: () throws -> Void
    ) async throws -> ValueConfirmation {
        let limit = ContinuousClock.now + .seconds(1)
        return try await ValueWait.run(
            deadline: min(limit, deadline ?? limit),
            interval: .milliseconds(100),
            observe: { observe(element, pid: pid, wake: $0) },
            write: write,
            read: { AX.describe(AX.attribute(element, kAXValueAttribute)) },
            matches: { ValueMatch.holds($0, wanted: wanted, numeric: numeric) }
        )
    }

    /// Each operation owns its observer. Only the main run loop can deliver a callback, and teardown there
    /// removes the source before the unretained context can go away.
    static func observe(_ element: AXUIElement, pid: pid_t, wake: @escaping @MainActor () -> Void) -> (() -> Void)? {
        guard !pollingOnly else {
            return nil
        }
        var observer: AXObserver?
        let status = AXObserverCreate(pid, { _, changed, notification, context in
            guard let context, CFEqual(notification, kAXValueChangedNotification as CFString) else {
                return
            }
            let receiver = Unmanaged<ValueReceiver>.fromOpaque(context).takeUnretainedValue()
            if CFEqual(changed, receiver.element) {
                MainActor.assumeIsolated(receiver.wake)
            }
        }, &observer)
        guard status == .success, let observer else {
            return nil
        }
        let receiver = ValueReceiver(element, wake: wake)
        let context = Unmanaged.passUnretained(receiver).toOpaque()
        let name = kAXValueChangedNotification as CFString
        guard AXObserverAddNotification(observer, element, name, context) == .success else {
            return nil
        }
        let source = AXObserverGetRunLoopSource(observer)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        return {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            AXObserverRemoveNotification(observer, receiver.element, name)
        }
    }
}

private final class ValueReceiver {
    let element: AXUIElement
    let wake: @MainActor () -> Void

    init(_ element: AXUIElement, wake: @escaping @MainActor () -> Void) {
        self.element = element
        self.wake = wake
    }
}
