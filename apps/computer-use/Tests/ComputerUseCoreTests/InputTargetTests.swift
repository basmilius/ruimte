import ComputerUseCore
import Foundation
import Testing

@MainActor
struct InputTargetTests {
    @Test func cancelsBeforeTheFirstPress() async {
        let task = Task { @MainActor in
            var events: [String] = []
            let target = InputTarget(pid: 17, front: true, frontmost: { 17 }, validate: {})
            withUnsafeCurrentTask { $0?.cancel() }
            await #expect(throws: CancellationError.self) {
                try await target.holding(down: { events.append("down") }, up: { events.append("up") }) {
                    events.append("drag")
                }
            }
            return events
        }
        #expect(await task.value.isEmpty)
    }

    @Test func releasesExactlyOnceWhenThePersonInterruptsADrag() async {
        let task = Task { @MainActor in
            var events: [String] = []
            let target = InputTarget(pid: 17, front: true, frontmost: { 17 }, validate: {})
            await #expect(throws: CancellationError.self) {
                try await target.holding(down: { events.append("down") }, up: { events.append("up") }) {
                    withUnsafeCurrentTask { $0?.cancel() }
                    try target.check()
                    events.append("drag")
                }
                events.append("restore")
            }
            return events
        }
        #expect(await task.value == ["down", "up"])
    }

    @Test func rechecksTheForegroundBeforeEachKey() async {
        var foreground: pid_t? = 17
        let target = InputTarget(pid: 17, front: true, frontmost: { foreground }, validate: {})
        #expect(target.keyRecipient == nil)
        var events: [String] = []
        await #expect(throws: AgentError.self) {
            for _ in 0..<2 {
                try await target.holding(down: { events.append("down") }, up: { events.append("up") }) {
                    foreground = 18
                }
            }
        }
        #expect(events == ["down", "up"])
        foreground = nil
        #expect(throws: AgentError.self) { try target.check() }
    }

    @Test func backgroundTypingKeepsItsRecipientAndStopsAtLock() throws {
        var session = DesktopSession()
        let token = session.token
        let target = InputTarget(pid: 17, front: false, frontmost: { 18 }) {
            try session.checkToken(token)
        }
        #expect(target.keyRecipient == 17)
        try target.check()
        session.receive(.locked)
        #expect(throws: AgentError.self) { try target.check() }
        session.receive(.unlocked)
        #expect(throws: AgentError.self) { try target.check() }
    }

    @Test func stopsScrollingWhenFocusChanges() async {
        var foreground: pid_t = 17
        let target = InputTarget(pid: 17, front: true, frontmost: { foreground }, validate: {})
        var events: [Int] = []
        await #expect(throws: AgentError.self) {
            try await Paced.run([1, 2, 3], gap: .zero) { step in
                try target.check()
                events.append(step)
                foreground = 18
            }
        }
        #expect(events == [1])
    }
}
