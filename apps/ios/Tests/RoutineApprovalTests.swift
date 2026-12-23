import Foundation
import RuimtePulsar
import RuimteTransport
import Testing

@testable import Ruimte

@Suite @MainActor struct RoutineApprovalTests {
    @Test func aRoutineAsksOnlyWhileItWaitsAndOnlyForWhatWasRead() {
        let waiting = entry(digest: "one")
        #expect(RoutineApproval.card(waiting, read: nil) == .waiting)
        #expect(RoutineApproval.card(waiting, read: "one") == .waiting)
        #expect(RoutineApproval.card(entry(digest: "two"), read: "one") == .changed)
        #expect(RoutineApproval.card(entry(approved: true, digest: "one"), read: "one") == nil)
        #expect(RoutineApproval.card(entry(approved: true, digest: "two"), read: "one") == nil)
    }

    @Test func aNoHoldsUntilTheRoutineChanges() {
        let declined = entry(digest: "one", declined: "one")
        #expect(RoutineApproval.card(declined, read: "one") == .declined)
        #expect(!declined.waitsForApproval)
        #expect(declined.isHeld)
        let changed = entry(digest: "two", declined: "one")
        #expect(RoutineApproval.card(changed, read: "two") == .waiting)
        #expect(changed.waitsForApproval)
    }

    @Test func anAnswerNamesTheDigestThatWasOnScreen() async throws {
        let machine = RoutineMachine()
        #expect(try await RoutineApproval.send(.approve, for: entry(digest: "one"), to: machine))
        #expect(try await RoutineApproval.send(.decline, for: entry(digest: "two"), to: machine))
        #expect(machine.sent.map(\.0) == [.routineApprove, .routineDecline])
        #expect(
            machine.sent.map(\.1)
                == ["one", "two"].map { digest in
                    .object(["projectId": .string("p1"), "routineId": .string("deps"), "digest": .string(digest)])
                })
    }

    @Test func aRoutineThatChangedIsNotApprovedAgainByItself() async throws {
        let machine = RoutineMachine()
        machine.failure = .server(code: "digest-stale", message: "It changed")
        #expect(try await !RoutineApproval.send(.approve, for: entry(digest: "one"), to: machine))
        #expect(machine.sent.count == 1)
    }

    @Test func anyOtherFailureKeepsItsReason() async {
        let machine = RoutineMachine()
        machine.failure = .disconnected
        await #expect(throws: MachineClientError.disconnected) {
            try await RoutineApproval.send(.approve, for: entry(digest: "one"), to: machine)
        }
    }

    @Test func theCardSaysWhereTheRoutineCameFrom() {
        func origin(_ chat: String?, shared: Bool = false) -> String {
            RoutineApproval.origin(entry(digest: "one", shared: shared, madeBy: chat))
        }
        let title = "Plan"
        #expect(origin("chat-1") == String(localized: "Added by an agent in \"\(title)\""))
        #expect(origin("external-1") == String(localized: "Added by \(title)"))
        #expect(origin(nil, shared: true) == String(localized: "Added through the project file"))
        #expect(origin(nil) == String(localized: "Changed outside Ruimte"))
    }

    @Test func theModelNamesEveryOptionThatIsSet() {
        let models = ProviderWire.provider(
            "claude", name: "Claude", models: [ProviderWire.model("claude-opus-5-6", name: "Claude Opus 5.6")]
        ).providerInfo.models
        let selection = AgentRoutineSelection(
            model: "claude-opus-5-6", options: ["effort": .string("max"), "fast": .bool(true), "other": .bool(false)])
        #expect(RoutineApproval.model(selection, in: models) == "Claude Opus 5.6 · max · fast")
    }

    @Test func aLongPromptIsCutInPiecesThatHoldAllOfIt() {
        let lines = (0..<500).map { "Line \($0)" }.joined(separator: "\n")
        let pieces = RoutineApproval.pieces(lines)
        #expect(pieces.count > 1)
        #expect(pieces.joined(separator: "\n") == lines)
        let unbroken = String(repeating: "a", count: 4_500)
        #expect(RoutineApproval.pieces(unbroken).joined() == unbroken)
        #expect(RoutineApproval.pieces(unbroken).allSatisfy { $0.count <= 2_000 })
        #expect(RoutineApproval.pieces("one\n\ntwo") == ["one\n\ntwo"])
    }

    private func entry(
        approved: Bool = false, digest: String, declined: String? = nil, shared: Bool = false, madeBy: String? = nil
    ) -> RoutineEntry {
        RoutineWire.entry(
            "deps", approved: approved, digest: digest, declined: declined, shared: shared, madeBy: madeBy
        ).routineEntry
    }
}

@MainActor private final class RoutineMachine: MachineRequesting {
    var sent: [(WireRequest, JSONValue)] = []
    var failure: MachineClientError?

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        if let failure { throw failure }
        return .object([:])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
