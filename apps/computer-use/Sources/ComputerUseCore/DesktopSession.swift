/// Lock and console switches are independent. Waking a display says nothing about either one.
public struct DesktopSession: Sendable {
    public enum Change: Sendable {
        case locked, unlocked, leftConsole, returnedToConsole
    }

    private var locked = false
    private var away = false
    private var needsState = false
    public private(set) var generation = 0

    public init() {}

    public var unavailable: Bool { locked || away }

    public mutating func receive(_ change: Change) {
        switch change {
        case .locked: locked = true
        case .unlocked: locked = false
        case .leftConsole: away = true
        case .returnedToConsole: away = false
        }
        // Even a lone unlock can be the first event seen by a newly launched helper.
        generation += 1
        needsState = true
    }

    public func check(_ command: String) throws {
        if unavailable {
            throw AgentError("the Mac is locked or the desktop session is inactive. Wait for the person, then read a fresh state")
        }
        if needsState && command != "state" && command != "open" {
            throw AgentError("the desktop session changed. Read a fresh state before continuing. Do not repeat an interrupted action")
        }
    }

    public mutating func inspected() {
        if !unavailable {
            needsState = false
        }
    }
}
