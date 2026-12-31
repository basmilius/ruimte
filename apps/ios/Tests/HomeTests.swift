import Foundation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

@MainActor @Suite struct HomeRefreshTests {
    private func scrolls(in view: UIView) -> [UIScrollView] {
        ([view as? UIScrollView].compactMap { $0 }) + view.subviews.flatMap(scrolls)
    }

    @Test func aPullBelongsToThePageAndNotToATableOnIt() {
        let page = ScrollView {
            ScrollView(.horizontal) { Text("Table").frame(width: 900, height: 80) }.withoutRefresh()
        }
        .refreshable {}
        let window = UIWindow.showing(UIHostingController(rootView: page), size: CGSize(width: 400, height: 800))
        defer { window.close() }
        let found = scrolls(in: window)
        #expect(found.count == 2)
        #expect(found.filter { $0.refreshControl != nil }.count == 1)
    }
}

@MainActor @Suite struct HomePagerViewTests {
    /// The margin comes from the height of the row, so a row that grows with it never comes to rest.
    @Test func columnsBesideEachOtherStayInTheirRoomWhateverMarginTheyKeep() async {
        var height: CGFloat = 0
        var pager = HomePager()
        pager.resize(to: 750)
        let row = HomePagerView(pager: .constant(pager), turning: .constant(false)) { _ in
            ScrollView { Text("Column") }.contentMargins(.bottom, 216)
        }
        .onGeometryChange(for: CGFloat.self) {
            $0.size.height
        } action: {
            height = $0
        }
        .frame(width: 750, height: 166)
        let window = UIWindow.showing(UIHostingController(rootView: row), size: CGSize(width: 750, height: 402))
        defer { window.close() }
        await displayFrames(2)
        #expect(height == 166)
    }
}

@Suite struct HomePagerTests {
    private func pager(_ width: CGFloat, at column: Int = 0, own: Bool = true) -> HomePager {
        var pager = HomePager(own: own)
        pager.resize(to: width)
        pager.go(to: column)
        return pager
    }

    @Test(arguments: [(402, 1), (639, 1), (640, 2), (956, 2)])
    func aWidthShowsItsColumns(width: Int, columns: Int) {
        #expect(pager(CGFloat(width)).inView == columns)
        #expect(pager(CGFloat(width), own: false).inView == columns)
    }

    @Test func besideTheSidebarOnlyTheColumnsOfTheAgentStand() {
        let narrow = pager(402, at: 5, own: false)
        #expect(narrow.slots == [.first, .second])
        #expect(narrow.lit == 1..<2, "The row ends at the second")
        #expect(narrow.shows(.second) && !narrow.shows(.first))
        let wide = pager(840, own: false)
        #expect(wide.slots == [.both], "Both scroll as one page")
        #expect(wide.shows(.first) && wide.shows(.second) && !wide.shows(.own))
        #expect(!pager(840).showsAll, "An iPhone on its side shows two of its three")
    }

    @Test func theRowNeverPagesPastTheLastColumn() {
        #expect(pager(402, at: 2).lit == 2..<3)
        #expect(pager(800, at: 2).lit == 1..<3)
    }

    @Test func theLeftmostColumnStaysOverAChangeOfWidth() {
        var pager = pager(402, at: 1, own: false)
        pager.resize(to: 800)
        #expect(pager.lit == 0..<2)
        pager.resize(to: 402)
        #expect(pager.lit == 1..<2, "Everything in view for a moment is no page a person turned")
    }

