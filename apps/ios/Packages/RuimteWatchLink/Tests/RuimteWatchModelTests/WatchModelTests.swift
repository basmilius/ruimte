import Foundation
import RuimteWatchLink
import Testing

@testable import RuimteWatchModel

private let noon = Date(timeIntervalSinceReferenceDate: 1_000)

@MainActor private final class FakePhone: WatchChannel {
    var reachable = true
    var answer: (WatchCommand) throws -> WatchReply = { WatchReply(commandID: $0.id, outcome: .done) }
    private(set) var commands: [WatchCommand] = []
    private var held: CheckedContinuation<Void, Never>?
    private var arrived: CheckedContinuation<Void, Never>?
    var holding = false

    func send(_ data: Data) async throws -> Data {
        let command = try WatchLink.decode(WatchCommand.self, from: data)
        commands.append(command)
        if holding {
            await withCheckedContinuation {
                held = $0
                arrived?.resume()
                arrived = nil
            }
        }
        return try WatchLink.encode(try answer(command))
    }

    func waitUntilHeld() async {
        if held == nil { await withCheckedContinuation { arrived = $0 } }
    }

    func release() {
        holding = false
        held?.resume()
        held = nil
    }
}

/// Every wait of the model, by its length, which ends only when a test says so.
private final class Waits: @unchecked Sendable {
    private let lock = NSLock()
    private var over: Set<Duration> = []

    func end(_ duration: Duration) { lock.withLock { _ = over.insert(duration) } }

    func sleep(_ duration: Duration) async throws {
        while !lock.withLock({ over.contains(duration) }) {
            try Task.checkCancellation()
            await Task.yield()
        }
    }
}

private func approval(_ id: String, waiting: TimeInterval = 0, command: String = "ls", complete: Bool = true)
    -> WatchRequest
{
    WatchRequest(
        kind: .approval, machineID: "mac", nodeID: "chat-\(id)", chatID: "chat-\(id)", requestID: id,
        revision: command, title: id, project: "ruimte", waitingSince: noon.addingTimeInterval(-waiting),
        approval: WatchApproval(tool: "Bash", command: command, complete: complete))
}

private func state(_ requests: [WatchRequest], at date: Date = noon, online: Bool = true) -> WatchSnapshot {
    WatchSnapshot(
        updatedAt: date, machines: [WatchMachine(id: "mac", name: "Mac Studio", online: online, readAt: date)],
        requests: requests)
}

@MainActor private struct Scene {
    let phone = FakePhone()
    let waits = Waits()
    let model: WatchModel

    init(_ requests: [WatchRequest] = []) {
        let waits = waits
        model = WatchModel(channel: phone, now: { noon }, sleep: { try await waits.sleep($0) })
        phone.answer = { command in
            guard case .now = command.action else { return WatchReply(commandID: command.id, outcome: .done) }
            return WatchReply(commandID: command.id, outcome: .done, snapshot: state(requests))
        }
    }

    /// The commands that change something, which excludes every read.
    var writes: [String] { phone.commands.map(\.kind).filter { $0 != "now" } }
}

@MainActor @Suite struct WatchModelTests {
    @Test func pagesStartNewestFirstAndARequestThatArrivesJoinsAtTheEnd() async {
        let scene = Scene([approval("old", waiting: 60), approval("new", waiting: 5)])
        await scene.model.activate()
        #expect(scene.model.requests.map(\.title) == ["new", "old"])

        scene.model.receive(
            state([approval("old", waiting: 60), approval("new", waiting: 5), approval("newest")]))
        #expect(scene.model.requests.map(\.title) == ["new", "old", "newest"])
    }

    @Test func aNotificationReadsItsMachineWhileAReadOfEveryMachineStillWaits() async {
        let scene = Scene()
        scene.model.receive(state([]))
        scene.phone.holding = true
        let slow = Task { await scene.model.activate() }
        await scene.phone.waitUntilHeld()
        #expect(scene.model.checking)

        scene.phone.holding = false
        let request = approval("a")
        scene.phone.answer = {
            WatchReply(commandID: $0.id, outcome: .done, snapshot: state([request], at: noon.addingTimeInterval(1)))
        }
        await scene.model.notified(about: "mac")
        #expect(scene.model.requests == [request])
        #expect(scene.model.canAnswer(request))

        scene.phone.release()
        await slow.value
        #expect(!scene.model.checking)
    }

