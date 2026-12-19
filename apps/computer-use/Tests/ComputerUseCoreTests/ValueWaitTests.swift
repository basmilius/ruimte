import ComputerUseCore
import Foundation
import Testing

@MainActor
private final class ValueProbe {
    let start = ContinuousClock.now
    var elapsed = Duration.zero
    var readings: [Duration] = []
    var writes = 0
    var removals = 0
    var wake: (@MainActor () -> Void)?
    var registrationWorks = true
    var beforePoll: (() -> Void)?

    func run(write: () throws -> Void = {}, read: () throws -> String?) async throws -> ValueConfirmation {
        try await ValueWait.run(
            deadline: start + .milliseconds(210),
            interval: .milliseconds(100),
            observe: { wake in
                guard registrationWorks else {
                    return nil
                }
                self.wake = wake
                return {
                    self.removals += 1
                    self.wake = nil
                }
            },
            write: {
                writes += 1
                try write()
            },
            read: {
                readings.append(elapsed)
                return try read()
            },
            matches: { ValueMatch.holds($0, wanted: "done", numeric: false) },
            now: { start + elapsed },
            sleep: { deadline in
                self.beforePoll?()
                if !Task.isCancelled {
                    self.elapsed = deadline - self.start
                }
            }
        )
    }
}

@MainActor
struct ValueWaitTests {
    @Test func verifiesImmediatelyWithoutWaitingForANotification() async throws {
        let probe = ValueProbe()
        let result = try await probe.run(write: {
            #expect(probe.wake != nil)
        }, read: {
            #expect(probe.writes == 1)
            return "done"
        })
        #expect(result.met)
        #expect(result.value == "done")
        #expect(probe.readings == [.zero])
        #expect(probe.removals == 1)
    }

    @Test func synchronousNotificationsCoalesceAndOnlyWakeAFreshRead() async throws {
        let probe = ValueProbe()
        let result = try await probe.run(write: {
            probe.wake?()
            probe.wake?()
        }, read: {
            probe.elapsed == .zero ? "old" : "done"
        })
        #expect(result.met)
        #expect(probe.readings == [.zero, .zero, .milliseconds(100)])
        #expect(probe.writes == 1)
        #expect(probe.removals == 1)
    }

    @Test(arguments: [true, false])
    func silentOrUnsupportedObserverUsesTheSameDeadline(_ supported: Bool) async throws {
        let probe = ValueProbe()
        probe.registrationWorks = supported
        let result = try await probe.run { "unchanged" }
        #expect(!result.met)
        #expect(result.value == "unchanged")
        #expect(probe.writes == 1)
        #expect(probe.readings == [.zero, .milliseconds(100), .milliseconds(200), .milliseconds(210)])
        #expect(probe.removals == (supported ? 1 : 0))
    }

    @Test func aNotificationWakesTheReadBeforeTheNextPoll() async throws {
        let probe = ValueProbe()
        var value = "pending"
        probe.beforePoll = { [weak probe] in
            value = "done"
            probe?.wake?()
        }
        let result = try await probe.run { value }
        #expect(result.met)
        #expect(probe.readings == [.zero, .zero])
        #expect(probe.writes == 1)
        #expect(probe.removals == 1)
    }

    @Test func aSignalForAnotherFieldCannotConfirmThisOne() async throws {
        let probe = ValueProbe()
        var fields = ["first": "pending", "second": "pending"]
        let result = try await probe.run(write: {
            fields["second"] = "done"
            probe.wake?()
        }, read: { fields["first"] })
        #expect(!result.met)
        #expect(result.value == "pending")
        #expect(probe.writes == 1)
        #expect(probe.removals == 1)
    }

    @Test func anOldNotificationCannotWakeAnotherWait() async throws {
        let probe = ValueProbe()
        var oldWake: (@MainActor () -> Void)?
        _ = try await probe.run(write: { oldWake = probe.wake }, read: { "done" })
        let result = try await probe.run(write: { oldWake?() }, read: { nil })
        #expect(!result.met)
        #expect(result.value == nil)
        #expect(probe.readings == [.zero, .zero, .milliseconds(100), .milliseconds(200), .milliseconds(210)])
        #expect(probe.removals == 2)
    }

    @Test func aLostWindowOrFailedWriteRemovesTheObserver() async {
        for failWrite in [true, false] {
            let probe = ValueProbe()
            do {
                _ = try await probe.run(write: {
                    if failWrite {
                        throw AgentError("write refused")
                    }
                }, read: {
                    throw AgentError("window gone")
                })
                Issue.record("A failed write or read must stop the wait")
            } catch {
                #expect(error is AgentError)
            }
            #expect(probe.writes == 1)
            #expect(probe.readings.count == (failWrite ? 0 : 1))
            #expect(probe.removals == 1)
        }
    }

    @Test func cancellationStopsEvenWhenASignalIsAlreadyPending() async {
        let probe = ValueProbe()
        let task = Task { @MainActor in
            try await probe.run {
                probe.wake?()
                withUnsafeCurrentTask { $0?.cancel() }
                return "old"
            }
        }
        do {
            _ = try await task.value
            Issue.record("An interrupted command must stop")
        } catch {
            #expect(error is CancellationError)
        }
        #expect(probe.readings == [.zero])
        #expect(probe.writes == 1)
        #expect(probe.removals == 1)
    }
}