    @Test func theColumnsFillTheWidth() {
        for (width, own) in [(CGFloat(402), true), (800, true), (402, false), (800, false)] {
            let pager = pager(width, own: own)
            let shown = pager.slots.prefix(pager.showsAll ? 1 : pager.inView)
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

    @Test func wordsAnAgentLeftBlankAreNone() throws {
        let fields = try #require(HomeWire.card("a").objectValue)
        let card = HomeCard(.object(fields.merging(["detail": .string("  "), "note": .string(" New ")]) { $1 }))
        #expect(card?.detail == nil)
        #expect(card?.note == "New")
        #expect(HomeHeading(.object(["title": .string(" ")])) == nil)
        let heading = HomeHeading(
            .object(["title": .string(" Monday "), "from": .string(" "), "at": .number(60_000)]))
        #expect(heading?.title == "Monday")
        #expect(heading?.from == nil)
        #expect(heading?.at == Date(timeIntervalSince1970: 60))
    }

    @Test func devicesWithOneNameAreToldApart() {
        func device(_ id: String, _ name: String, at updatedAt: JSONValue) -> JSONValue {
            .object(["id": .string(id), "name": .string(name), "kind": .string("iphone"), "updatedAt": updatedAt])
        }
        let devices = [
            device("a", "iPhone", at: .number(1_000_000)), device("b", "iPhone", at: .null),
            device("c", "iPad", at: .null),
        ].compactMap(HomeDeviceEntry.init)
        let names = HomeDeviceEntry.distinct(devices).map(\.name)
        #expect(Set(names).count == 3)
        #expect(names.last == "iPad")
        #expect(names.allSatisfy { $0.hasPrefix("iP") })
        let twins = ["phone-aaaa", "phone-bbbb"].compactMap {
            HomeDeviceEntry(device($0, "iPhone", at: .number(1_000_000)))
        }
        #expect(HomeDeviceEntry.distinct(twins).map { String($0.name.suffix(6)) } == ["(aaaa)", "(bbbb)"])
    }
}

@Suite struct HomeArrivalsTests {
    private func page(_ rev: Int, _ cards: [JSONValue]) -> HomeDocument {
        HomeDocument(.object(["rev": .number(Double(rev)), "cards": .array(cards)]))
    }

    @Test func theCardsOfTheFirstPageFollowEachOtherIn() {
        var arrivals = HomeArrivals()
        arrivals.take(
            page(1, [HomeWire.card("b", column: "second"), HomeWire.card("a"), HomeWire.card("w", wide: true)]))
        #expect(arrivals.enter("w") == 0)
        #expect(arrivals.enter("a") == HomeArrivals.stagger)
        #expect(arrivals.enter("b") == HomeArrivals.stagger * 2)
        #expect(arrivals.enter("b") == nil, "A column that is drawn again has its cards")
    }

    @Test func aFullPageDoesNotKeepTheLastCardWaiting() {
        var arrivals = HomeArrivals()
        arrivals.take(page(1, (0..<12).map { HomeWire.card("card-\($0)") }))
        #expect(arrivals.enter("card-11") == HomeArrivals.stagger * Double(HomeArrivals.mostDelayed))
    }

    @Test func aCardThatIsFilledStaysAndOneThatIsEmptiedOrMovedComesInAgain() {
        var arrivals = HomeArrivals()
        arrivals.take(page(1, [HomeWire.card("a", pending: true), HomeWire.card("b")]))
        for id in ["a", "b"] { _ = arrivals.enter(id) }
        arrivals.take(page(2, [HomeWire.card("a"), HomeWire.card("b", pending: true)]))
        #expect(!arrivals.arrives("a"))
        #expect(arrivals.arrives("b"))
        #expect(arrivals.laid("a") == 0 && arrivals.laid("b") == 2)
        _ = arrivals.enter("b")
        arrivals.take(page(3, [HomeWire.card("a", column: "second"), HomeWire.card("b")]))
        #expect(arrivals.arrives("a") && !arrivals.arrives("b"))
    }
}

@Suite struct HomeTableTests {
    private func table(_ rows: [[String: JSONValue]]) throws -> UiNode {
        try #require(
            UiNode(
                .object([
                    "id": .string("table"), "type": .string("Table"), "complete": .bool(true),
                    "props": .object(["rows": .array(rows.map(JSONValue.object))]), "children": .array([]),
                    "fallback": .string(""),
                ])))
    }

    @Test func aPullRequestReadsAsItsNameAndOpensItsPage() throws {
        let rows: [[String: JSONValue]] = [
            [
                "number": .number(12), "title": .string("Faster checkout"), "state": .string("failed"),
                "resetsAt": .string("soon"), "url": .string("https://example.com/12"), "projectId": .string("shop"),
            ]
        ]
        let columns = HomeTableRules.columns(of: try table(rows), rows: rows)
        #expect(columns.map(\.title).sorted() == ["Number", "Resets at", "State", "Title"])
        #expect(HomeTableRules.widest(columns, rows: rows) == "title")
        #expect(HomeTableRules.link(of: rows[0]) == URL(string: "https://example.com/12"))
        let number = try #require(columns.first { $0.key == "number" })
        #expect(HomeTableRules.cell(rows[0], column: number) == .text("#12"))
        let state = try #require(columns.first { $0.key == "state" })
        #expect(state.kind == .tag && state.tones["failed"] == .danger)
    }

    @Test func theColumnWithTheMostToSayTakesTheRoom() throws {
        let rows: [[String: JSONValue]] = [["branch": .string("main"), "words": .string("A longer line")]]
        #expect(HomeTableRules.widest(HomeTableRules.columns(of: try table(rows), rows: rows), rows: rows) == "words")
        #expect(HomeTableRules.head(of: "ciState") == "CI state")
    }

    @Test func onlyAWebPageIsALink() {
        #expect(HomeTableRules.link(of: ["url": .string("ruimte://project")]) == nil)
        #expect(HomeTableRules.link(of: [:]) == nil)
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

    @Test func aStackThatRanEmptyStartsAtItsFirstCard() {
        var stack = HomeStack()
        stack.step(2, in: ["a", "b", "c"])
        stack.settle(in: [])
        #expect(stack.index(in: ["x", "y"]) == 0)
    }

    @Test func theCardsGoRound() {
        var stack = HomeStack()
        stack.step(-1, in: ["a", "b", "c"])
        #expect(stack.index(in: ["a", "b", "c"]) == 2)
        stack.step(1, in: ["a", "b", "c"])
        #expect(stack.index(in: ["a", "b", "c"]) == 0)
    }
}

@Suite struct HomeSectionTests {
    private func entry(_ id: String, title: String? = nil) -> ProjectViewEntry {
        ProjectViewEntry(
            target: ProjectViewTarget(machineID: "mac", projectID: "app", viewID: id, itemID: id),
            machineName: "MacBook Pro", projectName: "App", title: title ?? id, kind: "chat", iconName: "message-square"
        )
    }

    private static let now = Date(timeIntervalSince1970: 1_000_000)

    /// One that ended this many minutes before `now`.
    private func ended(_ id: String, _ minutes: Double, read: Double? = nil, unseen: Bool = false) -> ProjectViewEntry {
        func moment(_ minutes: Double) -> Double { (Self.now.timeIntervalSince1970 - minutes * 60) * 1000 }
        var entry = entry(id)
        entry.finishedAt = moment(minutes)
        entry.readAt = read.map(moment)
        entry.unseen = unseen
        return entry
    }

    private func finished(_ ended: [ProjectViewEntry]) -> [String] {
        var board = NowBoard()
        board.recentlyFinished = ended
        return HomeBoard(board, entries: [], at: Self.now) { _ in nil }.entries(in: .finished).map(\.title)
    }

    @Test func oneThatWasReadStaysAnHourAndAnUnreadOneUntilItIsRead() {
        let shown = finished([
            ended("watched", 59), ended("just-read", 300, read: 59), ended("read-long-ago", 300, read: 61),
            ended("older-machine", 61), ended("unread", 3000, unseen: true),
        ])
        #expect(shown == ["watched", "just-read", "unread"])
    }

    @Test func anUnreadOneStandsBeyondTheLastTen() {
        let read = (1...11).map { ended("read-\($0)", Double($0)) }
        let shown = finished(read + [ended("unread", 40, unseen: true)])
        #expect(shown == (1...10).map { "read-\($0)" } + ["unread"])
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

    private func task(_ title: String, of parent: String, child: String) -> AgentTask {
        AgentTask(
            id: child, projectId: "app", parentId: parent, childId: child, title: title, prompt: "", status: .open,
            result: nil, createdAt: 0, settledAt: nil, wake: .none)
    }

    /// The rules of `own-rows.ts`: a sub-agent has no row, and what it asks stands at the agent at the top.
    @Test func onlyRootAgentsHaveARowAndWhatASubagentAsksStandsAtItsRoot() {
        var board = NowBoard()
        board.needsYou = [entry("asks"), entry("alone")]
        board.working = [entry("lead"), entry("works"), entry("orphan")]
        let tasks = [
            "asks": task("Write the notes", of: "works", child: "asks"),
            "works": task("Release", of: "lead", child: "works"),
            "orphan": task("Clean up", of: "gone", child: "orphan"),
        ]
        let entries = ["lead", "works", "asks", "alone", "orphan"].map { entry($0) }
        let home = HomeBoard(board, entries: entries, at: Self.now) { tasks[$0.itemID] }
        #expect(home.needsYou.map(\.entry.title) == ["asks", "alone"])
        #expect(home.needsYou.map(\.root.title) == ["lead", "alone"])
        #expect(home.needsYou.map(\.asks) == ["Write the notes", nil])
        #expect(home.entries(in: .working).map(\.title) == ["lead", "orphan"], "One whose parent is gone is its own")
    }

    /// Sub-agents have no row, so however many of them finished last, they take no place of an agent that has one.
    @Test func theLastTenThatFinishedAreCountedAfterTheSubagentsWentOut() {
        var board = NowBoard()
        board.recentlyFinished = (1...12).map { ended("child-\($0)", 1) } + (1...11).map { ended("own-\($0)", 2) }
        let entries = board.recentlyFinished + [entry("lead")]
        let home = HomeBoard(board, entries: entries, at: Self.now) {
            $0.itemID.hasPrefix("child") ? task("Part", of: "lead", child: $0.itemID) : nil
        }
        #expect(home.entries(in: .finished).map(\.title) == (1...10).map { "own-\($0)" })
    }

    @Test func theLastAnswerOfAMachineThatIsAwaySaysNothingAboutNow() {
        var board = NowBoard()
        board.needsYou = [entry("asks")]
        board.working = [entry("works")]
        #expect(HomeBoard(board, entries: [], away: ["mac"], at: Self.now) { _ in nil }.isEmpty)
        #expect(!HomeBoard(board, entries: [], away: ["mini"], at: Self.now) { _ in nil }.isEmpty)
    }

    /// The first column moves its rows only for one that comes, goes or changes place.
    @Test func whatARowSaysIsNoNewOrder() {
        func rows(working: [ProjectViewEntry], finished: [ProjectViewEntry]) -> HomeOwnRows {
            var board = NowBoard()
            board.working = working
            board.recentlyFinished = finished
            return HomeOwnRows(board: HomeBoard(board, entries: [], at: Self.now) { _ in nil })
        }
        let renamed = entry("a", title: "Another name")
        let before = rows(working: [entry("a"), entry("b")], finished: [])
        let after = rows(working: [renamed, entry("b")], finished: [])
        #expect(after != before)
        #expect(after.order == before.order)
        #expect(rows(working: [entry("b"), entry("a")], finished: []).order != before.order)
        #expect(rows(working: [entry("b")], finished: [ended("a", 1)]).order != before.order)
    }
}

@Suite @MainActor struct HomeAnswerTests {
    private func exchange(_ json: String...) throws -> HomeExchange? {
        HomeExchange(
            items: try JSONDecoder().decode([ChatItem].self, from: Data("[\(json.joined(separator: ","))]".utf8)))
    }

    private let asked = #"{"kind":"user","id":"u","createdAt":1000,"turnId":"t","text":"Is the release out?"}"#
    private let again = #"{"kind":"user","id":"v","createdAt":9000,"turnId":"w","text":"Since when?"}"#
    private let failure =
        #"{"kind":"note","id":"n","createdAt":3000,"turnId":"t","level":"error","text":"The model is overloaded"}"#

    private func says(_ text: String, parent: String = "null") -> String {
        #"{"kind":"assistant","id":"a","createdAt":2000,"turnId":"t","text":"\#(text)","streaming":false,"parentToolUseId":\#(parent)}"#
    }

    private func calls(_ name: String, state: String = "done") -> String {
        #"{"kind":"tool","id":"c","createdAt":1500,"turnId":"t","toolUseId":"c","name":"\#(name)","input":{},"output":null,"parentToolUseId":null,"state":"\#(state)"}"#
    }

    private func answer() throws -> HomeAnswer {
        let defaults = try #require(UserDefaults(suiteName: "HomeAnswerTests.\(UUID().uuidString)"))
        return HomeAnswer(machineID: "mac", defaults: defaults)
    }

    @Test func anExchangeIsTheLastQuestionWithTheWordsOfItsOwnAgent() throws {
        #expect(try exchange(says("Hello")) == nil)
        let first = try #require(try exchange(asked, says("Read by a sub-agent", parent: #""tool""#)))
        #expect(first.question == "Is the release out?")
        #expect(!first.answered && !first.follows)
        let second = try #require(try exchange(asked, says("Yes."), again))
        #expect(second.id == "v" && second.follows && !second.answered)
    }

    @Test(arguments: ["mcp__ruimte__home_layout", "ruimte/home_fill", "home_card"])
    func aShortReplyAfterAWriteOnlySaysThePageChanged(tool: String) throws {
        #expect(try exchange(asked, calls(tool), says("Done."))?.changesPage == true)
        #expect(
            try exchange(asked, calls(tool), says(String(repeating: "word ", count: 80)))?.changesPage == false)
        #expect(try exchange(asked, calls("mcp__ruimte__home_read"), says("Two cards."))?.changesPage == false)
    }

    @Test func aRefusedLastWriteIsNoChangeOfThePage() throws {
        let refused = calls("ruimte/home_fill", state: "error")
        #expect(
            try exchange(asked, calls("ruimte/home_layout"), refused, says("Not possible."))?.changesPage == false)
        #expect(try exchange(asked, refused, calls("ruimte/home_fill"), says("Done."))?.changesPage == true)
    }

    @Test func anAnswerOpensWhereItsQuestionRanAndStaysUntilItIsClosed() throws {
        let answer = try answer()
        answer.see(try exchange(asked), working: true)
        #expect(answer.view == .working)
        answer.see(try exchange(asked, says("Let me look.")), working: true)
        #expect(answer.view == .working, "The start of a change says something as well")
        answer.see(try exchange(asked, says("Yes, since noon.")), working: false)
        #expect(answer.view == .open)
        answer.fold()
        #expect(answer.view == .folded)
        answer.open()
        #expect(answer.view == .open)
        answer.see(try exchange(asked, says("Yes, since noon."), again), working: true)
        #expect(answer.view == .open, "A follow-up waits where the answer stood")
        answer.close()
        answer.see(try exchange(asked, says("Yes, since noon."), again), working: false)
        #expect(answer.view == .none)
    }

    @Test func anAnswerThatDidNotRunHereWaitsAsALine() throws {
        let answer = try answer()
        answer.see(try exchange(asked, says("Yes.")), working: false)
        #expect(answer.view == .folded)
    }

    @Test func anAnswerThatCameWhileThePersonWasElsewhereWaitsAsALine() throws {
        let answer = try answer()
        answer.see(try exchange(asked), working: true)
        answer.leave()
        answer.see(try exchange(asked, says("Yes.")), working: false)
        #expect(answer.view == .folded)
    }

    @Test func aChangeOfThePageOpensNothing() throws {
        let answer = try answer()
        answer.see(try exchange(asked, calls("home_layout")), working: true)
        #expect(answer.view == .working)
        answer.see(try exchange(asked, calls("home_layout"), calls("home_fill"), says("Done.")), working: false)
        #expect(answer.view == .updated)
    }

    @Test func aPageThatWasOnlyLaidOutShowsWhatItsAgentSaid() throws {
        let answer = try answer()
        answer.see(try exchange(asked, calls("home_layout"), says("I cannot reach it.")), working: true)
        #expect(answer.view == .working)
        answer.see(try exchange(asked, calls("home_layout"), says("I cannot reach it.")), working: false)
        #expect(answer.view == .open)
    }

    @Test func aTurnThatFailedOpensWithItsError() throws {
        let answer = try answer()
        answer.see(try exchange(asked), working: true)
        answer.see(try exchange(asked, failure), working: false)
        #expect(answer.view == .open)
    }

    @Test func aClosedAnswerStaysAwayAfterARestart() throws {
        let defaults = try #require(UserDefaults(suiteName: "HomeAnswerTests.\(UUID().uuidString)"))
        let answer = HomeAnswer(machineID: "mac", defaults: defaults)
        answer.see(try exchange(asked, says("Yes.")), working: false)
        answer.close()
        let other = HomeAnswer(machineID: "mini", defaults: defaults)
        other.see(try exchange(again, says("Since noon.")), working: false)
        #expect(other.view == .folded)
        other.close()
        let next = HomeAnswer(machineID: "mac", defaults: defaults)
        next.see(try exchange(asked, says("Yes.")), working: false)
        #expect(next.view == .none, "Closing one on another machine leaves this one closed")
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

    private let answered: [JSONValue] = [
        ChatWire.item(["id": .string("asked"), "kind": .string("user"), "text": .string("Is it out?")]),
        ChatWire.item(["id": .string("said"), "kind": .string("assistant"), "text": .string("Yes.")]),
    ]

    /// The machine answers the attach of the chat, and Home reads what became of the last question.
    private func read(_ model: ChatModel, _ items: [JSONValue], queue: [JSONValue] = [], in store: HomeStore) {
        let info = ChatWire.info(["chatId": .string(model.chatID), "queue": .array(queue)])
        model.attached(.object(["info": info, "items": .array(items), "seq": .number(1)]), since: nil)
        store.kept.answer.see(HomeReading(model))
    }

    @Test func keepingTheAnswerTakesItsThreadToTheEnd() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let chatID = try #require(try await store.wake()?.chatID)
        let shown = ChatModel(client: machine, chatID: chatID, machineID: machineID)
        let other = ChatModel(client: machine, chatID: "other", machineID: machineID)
        read(other, answered, in: store)
        read(shown, answered, in: store)
        try await store.keepAnswer(in: shown)
        #expect(shown.presentation.latestRequest == 1)
        try await store.keepAnswer(in: other)
        #expect(other.presentation.latestRequest == 0)
        #expect(machine.payloads(.chatSend).count == 1, "The other chat is not the one of the answer")
    }

    private func scripted() async -> (ScriptedMachine, HomeStore) {
        let machine = ScriptedMachine([
            .homeWatch: { _ in HomeWire.state(chat: "home-chat", rev: 4, cards: []) },
            .homeStart: { _ in .object(["projectId": .string("chats"), "chatId": .string("home-chat")]) },
        ])
        machine.features = [.homeWatch]
        let store = HomeStore(client: machine, machineID: machineID, device: phone, choices: HomeChoices())
        store.start()
        await store.refresh()
        return (machine, store)
    }

    @Test func aDoubleTapKeepsTheAnswerOnce() async throws {
        let (machine, store) = await scripted()
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        read(model, answered, in: store)
        machine.hold(.chatSend)
        let first = Task { try await store.keepAnswer(in: model) }
        await machine.waitForRequest(.chatSend)
        let second = Task { try await store.keepAnswer(in: model) }
        await Task.yield()
        machine.release(.chatSend)
        try await first.value
        try await second.value
        #expect(machine.requests.filter { $0 == .chatSend }.count == 1)
        try await store.keepAnswer(in: model)
        #expect(machine.requests.filter { $0 == .chatSend }.count == 2, "A later tap is one of its own")
    }

    /// The model of a chat goes a while after Home did, and Home shows the answer it had until the next one read it.
    @Test func anAnswerIsNotKeptWhileItsChatIsNotRead() async throws {
        let (machine, store) = await scripted()
        defer { store.stop() }
        read(ChatModel(client: machine, chatID: "home-chat", machineID: machineID), answered, in: store)
        #expect(store.keepable)
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        store.kept.answer.see(HomeReading(model))
        #expect(!store.keepable)
        try await store.keepAnswer(in: model)
        try await store.keepAnswer(in: nil)
        #expect(!machine.requests.contains(.chatSend))

        read(model, answered, in: store)
        #expect(store.keepable)
        let started = machine.requests.filter { $0 == .homeStart }.count
        machine.hold(.homeStart)
        let keep = Task { try await store.keepAnswer(in: model) }
        await machine.waitForRequest(.homeStart, count: started + 1)
        model.stop()
        machine.release(.homeStart)
        try await keep.value
        #expect(!machine.requests.contains(.chatSend), "The chat went while the machine loaded it")
    }

    /// The machine puts it in the queue while the agent still runs a command and the person picked another model.
    @Test func anAnswerThatWaitsToBeKeptIsNotKeptTwice() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        read(model, answered, in: store)
        #expect(store.keepable)
        try await store.keepAnswer(in: model)
        let requestID = try #require(machine.payloads(.chatSend).first?["requestId"])
        let waiting: JSONValue = .object([
            "id": .string("queued"), "text": .string("Keep it"), "createdAt": .number(2), "requestId": requestID,
        ])
        read(model, answered, queue: [waiting], in: store)
        #expect(!store.keepable)
        try await store.keepAnswer(in: model)
        #expect(machine.payloads(.chatSend).count == 1)

        read(model, answered, in: store)
        #expect(store.keepable, "The person took it out of the queue")
        // The machine answers an id it knows with what it said before, and sends nothing.
        try await store.keepAnswer(in: model)
        let ids = machine.payloads(.chatSend).compactMap { $0["requestId"]?.stringValue }
        #expect(ids.count == 2 && Set(ids).count == 2)
        let similar = try #require(ids.last).replacingOccurrences(of: "asked", with: "asked-2")
        read(
            model, answered,
            queue: [
                .object([
                    "id": .string("q"), "text": .string("Keep it"), "createdAt": .number(2),
                    "requestId": .string(similar),
                ])
            ], in: store)
        #expect(store.keepable, "Another answer waits there")

        read(model, answered, queue: [waiting], in: store)
        let kept = [
            ChatWire.item(["id": .string("user-queued"), "kind": .string("user"), "text": .string("Keep it")]),
            ChatWire.item(["id": .string("done"), "kind": .string("assistant"), "text": .string("It is there.")]),
        ]
        read(model, answered + kept, in: store)
        #expect(store.keepable, "It went out, and what came of it is an answer of its own")
        try await store.keepAnswer(in: model)
        #expect(machine.payloads(.chatSend).last?["requestId"] != requestID)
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

    @Test func aPageWithOnlyCardsThisAppCannotReadIsNotTakenOverUnasked() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(rev: 3, cards: [.object(["id": .string("new-kind")])])
        let store = await store(machine)
        defer { store.stop() }
        #expect(store.document?.cards.isEmpty == true)
        await store.requestTake(from: try #require(store.state?.otherDevices.first))
        #expect(store.taking != nil)
        #expect(machine.payloads(.homeTake).isEmpty)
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

    @Test func aChatPutAwayIsLoadedAgainAndNoneIsMadeByIt() async throws {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        try await store.wake()
        #expect(machine.payloads(.homeStart).isEmpty, "A chat comes with the first question alone")
        machine.emit(.homeChanged, HomeWire.state(chat: "home-chat", rev: 5, cards: []))
        try await store.wake()
        #expect(machine.payloads(.homeStart) == [.object([:])])
    }

    @Test func wakingNamesTheChatThatCameInPlaceOfAGoneOneAndSaysWhyItCannot() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "gone", rev: 5, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        machine.state = HomeWire.state(chat: "home-chat", rev: 5, cards: [])
        #expect(try await store.wake()?.chatID == "home-chat")
        #expect(store.state?.chat?.chatID == "home-chat")
        machine.refusal = "scratch-unavailable"
        await #expect(throws: MachineClientError.self) { try await store.wake() }
    }

    /// The machine starts the chat for the device it knows on this link, so an unread page is read first.
    @Test func aQuestionWaitsForTheMachineToKnowTheDevice() async {
        let machine = HomeMachine()
        machine.watchFailure = MachineClientError.timeout("home.watch")
        let store = await store(machine)
        defer { store.stop() }
        store.draft = "Show the release"
        await store.ask()
        #expect(machine.payloads(.homePrepare).isEmpty)
        #expect(store.draft == "Show the release")
        #expect(store.problem != nil)
        machine.watchFailure = nil
        await store.ask()
        #expect(machine.payloads(.chatSend).count == 1)
    }

    @Test func aHomeTheMachineCannotReadSaysSo() async {
        let machine = HomeMachine()
        machine.watchFailure = MachineClientError.server(code: "home-unreadable", message: "home.json")
        let store = await store(machine)
        defer { store.stop() }
        #expect(store.unread)
        store.draft = "Show the release"
        await store.ask()
        #expect(store.problem == String(localized: "This machine could not read your Home."))
    }

    /// `home.changed` may overtake the answer it is newer than.
    @Test func anOlderAnswerDoesNotReplaceThePageThatCameMeanwhile() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.meanwhile[.homeWatch] = { [weak machine] in
            machine?.emit(.homeChanged, HomeWire.state(rev: 9, cards: [HomeWire.card("news")]))
        }
        await store.refresh()
        #expect(store.document?.cards.map(\.id) == ["news"])
        machine.meanwhile[.homeWatch] = nil
        await store.refresh()
        #expect(store.document?.rev == 4, "A machine that starts over is believed once nothing newer came by")
    }

