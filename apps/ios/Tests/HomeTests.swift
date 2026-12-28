import Foundation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport
import Testing

@testable import Ruimte

@Suite struct HomePagerTests {
    private func pager(_ width: CGFloat, at column: Int = 0) -> HomePager {
        var pager = HomePager()
        pager.resize(to: width)
        pager.go(to: column)
        return pager
    }

    @Test(arguments: [(402, 1), (639, 1), (640, 2), (1079, 2), (1080, 3), (1366, 3)])
    func aWidthShowsItsColumns(width: Int, columns: Int) {
        #expect(HomePager.inView(width: CGFloat(width)) == columns)
    }

    @Test func theRowNeverPagesPastTheLastColumn() {
        #expect(pager(402, at: 2).lit == 2..<3)
        #expect(pager(800, at: 2).lit == 1..<3)
        #expect(pager(1200, at: 2).lit == 0..<3)
    }

    @Test func theLeftmostColumnStaysOverAChangeOfWidth() {
        var pager = pager(800, at: 1)
        pager.resize(to: 402)
        #expect(pager.lit == 1..<2)
        pager.resize(to: 1200)
        #expect(pager.lit == 0..<3)
        pager.resize(to: 800)
        #expect(pager.lit == 1..<3, "Everything in view for a moment is no page a person turned")
    }

    @Test func theColumnsFillTheWidth() {
        for width in [CGFloat(402), 800, 1200] {
            let pager = pager(width)
            let shown = pager.slots.prefix(pager.showsAll ? 2 : pager.inView)
            #expect(abs(shown.map(pager.width(of:)).reduce(0, +) - width) < 0.01)
        }
    }
}

@Suite struct HomePlacementTests {
    private let cards = [
        HomeWire.card("a"), HomeWire.card("b", column: "second"), HomeWire.card("c", wide: true),
        HomeWire.card("d", column: "second", wide: true),
    ].compactMap(HomeCard.init)

    @Test func aWideCardStandsOverBothColumnsOnlyWithAllInView() {
        let all = HomePlacement(cards, showsAll: true)
        #expect(all.across.map(\.id) == ["c", "d"])
        #expect(all.first.map(\.id) == ["a"])
        #expect(all.second.map(\.id) == ["b"])
    }

    @Test func aWideCardComesFirstInTheSecondColumnOtherwise() {
        let paged = HomePlacement(cards, showsAll: false)
        #expect(paged.across.isEmpty)
        #expect(paged.first.map(\.id) == ["c", "d", "a"])
        #expect(paged.second.map(\.id) == ["b"])
    }

    @Test func aCardThisAppCannotReadLeavesTheOthers() {
        let document = HomeDocument(
            .object(["rev": .number(3), "cards": .array([.object(["id": .string("x")]), HomeWire.card("a")])]))
        #expect(document.cards.map(\.id) == ["a"])
    }
}

@Suite struct HomeStackTests {
    @Test func theCardInViewStaysWhenAnotherJoinsBeforeIt() {
        var stack = HomeStack()
        stack.step(1, in: ["a", "b", "c"])
        #expect(stack.index(in: ["new", "a", "b", "c"]) == 2)
    }

    @Test func anAnsweredCardMakesPlaceForTheNext() {
        var stack = HomeStack()
        stack.step(1, in: ["a", "b", "c"])
        #expect(stack.index(in: ["a", "c"]) == 1)
        stack.settle(in: ["a", "c"])
        #expect(stack.index(in: ["a"]) == 0)
        #expect(stack.index(in: []) == 0)
    }

    @Test func theArrowsStopAtBothEnds() {
        var stack = HomeStack()
        stack.step(-1, in: ["a", "b"])
        #expect(stack.index(in: ["a", "b"]) == 0)
        stack.step(1, in: ["a", "b"])
        stack.step(1, in: ["a", "b"])
        #expect(stack.index(in: ["a", "b"]) == 1)
    }
}

@Suite struct HomeSectionTests {
    private func entry(_ id: String) -> ProjectViewEntry {
        ProjectViewEntry(
            target: ProjectViewTarget(machineID: "mac", projectID: "app", viewID: id, itemID: id),
            machineName: "MacBook Pro", projectName: "App", title: id, kind: "chat", iconName: "message-square")
    }

