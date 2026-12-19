import ComputerUseCore
import Foundation
import Testing

struct DesktopSessionTests {
    private func refusal(_ operation: () throws -> Void) -> String? {
        do {
            try operation()
            return nil
        } catch let error as AgentError {
            return error.code
        } catch {
            Issue.record(error)
            return nil
        }
    }

    @Test func aRequestCannotCrossAHelperRestartOrEvenOneDesktopSignal() throws {
        var session = DesktopSession()
        var request = Request(command: "apps")
        request.desktopToken = session.token
        let data = try JSONEncoder().encode(request)
        let restored = try JSONDecoder().decode(Request.self, from: data)
        #expect(restored.desktopToken == session.token)
        try session.check(restored, hasSnapshot: false)
        #expect(refusal { try DesktopSession().check(restored, hasSnapshot: false) } == "desktop-changed")
        for change in [DesktopSession.Change.locked, .locked, .leftConsole, .unlocked, .returnedToConsole, .unlocked] {
            request.desktopToken = session.token
            session.receive(change)
            #expect(request.desktopToken != session.token)
            #expect(refusal { try session.check(request, hasSnapshot: false) } == (session.unavailable ? "desktop-unavailable" : "desktop-changed"))
        }
        try session.check("apps")
    }

    @Test func aDelayedRequestIsRejectedEvenAfterAnotherFreshState() throws {
        var session = DesktopSession()
        let original = session.token
        session.receive(.locked)
        session.receive(.unlocked)
        session.inspected()
        for command in ["apps", "open", "state", "read", "click", "type", "wait", "sequence-step", "sequence-state"] {
            var stale = Request(command: command)
            stale.desktopToken = original
            #expect(refusal { try session.check(stale, hasSnapshot: true) } == "desktop-changed")
            stale.desktopToken = session.token
            try session.check(stale, hasSnapshot: true)
        }
    }

    @Test func returnRequiresANewWindowFromTheSameAppAndTurn() throws {
        var session = DesktopSession()
        session.receive(.unlocked)
        var state = Request(command: "state")
        state.desktopToken = session.token
        state.find = "Search"
        try session.check(state, hasSnapshot: false)
        state.within = 5
        #expect(refusal { try session.check(state, hasSnapshot: false) } == "desktop-changed")
        state.within = nil
        state.front = true
        #expect(refusal { try session.check(state, hasSnapshot: false) } == "desktop-changed")
        var launch = Request(command: "open")
        #expect(refusal { try session.check(launch, hasSnapshot: false) } == "desktop-changed")
        launch.desktopToken = session.token
        try session.check(launch, hasSnapshot: false)
        session.inspected()
        for command in ["key", "menu", "type", "click", "drag", "set-value", "wait", "read", "scroll", "sequence-step", "sequence-state"] {
            var action = Request(command: command)
            action.desktopToken = session.token
            #expect(refusal { try session.check(action, hasSnapshot: false) } == "desktop-changed")
            try session.check(action, hasSnapshot: true)
        }
    }

    @Test func aDeadlineIncludesTimeSpentWaitingToStart() throws {
        var request = try JSONDecoder().decode(Request.self, from: Data(#"{"command":"type"}"#.utf8))
        #expect(request.desktopToken == nil)
        try request.checkDeadline(nowMs: 200)
        request.deadlineMs = 200
        try request.checkDeadline(nowMs: 199)
        #expect(refusal { try request.checkDeadline(nowMs: 200) } == "timeout")
        #expect(refusal { try request.checkDeadline(nowMs: 201) } == "timeout")
        request.deadlineMs = .infinity
        #expect(refusal { try request.checkDeadline(nowMs: 0) } == "timeout")
    }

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