    /// The rev stands still when only the devices or the chat change.
    @Test func anAnswerDoesNotTakeBackAChatThatCameMeanwhileAtTheSameRev() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        machine.meanwhile[.homeWatch] = { [weak machine] in
            machine?.emit(.homeChanged, HomeWire.state(chat: "new", rev: 4, cards: [HomeWire.card("release")]))
        }
        await store.refresh()
        #expect(store.state?.chat?.chatID == "new")
    }

    @Test func aMessageToTheConversationWaitsUntilTheMachineKnowsTheDevice() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        machine.watchFailure = MachineClientError.timeout("home.watch")
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        try await store.send(nil, in: model)
        #expect(machine.payloads(.homeStart).isEmpty && machine.payloads(.chatSend).isEmpty)
        #expect(model.draft == "Show the release")
        #expect(model.sendProblem != nil)
        machine.watchFailure = nil
        try await store.send(nil, in: model)
        #expect(machine.payloads(.chatSend).count == 1)
        #expect(model.draft.isEmpty)
    }

    @Test func aMessageToAChatThatWasReplacedStaysAndSaysSo() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "gone", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "gone", machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        await #expect(throws: DraftFailure.self) { try await store.send(nil, in: model) }
        #expect(machine.payloads(.chatSend).isEmpty)
        #expect(ChatDraftInbox.draft(machineID: machineID, chatID: "home-chat").text == "Show the release")
        #expect(model.draft.isEmpty)
        #expect(model.shownSendProblem == nil, "The line over the box says it already")
    }

    /// The box turns to the chat for the next question, which may hold a question of its own by then.
    @Test func aMessageWithAFileToAReplacedChatKeepsItInTheComposerTheBoxTurnsTo() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "gone", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "gone", machineID: machineID)
        model.connected = true
        await model.addAttachment(data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        model.draft += "Show the release"
        let next = ChatModel(client: machine, chatID: "home-next", machineID: machineID)
        next.draft = "Something else"
        machine.state = HomeWire.state(chat: "home-chat", next: "home-next", rev: 4, cards: [])
        await #expect(throws: DraftFailure.self) { try await store.send(nil, in: model) }
        #expect(!model.composition.hasContent)
        #expect(next.draft.contains("Show the release") && next.draft.hasSuffix("Something else"))
        #expect(try next.attachments.map { try Data(contentsOf: $0.url) } == [Data("a".utf8)])
        #expect(next.composition.pills.map(\.upload) == next.attachments.map(\.id))
    }

    /// The machine may have it, so a second press may not send it to the chat that took the place.
    @Test(arguments: [true, false], [nil, "home-next"])
    func aMessageThatMayHaveArrivedStaysHeldInTheChatThatTookThePlace(atBox: Bool, empty: String?) async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        machine.sendFailure = MachineClientError.timeout("chat.send")
        machine.meanwhile[.chatSend] = { [weak machine] in
            machine?.emit(.homeChanged, HomeWire.state(chat: "new", next: empty, rev: 5, cards: []))
        }
        await #expect {
            try await store.send(nil, in: model, atBox: atBox)
        } throws: {
            $0.localizedDescription == ChatModel.uncertainSendMessage
        }
        let taker = atBox ? empty ?? "new" : "new"
        let next = ChatModel(client: machine, chatID: taker, machineID: machineID)
        next.connected = true
        #expect(next.draft == "Show the release")
        #expect(next.shownSendProblem == ChatModel.uncertainSendMessage)
        #expect(next.sendUncertain && !next.canSend)
        #expect(!model.sendUncertain && model.composition.isEmpty)
    }

    /// The page of the new chat makes a model of its own while the files are still on their way to its draft.
    @Test func aFileThatMovesToTheNewChatReachesTheScreenThatOpensMeanwhile() async throws {
        let machine = HomeMachine()
        let from = ChatModel(client: machine, chatID: "gone", machineID: machineID)
        await from.addAttachment(data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        let move = from.composition.move(to: ChatDraftInbox.draft(machineID: machineID, chatID: "home-chat"))
        let screen = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        await move.value
        screen.draft += "Show the release"
        await screen.composition.flush()
        #expect(try screen.attachments.map { try Data(contentsOf: $0.url) } == [Data("a".utf8)])
        let saved = ChatComposition(machineID: machineID, chatID: "home-chat")
        #expect(saved.uploads.map(\.name) == ["a.txt"])
    }

    /// The box is behind the answer page, so what was typed on the page may not turn up there.
    @Test func aMessageFromTheAnswerPageGoesToTheChatThatTookThePlace() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "gone", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "gone", machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        machine.state = HomeWire.state(chat: "home-chat", rev: 4, cards: [])
        await #expect(throws: DraftFailure.self) { try await store.send(nil, in: model, atBox: false) }
        #expect(store.draft.isEmpty)
        #expect(ChatDraftInbox.draft(machineID: machineID, chatID: "home-chat").text == "Show the release")
        #expect(model.draft.isEmpty)
    }

    /// Blocks in the conversation read only on a link the machine knows the device on.
    @Test func aNewLinkIsNotReadyBeforeTheMachineKnowsTheDevice() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        #expect(store.ready)
        machine.setConnected(false)
        #expect(!store.ready)
        var early: Bool?
        machine.meanwhile[.homeWatch] = { early = store.ready }
        machine.setConnected(true)
        await store.refresh()
        #expect(early == false)
        #expect(store.ready)
    }

    @Test func aHomeThatStopsLetsTheMachineGoAndReadsNothingMore() async {
        let machine = HomeMachine()
        let told = NativeArrival()
        machine.meanwhile[.homeUnwatch] = { told.record() }
        let store = await store(machine)
        store.stop()
        #expect(!store.connected && !store.ready)
        await told.wait(for: 1)
        #expect(machine.payloads(.homeUnwatch) == [.object([:])])
    }

    /// The machine may have taken a press whose answer never came, and knows its repeat by the id.
    @Test func onlyAPressWithoutAnAnswerIsRepeatedUnderItsId() async throws {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        let card = try #require(store.document?.cards.first)
        let block = store.block(for: card)
        await block.update(card)
        block.model.setActive(visible: true, connected: true)
        defer { block.model.stop() }
        machine.chooseFailure = MachineClientError.timeout("home.choose")
        await block.model.choose(nodeID: "ship")
        machine.chooseFailure = MachineClientError.server(code: "stale-read", message: "stale")
        await block.model.choose(nodeID: "ship")
        machine.chooseFailure = nil
        await block.model.choose(nodeID: "ship")
        let ids = machine.payloads(.homeChoose).compactMap { $0["requestId"]?.stringValue }
        try #require(ids.count == 3)
        #expect(ids[0] == ids[1])
        #expect(ids[1] != ids[2], "A refused press sent nothing")
    }

    /// The place of a row in a live list says nothing about which row it is.
    @Test(arguments: [("core", true), ("docs", false)])
    func onlyAPressOnTheSameRowIsRepeatedUnderItsId(rowAfter: String, repeats: Bool) async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(rev: 4, cards: [HomeWire.list("pulls")])
        machine.reading = HomeWire.rows("core")
        let store = await store(machine)
        defer { store.stop() }
        let card = try #require(store.document?.cards.first)
        let block = store.block(for: card)
        await block.update(card)
        block.model.setActive(visible: true, connected: true)
        await block.model.refresh()
        while block.model.reading { await Task.yield() }
        machine.chooseFailure = MachineClientError.timeout("home.choose")
        machine.reading = HomeWire.rows(rowAfter)
        await block.model.choose(nodeID: "go:0")
        #expect(block.model.failed("go:0") == repeats, "What failed is marked only on the row that was pressed")
        machine.chooseFailure = nil
        await block.model.choose(nodeID: "go:0")
        #expect(block.model.chose("go:0"))
        let sent = machine.payloads(.homeChoose)
        try #require(sent.count == 2)
        #expect((sent[0]["requestId"] == sent[1]["requestId"]) == repeats)
    }

    @Test func aHomeThatStopsReadsNoCardAnymore() async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(rev: 4, cards: [HomeWire.list("pulls")])
        let store = await store(machine)
        let card = try #require(store.document?.cards.first)
        let block = store.block(for: card)
        await block.update(card)
        store.stop()
        await block.model.refresh()
        #expect(machine.payloads(.homeQuery).isEmpty)
        block.model.setActive(visible: true, connected: true)
        await block.model.refresh()
        while block.model.reading { await Task.yield() }
        #expect(!machine.payloads(.homeQuery).isEmpty)
        store.stop()
        let reads = machine.payloads(.homeQuery).count
        // A card that says something else reads at once, without waiting out the pause between two reads.
        await block.update(try #require(HomeCard(HomeWire.list("pulls", revision: "later"))))
        await block.model.refresh()
        #expect(machine.payloads(.homeQuery).count == reads)
    }

    @Test func aSuggestionJoinsWhatIsTyped() async {
        let store = await store(HomeMachine())
        defer { store.stop() }
        store.draft = "First this"
        store.suggest("Show the release")
        store.suggest("Show the release")
        #expect(store.draft == "First this\n\nShow the release")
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

    /// The machine loads the empty chat once per link, and a question that takes it asks for another.
    @Test func theChatForTheNextQuestionIsMadeOncePerLinkAndAfterEveryQuestion() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        #expect(store.prepared == nil)
        await store.keepNext()
        #expect(store.prepared != nil, "The box reads the chat again on it")
        #expect(machine.payloads(.homePrepare) == [.object([:])])
        machine.emit(.homeChanged, HomeWire.state(next: "home-next", rev: 4, cards: []))
        await store.keepNext()
        #expect(machine.payloads(.homePrepare).count == 1)
        machine.emit(.homeChanged, HomeWire.state(chat: "home-next", rev: 4, cards: []))
        await store.keepNext()
        #expect(machine.payloads(.homePrepare).count == 2)
        machine.setConnected(false)
        await store.keepNext()
        #expect(machine.payloads(.homePrepare).count == 2)
        machine.setConnected(true)
        await store.refresh()
        await store.keepNext()
        #expect(machine.payloads(.homePrepare).count == 3)
    }

    @Test func anotherAgentTakesAChatOfItsOwn() async {
        let machine = HomeMachine()
        let store = await store(machine)
        defer { store.stop() }
        await store.switchNext(to: "codex", model: "gpt-6.1")
        #expect(
            machine.payloads(.homePrepare) == [
                .object([
                    "provider": .string("codex"),
                    "selection": .object(["model": .string("gpt-6.1"), "options": .object([:])]),
                ])
            ])
        machine.refusal = "scratch-unavailable"
        await store.switchNext(to: "codex", model: "gpt-6.1")
        #expect(store.problem != nil)
    }

    @Test(arguments: [("home-next", "home-next"), ("home-chat", "home-next")])
    func aQuestionGoesToTheEmptyChatAlsoFromTheComposerOfTheOneBefore(composer: String, asked: String) async throws {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", next: "home-next", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: composer, machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        try await store.ask(nil, in: model)
        let sent = machine.payloads(.chatSend)
        #expect(sent.map { $0["chatId"] } == [.string(asked)])
        #expect(sent.first?["text"] == .string("Show the release"))
        #expect(model.draft.isEmpty && store.draft.isEmpty)
        #expect(model.sendProblem == nil)
    }

    /// The question goes to another chat by itself only while nothing was typed after it, which nobody sent.
    @Test func whatWasTypedAfterAQuestionIsNotSentAlong() async {
        let machine = HomeMachine()
        machine.state = HomeWire.state(chat: "home-chat", next: "home-next", rev: 4, cards: [])
        let store = await store(machine)
        defer { store.stop() }
        let model = ChatModel(client: machine, chatID: "home-chat", machineID: machineID)
        model.connected = true
        model.draft = "Show the release"
        machine.meanwhile[.homePrepare] = { model.draft = "And delete" }
        await #expect(throws: DraftFailure.self) { try await store.ask(nil, in: model) }
        #expect(machine.payloads(.chatSend).isEmpty)
        #expect(model.draft.contains("Show the release") && model.draft.contains("And delete"))
        #expect(model.shownSendProblem == nil, "The line over the box says it already")
    }

    /// The box goes to the chat for the next question, and what was typed meanwhile is meant for that one.
    @Test func whatWasTypedMovesToTheNextChatUnlessItMayHaveArrived() {
        let machine = HomeMachine()
        func chat(_ draft: String = "") -> ChatModel {
            let model = ChatModel(client: machine, chatID: UUID().uuidString, machineID: machineID)
            model.draft = draft
            return model
        }
        let (typed, empty) = (chat("Show the release"), chat())
        HomeBoxChats.carry(from: typed, to: empty)
        #expect(empty.draft == "Show the release" && typed.draft.isEmpty)
        let (uncertain, next) = (chat("Show the release"), chat())
        uncertain.sendUncertain = true
        HomeBoxChats.carry(from: uncertain, to: next)
        #expect(next.draft.isEmpty)
        let written = chat("Something else")
        HomeBoxChats.carry(from: empty, to: written)
        #expect(written.draft == "Something else")
    }

    @Test func whatMovesToTheNextChatKeepsItsFilesItsNamesAndItsQuotes() async throws {
        let machine = HomeMachine()
        let from = ChatModel(client: machine, chatID: UUID().uuidString, machineID: machineID).composition
        let to = ChatModel(client: machine, chatID: UUID().uuidString, machineID: machineID).composition
        let reference = ChatDraftReference(id: "notes", title: "Notes")
        from.take(
            DraftContent(
                text: "Is it out?\nYes\nSince when?\nNoon",
                quotes: [
                    DraftContentQuotesItem(
                        from: 0, to: 10, answer: .init(from: 11, to: 14), source: .init(itemId: "a")),
                    DraftContentQuotesItem(
                        from: 15, to: 26, answer: .init(from: 27, to: 31), source: .init(itemId: "b")),
                ]), rev: 1)
        from.skills = ["review"]
        from.references = [reference]
        from.selection = NSRange(location: 14, length: 0)
        let id = try #require(from.reserve("a.txt"))
        await from.finishImport(id, data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        let (text, pills, quotes) = (from.text, from.pills.map(\.location), from.quotes)

        from.move(to: to)
        for _ in 0..<200 where to.uploads.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        #expect(from.text.isEmpty && from.uploads.isEmpty)
        #expect(to.text == text)
        #expect(to.pills.map(\.location) == pills)
        #expect(to.pills.map(\.upload) == to.uploads.map(\.id))
        #expect(try to.uploads.map { try Data(contentsOf: $0.url) } == [Data("a".utf8)])
        #expect(quotes.count == 2 && to.quotes == quotes)
        #expect(to.skills == ["review"])
        #expect(to.references == [reference])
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
                .object(["chatId": .string("home-next"), "text": .string("Show the release")])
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
        #expect(store.state?.next?.chatID == "home-next")
        let kept = ChatDraftInbox.draft(machineID: machineID, chatID: "home-next")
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
        let model = ChatModel(client: machine, chatID: "home-next", machineID: machineID)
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

@Suite @MainActor struct HomeConversationTests {
    @MainActor private final class Seen {
        var host: UiHost?
        var opened: [String] = []
    }

    private struct Probe: View {
        let seen: Seen
        @Environment(\.uiHost) private var host

        var body: some View {
            Color.clear.onAppear { seen.host = host }
        }
    }

    /// Its chat stands in no project the app opens, so Home says where a link leads.
    @Test func aLinkInTheConversationOpensInTheProjectItStandsIn() async throws {
        let seen = Seen()
        let home = ChatHome(
            projectID: { "chats" }, openNode: { seen.opened = [$0, $1, $2] }, prepare: {}, send: { _, _ in },
            trouble: { nil })
        let context = ChatContentContext(
            client: HomeMachine(), chatID: "home-chat", cwd: "", connected: true, home: home)
        let window = UIWindow.showing(
            UIHostingController(rootView: Probe(seen: seen).modifier(ChatLinkRouting(context: context))))
        defer { window.close() }
        await displayFrames(2)
        let host = try #require(seen.host)
        let reading: JSONValue = .object([
            "state": .string("chip"), "projectId": .string("app"), "viewId": .string("board"),
            "target": .object(["type": .string("Node"), "id": .string("release")]),
        ])
        let destination = try #require(
            UiLinkDestination.parse(reading, projectID: host.projectID, nodesAnywhere: host.nodesAnywhere))
        let open = try #require(host.open)
        open(destination)
        #expect(seen.opened == ["app", "board", "release"])
    }

    @Test func theConversationHasNoForkNobodyCouldOpen() {
        let model = ChatModel(client: HomeMachine(), chatID: "home-chat", machineID: UUID().uuidString)
        #expect(model.presentation.forkable)
        model.presentation.home = ChatHome(
            projectID: { nil }, openNode: { _, _, _ in }, prepare: {}, send: { _, _ in }, trouble: { nil })
        #expect(!model.presentation.forkable)
        #expect(model.presentation.ownThread)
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

/// The prompt box as Home shows it over the columns.
@Suite(.serialized) @MainActor struct HomeTypingTests {
    @Test func aMachineWithoutHomePickedWhileTypingLeavesNothingOverTheColumns() async throws {
        let domain = "HomeTypingTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let sample: DesignAnswers = { request, payload in
            switch request {
            case .homeWatch: HomeWire.state(chat: "home-chat", next: "home-next", rev: 4, cards: [])
            case .homePrepare: .object(["projectId": .string("chats"), "chatId": .string("home-next")])
            default: DesignSample.macBook(request, payload)
            }
        }
        let design = DesignMachines(
            order: ["Current", "Older"], answers: ["Current": sample, "Older": sample], offline: [], older: ["Older"])
        defer { design.shutdown() }
        let home = HomeModel(defaults: defaults)
        defer { home.stop() }
        home.pick(design.machines[0].id, runtime: design.runtime)
        for _ in 0..<200 where home.store?.ready != true { await displayFrames() }
        #expect(home.store?.ready == true)
        let window = UIWindow.showing(
            UIHostingController(
                rootView: HomeBox(
                    runtime: design.runtime, now: NowModel(), scheduled: ScheduledModel(), home: home,
                    room: HomeBoxRoom(), turning: HomeTurning())))
        defer { window.close() }
        await displayFrames(3)
        home.typing = true
        await displayFrames(10)
        #expect(home.typing, "The box takes a question here")

        home.pick(design.machines[1].id, runtime: design.runtime)
        for _ in 0..<200 where home.store?.tooOld != true { await displayFrames() }
        #expect(home.store?.tooOld == true)
        await displayFrames(3)
        #expect(!home.typing)
    }
}

@Suite(.serialized) @MainActor struct HomeCoveredTests {
    @Observable final class Page {
        var covered = false
        var rows = HomeOwnRows()
    }

    private struct Reader: View {
        let now = NowModel()
        let scheduled = ScheduledModel()
        let projects: UnifiedProjects
        @Bindable var page: Page

        var body: some View {
            HomeOwnRowsReader(
                now: now, scheduled: scheduled, projects: projects, covered: { [page] in page.covered },
                rows: $page.rows)
        }
    }

    /// Under a chat Home draws nothing, and it says what changed meanwhile as soon as it shows.
    @Test func homeRestsUnderAnotherPageAndCatchesUpAtOnce() async throws {
        let domain = "HomeCoveredTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let machines = ["mac", "mini"].map {
            Machine(
                id: $0, name: $0, icon: nil, publicKey: String(repeating: "A", count: 43),
                brokerUrl: "wss://broker.test", lastSeenAt: nil)
        }
        for machine in machines {
            let summary = ProjectRowWire.summary("project-\(machine.id)", name: machine.name, opened: 1)
            defaults.set(try JSONValue.array([summary]).encoded(), forKey: "ruimte.ios.projects.\(machine.id)")
            defaults.set(machine.publicKey, forKey: "ruimte.ios.projects.\(machine.id).publicKey")
        }
        let projects = UnifiedProjects(defaults: defaults)
        projects.reconcile(machines: [machines[0]], contextID: "test", connect: nil)
        let page = Page()
        let window = UIWindow.showing(UIHostingController(rootView: Reader(projects: projects, page: page)))
        defer { window.close() }
        await displayFrames(5)
        #expect(page.rows.projects.map(\.summary.name) == ["mac"])

        page.covered = true
        await displayFrames(5)
        projects.reconcile(machines: machines, contextID: "test", connect: nil)
        await displayFrames(60)
        #expect(page.rows.projects.count == 1, "Nothing reads the rows while another page covers them")

        page.covered = false
        await displayFrames(3)
        #expect(page.rows.projects.count == 2)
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

    /// A notification may open the app before Home was read.
    @Test func theChatsOfHomeAreKnownAfterARestart() throws {
        try withDefaults { defaults in
            let state = try #require(
                HomeState(HomeWire.state(chat: "last", next: "next", leaving: ["before"], rev: 1, cards: [])))
            HomeChatMemory(defaults: defaults).keep(state, on: "mac")
            let memory = HomeChatMemory(defaults: defaults)
            #expect(memory.place(of: "last", on: "mac") == .box)
            #expect(memory.place(of: "next", on: "mac") == .box, "The question that takes it may end while away")
            #expect(memory.place(of: "before", on: "mac") == .needsYou)
            #expect(memory.place(of: "elsewhere", on: "mac") == nil)
            #expect(memory.place(of: "last", on: "mini") == nil)
            #expect(memory.chats(on: "mac").map(\.chatID) == ["last", "next", "before"])
            #expect(memory.chats(on: "mini").isEmpty)
            let agents = ["before": [HomeAskingWire.agent("helper", "Read the logs")]]
            #expect(memory.place(of: "helper", on: "mac", sources: .init(subagents: agents)) == .needsYou)
        }
    }

    @Test func theChatsAnEarlierVersionKeptAreReadToo() throws {
        try withDefaults { defaults in
            defaults.set(["mini": ["box": ["last"], "replaced": ["before"]]], forKey: "ruimte.ios.home.chats")
            #expect(HomeChatMemory(defaults: defaults).chats(on: "mini").map(\.chatID) == ["last", "before"])
        }
    }

    @Test func aFoldStaysAndTheOneOfACardThatWentIsForgotten() throws {
        try withDefaults { defaults in
            let folds = HomeFolds(defaults: defaults)
            folds.toggle(HomeSection.finished.rawValue)
            folds.toggle(HomeFolds.card("old", on: "mac"))
            folds.toggle(HomeFolds.card("release", on: "mac"))
            folds.toggle(HomeFolds.card("old", on: "mini"))
            folds.keep(cards: [HomeWire.card("release")].compactMap(HomeCard.init), on: "mac")
            let next = HomeFolds(defaults: defaults)
            #expect(next.holds(HomeSection.finished.rawValue))
            #expect(next.holds(HomeFolds.card("release", on: "mac")))
            #expect(!next.holds(HomeFolds.card("old", on: "mac")))
            #expect(next.holds(HomeFolds.card("old", on: "mini")), "The page of another machine says nothing about it")
        }
    }

    private func machine(_ id: String, broker: String = "wss://broker.test") -> Machine {
        Machine(
            id: id, name: id, icon: nil, publicKey: String(repeating: "A", count: 43), brokerUrl: broker,
            lastSeenAt: nil)
    }

    @Test func whatIsTypedStaysWithItsMachine() throws {
        try withDefaults { defaults in
            let mac = LoneMachine()
            defer { mac.connections.disconnectAll() }
            mac.runtime.machines = [machine("mac"), machine("mini")]
            let home = HomeModel(defaults: defaults)
            defer { home.stop() }
            home.pick("mac", runtime: mac.runtime)
            home.store?.draft = "Show the release"
            home.pick("mini", runtime: mac.runtime)
            #expect(home.store?.draft == "")
            home.pick("mac", runtime: mac.runtime)
            #expect(home.store?.draft == "Show the release")
        }
    }

    @Test func aNotificationPutsHomeOnTheMachineItCameFrom() async throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        mac.runtime.machines = [machine("mac"), machine("mini")]
        let domain = "HomeMemoryTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let home = HomeModel(defaults: defaults)
        defer { home.stop() }
        home.pick("mac", runtime: mac.runtime)
        let router = PhoneRouter()
        let window = UIWindow.showing(
            UIHostingController(
                rootView: Color.clear.modifier(
                    HomeKeeper(runtime: mac.runtime, home: home, machine: Bindable(router).homeMachine))))
        defer { window.close() }
        await displayFrames(2)
        router.open(
            NotificationDestination(machineID: "mini", nodeID: "chat", target: "chat"), waits: false, onHome: .box)
        await displayFrames(2)
        #expect(home.machineID == "mini")
        #expect(router.homeMachine == nil)
    }

    @Test func aMachineWithANewLinkGivesHomeItsNewSession() async throws {
        let mac = LoneMachine()
        defer { mac.connections.disconnectAll() }
        mac.runtime.applyMachineList(MachineListResult(machines: [machine("mac")]))
        let domain = "HomeMemoryTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: domain))
        defer { defaults.removePersistentDomain(forName: domain) }
        let home = HomeModel(defaults: defaults)
        let window = UIWindow.showing(
            UIHostingController(
                rootView: Color.clear.modifier(HomeKeeper(runtime: mac.runtime, home: home, asked: 0))))
        defer { window.close() }
        await displayFrames(2)
        let first = try #require(home.session)
        mac.runtime.applyMachineList(
            MachineListResult(machines: [machine("mac", broker: "wss://other.test")]))
        await displayFrames(2)
        #expect(home.session !== first)
        #expect(home.session === mac.runtime.session(machineID: "mac"))
    }
}

