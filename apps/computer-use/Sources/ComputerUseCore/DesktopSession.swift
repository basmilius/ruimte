import Foundation

/// Lock and console switches are independent. Waking a display says nothing about either one.
public struct DesktopSession: Sendable {
    public enum Change: Sendable {
        case locked, unlocked, leftConsole, returnedToConsole
    }

    private var locked = false
    private var away = false
    private var needsState = false
    public private(set) var generation = 0
    // A generation number alone would repeat when the helper restarts.
    public private(set) var token = UUID().uuidString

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
        token = UUID().uuidString
        needsState = true
    }

    public func checkToken(_ expected: String?) throws {
        guard !unavailable else { throw AgentError.desktopUnavailable }
        if let expected, expected != token {
            throw AgentError.desktopChanged
        }
    }

    public func check(_ command: String) throws {
        try check(Request(command: command), hasSnapshot: !needsState)
    }

    public func check(_ request: Request, hasSnapshot: Bool) throws {
        try checkToken(request.desktopToken)
        guard generation != 0, request.command != "apps" else { return }
        // A newly requested launch has no window to inspect. Legacy callers must inspect first.
        if request.command == "open" && (request.desktopToken != nil || !needsState) { return }
        if request.command == "state" && request.front != true && request.within == nil { return }
        guard !needsState, hasSnapshot else { throw AgentError.desktopChanged }
    }

    public mutating func inspected() {
        if !unavailable {
            needsState = false
        }
    }
}
