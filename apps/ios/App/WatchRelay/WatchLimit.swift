import Foundation

/// Waits for work no longer than a while. Work that does not end in time is canceled and left behind, since some of
/// it, such as restoring the account, does not stop when asked.
enum WatchLimit {
    /// Nil when the time was up first.
    @MainActor static func run<Value: Sendable>(
        _ duration: Duration, sleep: @escaping @Sendable (Duration) async throws -> Void,
        _ work: @escaping @MainActor () async -> Value
    ) async -> Value? {
        let (results, first) = AsyncStream<Value?>.makeStream()
        let running = Task { @MainActor in first.yield(await work()) }
        let limit = Task {
            do { try await sleep(duration) } catch { return }
            first.yield(nil)
        }
        defer {
            running.cancel()
            limit.cancel()
        }
        for await result in results { return result }
        return nil
    }
}