/// What a machine with a Home sends, as `packages/contracts/src/home.ts` has it.
enum HomeWire {
    static func card(
        _ id: String, column: String = "first", wide: Bool = false, pending: Bool = false, revision: String = "block"
    ) -> JSONValue {
        .object([
            "id": .string(id), "pending": .bool(pending), "column": .string(column), "wide": .bool(wide),
            "title": .string(id.capitalized),
            "revision": .string("\(id)-1"),
            "block": .object([
                "id": .string(id), "catalogVersion": .number(1), "complete": .bool(true), "revision": .string(revision),
                "nodes": .array([]), "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]),
                "fallback": .string(id), "start": .number(0), "end": .number(1),
            ]),
        ])
    }

    /// A card with one choice in a list, which stands for whichever row `rows` puts there.
    static func list(_ id: String, revision: String = "block") -> JSONValue {
        func reference(_ name: String, _ key: String) -> JSONValue {
            .object([
                "kind": .string("member"),
                "object": .object(["kind": .string("reference"), "name": .string(name)]),
                "key": .object(["kind": .string("literal"), "value": .string(key)]),
            ])
        }
        func node(
            _ id: String, _ type: String, props: [String: JSONValue] = [:], expressions: [String: JSONValue] = [:],
            _ children: [JSONValue] = []
        ) -> JSONValue {
            .object([
                "id": .string(id), "type": .string(type), "props": .object(props),
                "expressions": .object(expressions), "bindings": .object([:]), "children": .array(children),
                "complete": .bool(true), "fallback": .string(""), "start": .number(0), "end": .number(1),
            ])
        }
        let words = node("words", "$text", expressions: ["text": reference("row", "name")])
        let each = node(
            "each", "Each", props: ["as": .string("row")], expressions: ["items": reference("$status", "rows")],
            [node("go", "Choice", [words])])
        guard case .object(var card) = card(id, revision: revision), case .object(var block)? = card["block"] else {
            return .null
        }
        block["queries"] = .object(["$status": .object(["source": .string("git.status"), "args": .object([:])])])
        block["nodes"] = .array([node("choices", "Choices", [each])])
        card["block"] = .object(block)
        return .object(card)
    }

