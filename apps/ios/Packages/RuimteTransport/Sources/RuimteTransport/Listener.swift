import Synchronization

/// The one function that hears what the transport says, set by the app and called from any thread.
struct Listener<Value>: ~Copyable, Sendable {
    /// A `Mutex` that holds a bare closure wraps it in another call every time `withLock` reads it, until calling it
    /// overflows the stack. Inside a struct it is read as it is.
    private struct Held: Sendable {
        let hear: @Sendable (Value) -> Void
    }

    private let held = Mutex(Held { _ in })

    func set(_ hear: @escaping @Sendable (Value) -> Void) {
        held.withLock { $0 = Held(hear: hear) }
    }

    func hear(_ value: Value) {
        let current = held.withLock { $0 }
        current.hear(value)
    }
}
