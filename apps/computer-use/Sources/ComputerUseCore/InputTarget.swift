import Foundation

@MainActor
public struct InputTarget {
    private let pid: pid_t
    private let front: Bool
    private let frontmost: () -> pid_t?
    private let validate: () throws -> Void

    public init(pid: pid_t, front: Bool, frontmost: @escaping () -> pid_t?, validate: @escaping () throws -> Void) {
        self.pid = pid
        self.front = front
        self.frontmost = frontmost
        self.validate = validate
    }

    /// A global key follows the focus, while a background key goes straight to its process.
    public var keyRecipient: pid_t? {
        front ? nil : pid
    }

    public func check() throws {
        try Task.checkCancellation()
        try validate()
        guard !front || frontmost() == pid else {
            throw AgentError("the app lost focus during input. Check what reached it before continuing")
        }
    }

    /// A cancellation before the press must send nothing. After the press the person still needs the release.
    public func holding(down: () -> Void, up: () -> Void, during: () async throws -> Void) async throws {
        try check()
        down()
        defer { up() }
        try await during()
    }
}