    @Test func anIPhoneThatDoesNotKnowTheCommandSaysSoInsteadOfAnEmptyChat() async {
        let scene = Scene()
        await scene.model.activate()
        let agent = WatchAgent(machineID: "mac", nodeID: "chat", title: "Tests", project: "ruimte", chatID: "chat")
        scene.phone.answer = {
            WatchReply(commandID: $0.id, outcome: .done, chat: WatchChat(asked: "Go", answered: "Done"))
        }
        #expect(await scene.model.readChat(agent) == .chat(WatchChat(asked: "Go", answered: "Done")))
        scene.phone.answer = { WatchReply(commandID: $0.id, outcome: .unsupported) }
        #expect(await scene.model.readChat(agent) == .oldPhone)
        scene.phone.answer = { WatchReply(commandID: $0.id, outcome: .offline) }
        #expect(await scene.model.readChat(agent) == .failed)
    }

    @Test func aRequestOpensForAnAnswerOnlyOnceItsMachineWasRead() async {
        let request = approval("a")
        let scene = Scene([request])
        scene.model.receive(state([request], at: noon.addingTimeInterval(-300)))
        scene.model.reachabilityChanged()
        #expect(!scene.model.canAnswer(request))
        await scene.model.open(request)
        #expect(scene.model.canAnswer(request))
    }

    @Test func anAllowedRequestLeavesOnlyOnceTheIPhoneSaysSo() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.holding = true
        let deciding = Task { await scene.model.decide(.allow, on: request) }
        await scene.phone.waitUntilHeld()
        #expect(scene.model.exchange?.state == .sending)
        #expect(scene.model.requests == [request])

        await scene.model.decide(.allow, on: request)
        #expect(scene.writes == ["approve"])