    static func rows(_ name: String) -> JSONValue {
        .object([
            "state": .string("fresh"), "readId": .string("read-\(name)"), "readAt": .number(1),
            "value": .object(["rows": .array([.object(["name": .string(name)])])]),
        ])
    }

    static func state(
        device: String = "phone", chat: String? = nil, next: String? = nil, leaving: [String]? = nil, rev: Int,
        heading: JSONValue = .null,
        cards: [JSONValue]
    ) -> JSONValue {
        func entry(_ id: String, _ name: String, _ kind: String) -> JSONValue {
            .object([
                "id": .string(id), "name": .string(name), "kind": .string(kind),
                "updatedAt": id == device && rev == 0 ? .null : .number(1),
            ])
        }
        func home(_ id: String?) -> JSONValue {
            id.map { .object(["projectId": .string("chats"), "chatId": .string($0)]) } ?? .null
        }
        var state: [String: JSONValue] = [
            "deviceId": .string(device), "chat": home(chat), "next": home(next),
            "document": .object([
                "rev": .number(Double(rev)), "updatedAt": rev == 0 ? .null : .number(1), "heading": heading,
                "cards": .array(cards),
            ]),
            "devices": .array([
                entry("phone", "Ruimte on iPhone", "iphone"), entry("mac", "MacBook Pro", "desktop"),
                entry("tablet", "Ruimte on iPad", "ipad"),
            ]),
        ]
        if let leaving { state["leaving"] = .array(leaving.map(home)) }
        return .object(state)
    }
}

