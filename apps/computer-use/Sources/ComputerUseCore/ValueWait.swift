import Foundation

public struct ValueConfirmation: Sendable {
    public let value: String?
    public let met: Bool
}

@MainActor
public enum ValueWait {
    /// Subscribe before writing so even a synchronous change can wake the next read. Notifications can be
    /// missing, repeated or premature, so a fresh reading is the only evidence and polling keeps its deadline.
    public static func run(
        deadline: ContinuousClock.Instant,
        interval: Duration,
        observe: (@escaping @MainActor () -> Void) -> (() -> Void)?,
        write: () throws -> Void = {},
        read: () throws -> String?,
        matches: (String?) -> Bool,
        now: () -> ContinuousClock.Instant = { .now },
        sleep: @escaping @MainActor (ContinuousClock.Instant) async -> Void = { try? await Task.sleep(until: $0, clock: .continuous) }
    ) async throws -> ValueConfirmation {
        try Task.checkCancellation()
        let signal = ValueSignal()
        let stop = observe { signal.wake() }
        defer {
            stop?()
        }
        try Task.checkCancellation()
        try write()
        while true {
            try Task.checkCancellation()
            let value = try read()
            try Task.checkCancellation()
            let met = matches(value)
            let current = now()
            if met || current >= deadline {
                return ValueConfirmation(value: value, met: met)
            }
            await signal.wait(until: min(deadline, current + interval), sleep: sleep)
        }
    }
}

/// One signal per operation. Canceling the sleep wakes the reader without canceling the command.
@MainActor
private final class ValueSignal {
    private var pending = false
    private var timer: Task<Void, Never>?

    func wake() {
        if let timer {
            timer.cancel()
        } else {
            pending = true
        }
    }

    func wait(until deadline: ContinuousClock.Instant, sleep: @escaping @MainActor (ContinuousClock.Instant) async -> Void) async {
        if pending {
            pending = false
            return
        }
        let task = Task {
            if !Task.isCancelled {
                await sleep(deadline)
            }
        }
        timer = task
        await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
        timer = nil
    }
}