        scene.phone.release()
        await deciding.value
        #expect(scene.model.exchange?.state == .done)
        #expect(scene.model.requests.isEmpty)
    }

    @Test func aShortenedCommandCanBeDeniedAndNotAllowed() async {
        let request = approval("a", complete: false)
        let scene = Scene([request])
        await scene.model.activate()
        await scene.model.decide(.allow, on: request)
        #expect(scene.writes.isEmpty)
        await scene.model.decide(.deny, on: request)
        #expect(scene.writes == ["approve"])
    }

    @Test func withoutTheIPhoneTheLastStateIsOldAndNothingIsSentLater() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.reachable = false
        scene.model.reachabilityChanged()
        #expect(scene.model.phone == .connecting)
        scene.waits.end(WatchModel.reachGrace)
        while scene.model.phone == .connecting { await Task.yield() }

        #expect(scene.model.stale)
        #expect(scene.model.requests == [request])
        await scene.model.decide(.allow, on: request)
        scene.phone.reachable = true
        await scene.model.retry()
        #expect(scene.writes.isEmpty)
        #expect(scene.model.canAnswer(request))
    }

    @Test func aMissingIPhoneForAMomentAfterTheStartIsNotBelieved() async {
        let scene = Scene()
        scene.phone.reachable = false
        await scene.model.activate()
        #expect(!scene.model.stale)
        scene.phone.reachable = true
        scene.model.reachabilityChanged()
        #expect(scene.model.phone == .reachable)
    }

    @Test func anAnswerWithoutAReplyIsReadAgainAndNeverSentAgain() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.holding = true
        scene.waits.end(.seconds(WatchLink.replyTimeout))
        await scene.model.decide(.allow, on: request)
        #expect(scene.model.exchange?.state == .unconfirmed)
        #expect(scene.model.requests == [request])

        scene.phone.release()
        await Task.yield()
        #expect(scene.model.exchange?.state == .unconfirmed)
        #expect(scene.writes == ["approve"])
    }

    @Test(arguments: [
        (WatchOutcome.done, WatchExchange.State.done), (.expired, .failed(.tooLate)),
        (.answered, .answeredElsewhere), (.unconfirmed, .failed(.refused)),
    ])
    func settlingTakesWhatTheIPhoneRemembers(settled: WatchOutcome, state expected: WatchExchange.State) async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.answer = { command in
            guard case .now(let now) = command.action else { throw WatchChannelError.noAnswer }
            #expect(now.settling != nil)
            return WatchReply(commandID: command.id, outcome: .done, settled: settled, snapshot: state([request]))
        }
        await scene.model.decide(.allow, on: request)
        #expect(scene.model.exchange?.state == .unconfirmed)
        await scene.model.settle()
        #expect(scene.model.exchange?.state == expected)
        #expect(scene.writes == ["approve"])
    }

    @Test func anUndeliveredAnswerIsAFailureAndTheRequestStays() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.answer = { _ in throw WatchChannelError.notDelivered }
        await scene.model.decide(.deny, on: request)
        #expect(scene.model.exchange?.state == .failed(.phone))
        #expect(scene.model.requests == [request])
    }

    @Test func aRequestSomeoneElseAnsweredCountsAsDone() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        scene.phone.answer = { WatchReply(commandID: $0.id, outcome: .answered) }
        await scene.model.decide(.allow, on: request)
        #expect(scene.model.exchange?.state == .answeredElsewhere)
        #expect(scene.model.requests.isEmpty)
    }

    @Test func aChangedRequestIsReadAgainBeforeItCanBeAnswered() async {
        let request = approval("a")
        let scene = Scene([request])
        await scene.model.activate()
        let changed = approval("a", command: "rm -rf build")
        scene.phone.answer = { command in
            if case .now = command.action {
                return WatchReply(commandID: command.id, outcome: .done, snapshot: state([changed]))
            }
            return WatchReply(commandID: command.id, outcome: .changed)
        }
        await scene.model.decide(.allow, on: request)
        #expect(scene.model.exchange?.state == .changed)
        #expect(scene.model.requests == [changed])
        #expect(!scene.model.canAnswer(request))
    }

    @Test func aMachineThatIsOfflineTakesNoAnswer() async {
        let request = approval("a")
        let scene = Scene([request])
        scene.phone.answer = {
            WatchReply(commandID: $0.id, outcome: .done, snapshot: state([request], online: false))
        }
        await scene.model.activate()
        #expect(!scene.model.isOnline("mac"))
        #expect(!scene.model.canAnswer(request))
    }

    @Test func signingOutOnTheIPhoneClearsWhatTheWatchKept() async {
        final class Store: WatchSnapshotStore { var snapshot: WatchSnapshot? }
        let store = Store()
        let model = WatchModel(channel: FakePhone(), store: store, now: { noon })
        model.receive(state([approval("a")]))
        #expect(store.snapshot?.requests.count == 1)
        model.receive(.signedOut(at: noon.addingTimeInterval(1)))
        #expect(model.signedOut)
        #expect(model.requests.isEmpty)
        #expect(store.snapshot?.requests.isEmpty == true)

        model.receive(state([approval("a")], at: noon))
        #expect(model.requests.isEmpty)
    }

    @Test func pickedChoicesAreAnsweredInTheirOrder() {
        let question = WatchQuestion(id: "q", text: "Which?", choices: ["One", "Two", "Three"], several: true)
        #expect(question.answer(picking: ["Three", "One"]) == "One, Three")
        #expect(question.answer(picking: []) == nil)
    }
}

@Suite struct HoldGateTests {
    @Test func aHoldAllowsAfterOneSecondAndOnlyOnce() {
        var gate = HoldGate()
        gate.press("a", at: noon)
        #expect(gate.progress(at: noon.addingTimeInterval(0.5)) == 0.5)
        let ends = [0.99, 1, 2].map { gate.completes("a", at: noon.addingTimeInterval($0)) }
        #expect(ends == [false, true, false])
    }

    @Test func aFingerThatSlidesOrARequestThatChangesStartsOver() {
        var gate = HoldGate()
        gate.press("a", at: noon)
        gate.move(distance: 24)
        #expect(gate.holding)
        gate.move(distance: 25)
        #expect(!gate.holding)

        gate.press("a", at: noon)
        let completed = gate.completes("b", at: noon.addingTimeInterval(1))
        #expect(!completed)
        #expect(!gate.holding)
    }
}
