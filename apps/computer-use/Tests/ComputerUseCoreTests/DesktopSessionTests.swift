import ComputerUseCore
import Testing

struct DesktopSessionTests {
    @Test func unlockRequiresARealReadingBeforeAnyInput() throws {
        var session = DesktopSession()
        try session.check("type")
        session.receive(.locked)
        session.receive(.locked)
        #expect(throws: AgentError.self) { try session.check("state") }
        #expect(throws: AgentError.self) { try session.check("open") }
        session.inspected()
        session.receive(.unlocked)
        try session.check("state")
        for command in ["read", "wait", "click", "type", "sequence-step", "sequence-state", "key", "menu", "set-value"] {
            #expect(throws: AgentError.self) { try session.check(command) }
        }
        session.inspected()
        try session.check("type")
    }

    @Test func returningToTheConsoleIsIndependentOfUnlocking() throws {
        var session = DesktopSession()
        session.receive(.leftConsole)
        session.receive(.locked)
        session.receive(.returnedToConsole)
        #expect(throws: AgentError.self) { try session.check("state") }
        session.receive(.leftConsole)
        session.receive(.unlocked)
        #expect(throws: AgentError.self) { try session.check("state") }
        session.receive(.returnedToConsole)
        try session.check("state")
        #expect(throws: AgentError.self) { try session.check("key") }
    }

    @Test func anUnlockWithoutALockStillInvalidatesOldInput() {
        var session = DesktopSession()
        let generation = session.generation
        session.receive(.unlocked)
        #expect(generation != session.generation)
        #expect(throws: AgentError.self) { try session.check("type") }
    }

    @Test func aFreshInspectionCannotReviveAnInterruptedCall() throws {
        var session = DesktopSession()
        let generation = session.generation
        session.receive(.locked)
        session.receive(.unlocked)
        session.inspected()
        try session.check("type")
        #expect(generation != session.generation)
    }
}