    @Test func whatStandsStillIsOneSectionWithTheFailedFirst() {
        var board = NowBoard()
        board.working = [entry("works")]
        board.failed = [entry("failed")]
        board.silent = [entry("silent")]
        board.paused = [entry("paused")]
        board.recentlyFinished = [entry("done")]
        board.snoozed = [entry("later")]
        let shown = HomeSection.allCases.map { $0.entries(in: board).map(\.title) }
        #expect(shown == [["works"], ["failed", "silent", "paused"], ["done"], ["later"]])
    }
}

@Suite struct HomeAnswerTests {
    private func items(_ json: String) throws -> [ChatItem] {
        try JSONDecoder().decode([ChatItem].self, from: Data(json.utf8))
    }

    private let turn = #"""
        [{"kind":"user","id":"u","createdAt":1000,"turnId":"t","text":"Show the release"},
        {"kind":"assistant","id":"a","createdAt":2000,"turnId":"t","text":"It is on your Home.","streaming":false,
        "parentToolUseId":null},
        {"kind":"assistant","id":"s","createdAt":2500,"turnId":"t","text":"Read by a sub-agent","streaming":false,
        "parentToolUseId":"tool"}]
        """#

    @Test func theAnswerOfTheChatItselfStandsWhileItIsFresh() throws {
        let items = try items(turn)
        #expect(HomeAnswer(items: items, working: false, now: Date(timeIntervalSince1970: 60))?.id == "a")
        #expect(HomeAnswer(items: items, working: false, now: Date(timeIntervalSince1970: 700)) == nil)
        #expect(HomeAnswer(items: items, working: true, now: Date(timeIntervalSince1970: 700))?.id == "a")
    }

    @Test func aNewQuestionTakesTheOldAnswerAway() throws {
        let items = try items(turn)
        #expect(HomeAnswer(items: items + [items[0]], working: true, now: Date(timeIntervalSince1970: 60)) == nil)
    }
}

@Suite @MainActor struct HomeStoreTests {
    private let phone = HomeDevice(id: "phone", name: "Ruimte on iPhone", kind: "iphone")
    /// A machine of its own per test, since a draft is saved under it.
    private let machineID = UUID().uuidString

    private func store(_ machine: HomeMachine, choices: HomeChoices = HomeChoices()) async -> HomeStore {
        let store = HomeStore(client: machine, machineID: machineID, device: phone, choices: choices)
        store.start()
        await store.refresh()
        return store
    }

    @Test func theDeviceNamesItselfAndReadsItsPage() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        #expect(
            machine.payloads(.homeWatch).first
                == .object([
                    "device": .object([
                        "id": .string("phone"), "name": .string("Ruimte on iPhone"), "kind": .string("iphone"),
                    ])
                ]))
        #expect(store.document?.cards.map(\.id) == ["release"])
        #expect(store.state?.otherDevices.map(\.id) == ["mac", "tablet"])
    }

    @Test func aChangeOfThisDeviceShowsAndOneOfAnotherDoesNot() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.emit(.homeChanged, HomeWire.state(device: "mac", rev: 9, cards: []))
        #expect(store.document?.rev == 4)
        machine.emit(.homeChanged, HomeWire.state(rev: 5, cards: [HomeWire.card("news")]))
        #expect(store.document?.cards.map(\.id) == ["news"])
    }

    @Test func anOlderMachineIsAskedNothing() async {
        let machine = HomeMachine(answersHome: false)
        let store = await store(machine)
        defer { store.stop() }
        #expect(store.tooOld)
        #expect(machine.sent.isEmpty)
    }

    @Test func aLostLinkKeepsThePageAndANewOneReadsAgain() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.setConnected(false)
        #expect(!store.connected)
        #expect(store.document?.cards.isEmpty == false)
        machine.state = HomeWire.state(rev: 6, cards: [HomeWire.card("after")])
        machine.setConnected(true)
        await store.refresh()
        #expect(store.document?.cards.map(\.id) == ["after"])
    }

    @Test func anEmptyPageIsTakenOverAtOnce() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(rev: 0, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let mac = try #require(store.state?.otherDevices.first)
        await store.requestTake(from: mac)
        #expect(store.taking == nil)
        #expect(
            machine.payloads(.homeTake) == [
                .object(["deviceId": .string("phone"), "from": .string("mac"), "baseRev": .number(0)])
            ])
        #expect(store.document?.cards.map(\.id) == ["taken"])
    }

    @Test func aWrittenPageAsksFirstAndAgainWhenItChangedMeanwhile() async throws {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        let mac = try #require(store.state?.otherDevices.first)
        await store.requestTake(from: mac)
        let first = try #require(store.taking)
        #expect(first.baseRev == 4 && !first.changed)
        #expect(machine.payloads(.homeTake).isEmpty)

        machine.refusal = "rev-conflict"
        machine.state = HomeWire.state(rev: 5, cards: [HomeWire.card("meanwhile")])
        await store.take(first)
        let again = try #require(store.taking)
        #expect(again.baseRev == 5 && again.changed)
        #expect(store.document?.cards.map(\.id) == ["meanwhile"], "The page as it is now stands under the question")
        #expect(store.problem == nil)

        machine.refusal = nil
        await store.take(again)
        #expect(store.taking == nil)
        #expect(machine.payloads(.homeTake).last?["baseRev"] == .number(5))
        #expect(store.document?.cards.map(\.id) == ["taken"])
    }

    @Test func aDeviceIsForgottenByItsId() async throws {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        await store.forget(try #require(store.state?.otherDevices.last))
        #expect(machine.payloads(.homeForget) == [.object(["deviceId": .string("tablet")])])
    }

    @Test func aRefusalNamesTheDeviceAndReadsTheListAgain() async throws {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        let mac = try #require(store.state?.otherDevices.first)
        let reads = machine.payloads(.homeWatch).count
        machine.refusal = "nothing-to-take"
        await store.take(HomeTake(from: mac, baseRev: 4))
        #expect(store.problem?.contains("MacBook Pro") == true, "The read after it leaves the reason standing")
        #expect(store.taking == nil)
        #expect(machine.payloads(.homeWatch).count > reads)
    }

    @Test func aChatPutAwayIsLoadedAgainAndNoneIsMadeByIt() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        await store.wake()
        #expect(machine.payloads(.homeStart).isEmpty, "A chat comes with the first question alone")
        machine.emit(.homeChanged, HomeWire.state(chat: true, rev: 5, cards: []))
        await store.wake()
        #expect(machine.payloads(.homeStart) == [.object([:])])
    }

    @Test func aBlockAsksForTheCardItStandsOn() throws {
        let card = try #require(HomeCard(HomeWire.card("release")))
        let values: JSONValue = .object(["$days": .number(7)])
        let reads: JSONValue = .object(["$pulls": .string("read-1")])
        let sent: JSONValue = .object([
            "chatId": .string(""), "itemId": .string("release"), "blockId": .string("b"), "revision": .string("block"),
            "query": .string("$pulls"), "nodeId": .string("n"), "choiceId": .string("c"), "values": values,
            "reads": reads,
        ])
        let target: [String: JSONValue] = [
            "deviceId": .string("phone"), "cardId": .string("release"), "revision": .string("release-1"),
            "values": values,
        ]
        func asked(_ request: WireRequest) -> (WireRequest, JSONValue)? {
            HomePayload.card(card, deviceID: "phone", request: request, payload: sent)
        }
        let query = try #require(asked(.uiQuery))
        #expect(query.0 == .homeQuery)
        #expect(query.1 == .object(target.merging(["query": .string("$pulls")]) { $1 }))
        let link = try #require(asked(.uiLink))
        #expect(link.0 == .homeLink)
        #expect(link.1 == .object(target.merging(["nodeId": .string("n"), "reads": reads]) { $1 }))
        let choice = try #require(asked(.chatUiChoice))
        #expect(choice.0 == .homeChoose)
        #expect(choice.1 == .object(target.merging(["choiceId": .string("c"), "reads": reads]) { $1 }))
        #expect(asked(.uiDiff) == nil)
    }

    @Test func theFirstQuestionMakesTheChatAndComesBackWhenItCannot() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        store.draft = " Show the release "
        await store.ask()
        #expect(store.draft.isEmpty)
        #expect(
            machine.payloads(.chatSend) == [
                .object(["chatId": .string("home-chat"), "text": .string("Show the release")])
            ])

        machine.refusal = "scratch-unavailable"
        store.draft = "Again"
        await store.ask()
        #expect(store.draft == "Again")
        #expect(store.problem != nil)
        #expect(machine.payloads(.chatSend).count == 1)
    }

    /// The composer of the chat is where the box goes on once there is one, also when its page never came.
    @Test func aFirstQuestionThatWasNotSentStandsInTheComposerOfTheChat() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.sendFailure = MachineClientError.server(code: "chat-limit", message: "Too many chats")
        store.draft = "Show the release"
        await store.ask()
        #expect(store.problem != nil)
        #expect(store.state?.chat?.chatID == "home-chat")
        let kept = ChatDraftInbox.draft(machineID: machineID, chatID: "home-chat")
        #expect(kept.text == "Show the release")
        #expect(!kept.deliveryUncertain)
    }

    @Test func aFirstQuestionThatMayHaveArrivedIsHeldBack() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.sendFailure = MachineClientError.timeout("chat.send")
        store.draft = "Show the release"
        await store.ask()
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        #expect(model.draft == "Show the release")
        #expect(!model.canSend)
        #expect(model.shownSendProblem == ChatModel.uncertainSendMessage)
    }

    @Test func aChoiceStaysMadeWhenTheCardComesBackInAnotherStore() async throws {
        let machine = HomeMachine()
        let choices = HomeChoices()
        let first = await store(machine, choices: choices)
        defer { first.stop() }
        let card = try #require(first.document?.cards.first)
        let block = first.block(for: card)
        await block.update(card)
        block.model.setActive(visible: true, connected: true)
        await block.model.choose(nodeID: "ship")
        block.model.stop()
        await block.update(card, answered: first.choice(on: card))
        #expect(!block.model.canChoose, "Folded and opened again")

        let second = await store(machine, choices: choices)
        defer { second.stop() }
        let again = second.block(for: card)
        await again.update(card, answered: second.choice(on: card))
        again.model.setActive(visible: true, connected: true)
        #expect(again.model.answer?["choiceId"] == .string("ship"))
        await again.model.choose(nodeID: "ship")
        #expect(machine.payloads(.homeChoose).count == 1)

        let rewritten = try #require(HomeCard(HomeWire.card("release", revision: "later")))
        #expect(second.choice(on: rewritten) == nil)
    }
}

@Suite @MainActor struct HomeAnswerRouteTests {
    @MainActor private final class Log {
        var approvals: [String] = []
    }

    /// Both machines ask under the same ids, so only the machine of the entry tells them apart.
    @Test func anAnswerGoesToTheMachineWhoseAgentAsks() async throws {
        let log = Log()
        func answers(_ machine: String) -> DesignAnswers {
            { request, payload in
                guard request == .chatApprove else { return DesignSample.macBook(request, payload) }
                log.approvals.append(machine)
                return .object([:])
            }
        }
        let design = DesignMachines(
            order: ["Keeps Home", "Asks"], answers: ["Keeps Home": answers("Keeps Home"), "Asks": answers("Asks")],
            offline: [])
        defer { design.shutdown() }
        let now = NowModel()
        now.reconcile(runtime: design.runtime)
        defer { now.stop() }
        func asking(_ index: Int) -> ProjectViewEntry? {
            now.board.needsYou.first {
                $0.target.machineID == design.machines[index].id && now.request(of: $0)?.approval != nil
            }
        }
        for _ in 0..<100 where asking(0) == nil || asking(1) == nil { try await Task.sleep(for: .milliseconds(50)) }
        let entry = try #require(asking(1))
        await now.approve(entry, try #require(now.request(of: entry)), decision: .allow)
        #expect(log.approvals == ["Asks"])
        #expect(asking(0) != nil, "The other machine still waits")
        #expect(asking(1)?.target != entry.target)
    }
}

@Suite @MainActor struct HomeMemoryTests {
    private func withDefaults(_ body: (UserDefaults) throws -> Void) throws {
        let domain = "HomeMemoryTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        try body(defaults)
    }

    @Test func theDeviceKeepsTheIdItMade() throws {
        try withDefaults { defaults in
            let id = HomeDevice.storedID(in: defaults)
            #expect(!id.isEmpty && id.count <= 64)
            #expect(HomeDevice.storedID(in: defaults) == id)
        }
    }

    @Test func oneMachineIsTheHomeAndSeveralWaitForAChoice() {
        #expect(HomeModel.machine(among: ["mac"], picked: "gone") == "mac")
        #expect(HomeModel.machine(among: ["mac", "mini"], picked: nil) == nil)
        #expect(HomeModel.machine(among: ["mac", "mini"], picked: "mini") == "mini")
        #expect(HomeModel.machine(among: ["mac", "mini"], picked: "gone") == nil)
    }

    @Test func aFoldStaysAndTheOneOfACardThatWentIsForgotten() throws {
        try withDefaults { defaults in
            let folds = HomeFolds(defaults: defaults)
            folds.toggle(HomeSection.finished.rawValue)
            folds.toggle(HomeFolds.card("old"))
            folds.toggle(HomeFolds.card("release"))
            folds.keep(cards: [HomeWire.card("release")].compactMap(HomeCard.init))
            let next = HomeFolds(defaults: defaults)
            #expect(next.holds(HomeSection.finished.rawValue))
            #expect(next.holds(HomeFolds.card("release")))
            #expect(!next.holds(HomeFolds.card("old")))
        }
    }
}

/// What a machine with a Home sends, as `packages/contracts/src/home.ts` has it.
enum HomeWire {
    static func card(
        _ id: String, column: String = "first", wide: Bool = false, revision: String = "block"
    ) -> JSONValue {
        .object([
            "id": .string(id), "column": .string(column), "wide": .bool(wide), "title": .string(id.capitalized),
            "revision": .string("\(id)-1"),
            "block": .object([
                "id": .string(id), "catalogVersion": .number(1), "complete": .bool(true), "revision": .string(revision),
                "nodes": .array([]), "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]),
                "fallback": .string(id),
            ]),
        ])
    }

    static func state(
        device: String = "phone", chat: Bool = false, rev: Int, heading: JSONValue = .null, cards: [JSONValue]
    ) -> JSONValue {
        func entry(_ id: String, _ name: String, _ kind: String) -> JSONValue {
            .object(["id": .string(id), "name": .string(name), "kind": .string(kind), "updatedAt": .number(1)])
        }
        return .object([
            "deviceId": .string(device),
            "chat": chat ? .object(["projectId": .string("chats"), "chatId": .string("home-chat")]) : .null,
            "document": .object([
                "rev": .number(Double(rev)), "updatedAt": rev == 0 ? .null : .number(1), "heading": heading,
                "cards": .array(cards),
            ]),
            "devices": .array([
                entry("phone", "Ruimte on iPhone", "iphone"), entry("mac", "MacBook Pro", "desktop"),
                entry("tablet", "Ruimte on iPad", "ipad"),
            ]),
        ])
    }
}

/// A machine with a Home, which says what it answers as a connected `MachineClient` does.
@MainActor private final class HomeMachine: MachineEvents, MachineRequesting, MachineFeatures {
    var state = HomeWire.state(rev: 4, cards: [HomeWire.card("release")])
    /// The code `home.take` and `home.start` are refused with.
    var refusal: String?
    /// What `chat.send` fails with, and every read of the page after it.
    var sendFailure: MachineClientError?
    private(set) var sent: [(type: WireRequest, payload: JSONValue)] = []
    private let answersHome: Bool

    init(answersHome: Bool = true) { self.answersHome = answersHome }

    func answers(_ type: WireRequest) -> Bool { answersHome }

    func payloads(_ type: WireRequest) -> [JSONValue] { sent.filter { $0.type == type }.map(\.payload) }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        if let refusal, type == .homeTake || type == .homeStart {
            throw MachineClientError.server(code: refusal, message: refusal)
        }
        if let sendFailure, type == .chatSend || type == .homeWatch { throw sendFailure }
        switch type {
        case .homeWatch: return state
        case .homeTake: return HomeWire.state(rev: 6, cards: [HomeWire.card("taken")])
        case .homeStart: return .object(["projectId": .string("chats"), "chatId": .string("home-chat")])
        default: return .object([:])
        }
    }
}