/// A machine with a Home, which says what it answers as a connected `MachineClient` does.
@MainActor private final class HomeMachine: MachineEvents, MachineRequesting, MachineFeatures {
    var state = HomeWire.state(rev: 4, cards: [HomeWire.card("release")])
    /// The code `home.take`, `home.start` and `home.prepare` are refused with.
    var refusal: String?
    /// What `chat.send` fails with, and every read of the page after it.
    var sendFailure: MachineClientError?
    var watchFailure: MachineClientError?
    var chooseFailure: MachineClientError?
    /// What a card reads.
    var reading: JSONValue = .object([:])
    /// What happens while the answer to a request is on its way.
    var meanwhile: [WireRequest: @MainActor () -> Void] = [:]
    private(set) var sent: [(type: WireRequest, payload: JSONValue)] = []
    private let answersHome: Bool

    init(answersHome: Bool = true) { self.answersHome = answersHome }

    func answers(_ type: WireRequest) -> Bool { answersHome }

    func payloads(_ type: WireRequest) -> [JSONValue] { sent.filter { $0.type == type }.map(\.payload) }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        meanwhile[type]?()
        if type == .homeWatch, let watchFailure { throw watchFailure }
        if type == .homeChoose, let chooseFailure { throw chooseFailure }
        if let refusal, type == .homeTake || type == .homeStart || type == .homePrepare {
            throw MachineClientError.server(code: refusal, message: refusal)
        }
        if let sendFailure, type == .chatSend || type == .homeWatch { throw sendFailure }
        switch type {
        case .homeWatch: return state
        case .homeQuery: return reading
        case .homeTake: return HomeWire.state(rev: 6, cards: [HomeWire.card("taken")])
        case .homeStart: return .object(["projectId": .string("chats"), "chatId": .string("home-chat")])
        case .homePrepare: return .object(["projectId": .string("chats"), "chatId": .string("home-next")])
        default: return .object([:])
        }
    }
}
