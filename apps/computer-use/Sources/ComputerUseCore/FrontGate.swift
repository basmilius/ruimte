/// Who may act on the Mac at the same moment. Work behind the person's work only touches its own app, so agents do
/// that side by side; an action in front has the real pointer, the keyboard and the focus, so it runs alone.
@MainActor
public final class FrontGate {
    private struct Waiter {
        let front: Bool
        let enter: CheckedContinuation<Void, Never>
    }

    private var behind = 0
    private var frontTaken = false
    private var line: [Waiter] = []

    public init() {}

    public func hold<Result>(front: Bool, _ body: () async throws -> Result) async throws -> Result {
        await enter(front: front)
        defer {
            leave(front: front)
        }
        // The wait for a turn may have outlasted the call.
        try Task.checkCancellation()
        return try await body()
    }

    /// In the order they came, so an action in front is not passed over for as long as others keep working behind.
    private func enter(front: Bool) async {
        if line.isEmpty, isFree(front: front) {
            take(front: front)
            return
        }
        await withCheckedContinuation { line.append(Waiter(front: front, enter: $0)) }
    }

    private func leave(front: Bool) {
        if front {
            frontTaken = false
        } else {
            behind -= 1
        }
        while let next = line.first, isFree(front: next.front) {
            line.removeFirst()
            take(front: next.front)
            next.enter.resume()
        }
    }

    private func isFree(front: Bool) -> Bool {
        !frontTaken && (!front || behind == 0)
    }

    private func take(front: Bool) {
        if front {
            frontTaken = true
        } else {
            behind += 1
        }
    }
}
