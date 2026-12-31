import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

/// The blocks of a reply and the header of a turn, as they are drawn.
@MainActor final class ChatBlockTests: XCTestCase {
    private func block(_ nodes: [JSONValue], live: Bool = false) -> JSONValue {
        .object([
            "id": .string("block"), "catalogVersion": .number(1), "start": .number(0), "end": .number(4),
            "complete": .bool(true), "defaults": .object([:]), "diagnostics": .array([]), "fallback": .string("Card"),
            "revision": .string("r"), "nodes": .array(nodes),
            "queries": .object(
                live
                    ? ["$status": .object(["source": .string("git.status"), "args": .object([:])])] : [:]),
        ])
    }

    private var stat: JSONValue {
        UiWire.node("stat", "Stat", ["label": .string("Files"), "value": .number(2)])
    }

    private func height(_ view: some View, width: CGFloat = 340) -> CGFloat {
        UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: width, height: 10_000)).height
    }

    func testABlockInARowThatScrolledAwayReadsNothingUntilItIsBack() async throws {
        let block = block([stat], live: true)
        let machine = ScriptedMachine()
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil,
            request: machine.request)
        await model.update(block: block)
        let place = BlockPlace()
        let window = UIWindow.showing(
            UIHostingController(rootView: PlacedBlock(model: model, place: place)),
            size: CGSize(width: 390, height: 300))
        defer {
            window.close()
            model.stop()
        }
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery])

        place.away = true
        await displayFrames(4)
        await model.refresh()
        for connected in [false, true] {
            place.connected = connected
            await displayFrames(4)
        }
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery])

        place.away = false
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery, .uiQuery])
    }

    /// Two windows or a sheet over the chat draw one block from one model.
    func testABlockReadsOnWhileAnotherPlaceShowsIt() async throws {
        let block = block([stat], live: true)
        let machine = ScriptedMachine()
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil,
            request: machine.request)
        await model.update(block: block)
        let away = BlockPlace()
        let hosts = [BlockPlace(), away, BlockPlace()].map {
            UIHostingController(rootView: AnyView(PlacedBlock(model: model, place: $0)))
        }
        let windows = hosts.map { UIWindow.showing($0, size: CGSize(width: 390, height: 300)) }
        defer {
            for window in windows { window.close() }
            model.stop()
        }
        await displayFrames(4)
        away.away = true
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery], "One scrolled it away")
        hosts[2].rootView = AnyView(EmptyView())
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery, .uiQuery], "One closed")
        hosts[0].rootView = AnyView(EmptyView())
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery, .uiQuery], "None shows it")
    }

    func testARowScrolledAwayInOneTimelineStandsInTheOther() async throws {
        let presentation = ChatPresentation()
        let words = String(repeating: "The queue holds one entry per file. ", count: 12)
        presentation.replace(
            (0..<30).map {
                ChatWire.item("reply-\($0)", "assistant", at: Double($0), ["text": .string(words)]).chatItem
            }, info: nil)
        let hosts = (0..<2).map { _ in
            UIHostingController(
                rootView: ChatTimeline(presentation: presentation, client: ScriptedMachine(), chatID: "chat"))
        }
        let windows = hosts.map { UIWindow.showing($0, size: CGSize(width: 390, height: 700)) }
        defer { for window in windows { window.close() } }
        await displayFrames(20)
        let last = try XCTUnwrap(presentation.entries.last?.items.first)
        XCTAssertEqual(last.shownIn.count, 2)
        let list = try XCTUnwrap(hosts[0].view.descendant(of: ChatTimelineCollection.self))
        list.beginUserScroll()
        list.contentOffset.y = 0
        list.finishUserScroll()
        await displayFrames(10)
        XCTAssertEqual(last.shownIn.count, 1)
        XCTAssertFalse(last.pacer.isAway)
    }

    /// The list keeps the cell of a row that scrolled away, so nothing in it disappears.
    func testTheTimelineTellsAReplyThatItsRowScrolledAway() async throws {
        let presentation = ChatPresentation()
        let words = String(repeating: "The queue holds one entry per file. ", count: 12)
        presentation.replace(
            (0..<30).map {
                ChatWire.item("reply-\($0)", "assistant", at: Double($0), ["text": .string(words)]).chatItem
            }, info: nil)
        let host = UIHostingController(
            rootView: ChatTimeline(presentation: presentation, client: ScriptedMachine(), chatID: "chat"))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
        defer { window.close() }
        await displayFrames(20)
        let list = try XCTUnwrap(host.view.descendant(of: ChatTimelineCollection.self))
        let last = try XCTUnwrap(presentation.entries.last?.items.first)
        XCTAssertFalse(last.shownIn.isEmpty)
        for (offset, away) in [(0, true), (list.contentSize.height - 700, false)] {
            list.beginUserScroll()
            list.contentOffset.y = offset
            list.finishUserScroll()
            await displayFrames(10)
            XCTAssertEqual(last.shownIn.isEmpty, away)
        }
    }

    /// UIKit builds cells ahead when it sees fit, so this asks the rows themselves.
    func testARowThatOnlyHasACellIsAwayAndOneThatIsBuiltAgainInSightIsNot() {
        let reply = ChatItemState(ChatWire.item("reply", "assistant", at: 1).chatItem)
        reply.begin(now: 0)
        let entry = ChatTimelineEntry(id: "reply", kind: .message, items: [reply])
        var rows = ChatShownRows()
        rows.build(entry)
        XCTAssertFalse(reply.shownIn.contains(rows.timeline))
        XCTAssertTrue(reply.pacer.isFresh, "It is still to be written")
        rows.enter(entry)
        XCTAssertTrue(reply.shownIn.contains(rows.timeline))
        rows.build(entry)
        XCTAssertTrue(reply.shownIn.contains(rows.timeline))
        rows.leave(entry.id)
        XCTAssertFalse(reply.shownIn.contains(rows.timeline))
        rows.build(entry)
        XCTAssertFalse(reply.shownIn.contains(rows.timeline))
    }

    func testAReplyThatIsBuiltAgainInSightIsNotAway() async throws {
        let presentation = ChatPresentation()
        presentation.replace([ChatWire.item("reply", "assistant", at: 1).chatItem], info: nil)
        let host = UIHostingController(
            rootView: ChatTimeline(presentation: presentation, client: ScriptedMachine(), chatID: "chat"))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
        defer { window.close() }
        for words in ["Three files.", "Done."] {
            await displayFrames(10)
            XCTAssertEqual(presentation.entries.last?.items.first?.shownIn.isEmpty, false)
            presentation.replace(
                [ChatWire.item("reply", "assistant", at: 1, ["text": .string(words)]).chatItem], info: nil)
        }
        await displayFrames(10)
        XCTAssertEqual(presentation.entries.last?.items.first?.shownIn.isEmpty, false)
    }

    func testAReplyThatIsFoldedAwayInSightIsAway() async throws {
        let presentation = ChatPresentation()
        presentation.replace(
            [
                ChatWire.item("ask", "user", turn: "turn", at: 1, ["text": .string("Check it.")]),
                ChatWire.item("turn", "turn", turn: "turn", at: 2, ["state": .string("done"), "endedAt": .number(9)]),
                ChatWire.item("card", "assistant", turn: "turn", at: 3, ["text": .string("Two files.")]),
                ChatWire.item("read", "tool", turn: "turn", at: 4, [:]),
                ChatWire.item("answer", "assistant", turn: "turn", at: 5, ["text": .string("Done.")]),
            ].map(\.chatItem), info: nil)
        presentation.toggleTurn("turn")
        let card = try XCTUnwrap(presentation.entries.first { $0.id == "card" }?.items.first)
        let host = UIHostingController(
            rootView: ChatTimeline(presentation: presentation, client: ScriptedMachine(), chatID: "chat"))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
        defer { window.close() }
        await displayFrames(20)
        for away in [false, true, false] {
            XCTAssertEqual(card.shownIn.isEmpty, away)
            presentation.toggleTurn("turn")
            await displayFrames(20)
        }
    }

    /// A chat that opens on the model another screen kept starts on one of its own for a moment.
    func testTheTimelineFollowsTheBlocksOfTheChatItGets() async throws {
        let card = block([UiWire.node("diff", "Diff", ["path": .string("a.swift"), "open": .bool(true)])])
        let machines = [ScriptedMachine(), ScriptedMachine()]
        machines[0].features = [.uiDiff]
        let models = machines.map { ChatUiModels(scopeID: "machine", chatID: "chat", client: $0) }
        let presentations = machines.map { _ in
            let presentation = ChatPresentation()
            presentation.replace(
                [
                    ChatWire.item(
                        "reply", "assistant", at: 1, ["text": .string("Card"), "ui": .array([card])]
                    ).chatItem
                ], info: nil)
            presentation.setConnected(true)
            return presentation
        }
        func timeline(_ index: Int) -> ChatTimeline {
            ChatTimeline(
                presentation: presentations[index], client: machines[0], chatID: "chat", uiModels: models[index])
        }
        let host = UIHostingController(rootView: timeline(0))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
        defer { window.close() }
        for _ in 0..<60 where !machines[0].requests.contains(.uiDiff) { await displayFrames(1) }
        XCTAssertTrue(machines[0].requests.contains(.uiDiff))
        host.rootView = timeline(1)
        for _ in 0..<60 where !machines[1].requests.contains(.uiDiff) { await displayFrames(1) }
        XCTAssertTrue(machines[1].requests.contains(.uiDiff))
    }

    func testAChartWithoutATitleOrLegendIsAsTallAsItsPlot() async throws {
        func chart(_ props: [String: JSONValue]) async -> CGFloat {
            let data: JSONValue = .array([.object(["label": .string("Mon"), "runs": .number(4)])])
            let node = UiWire.node(
                "chart", "Chart", ["kind": .string("bar"), "data": data].merging(props) { $1 })
            let block = block([node])
            let model = UiBlockModel(chatID: "chat", itemID: "item", block: block) { _, _ in .null }
            await model.update(block: block)
            let context = UiRenderContext(
                model: model, local: UiBlockLocal(), host: UiHost(), written: [], layout: UiBlockLayout([]),
                catalogVersion: 1)
            return height(
                UiChartView(node: UiNode.list(model.nodes)[0], context: context)
                    .environment(\.dynamicTypeSize, .large))
        }
        let bare = await chart([:])
        let titled = await chart(["title": .string("Runs")])
        let lying = await chart(["kind": .string("hbar")])
        XCTAssertEqual(bare, 160 + 6, accuracy: 0.5, "The top value stands half over the plot")
        XCTAssertEqual(lying, 28 + 20, accuracy: 0.5)
        XCTAssertGreaterThan(titled, bare + 10)
    }

    func testTheHeaderOfATurnWithoutStepsIsOneLineAtEverySize() {
        let turn = ChatWire.item(
            "turn", "turn", turn: "turn", at: 1_000, ["state": .string("done"), "endedAt": .number(81_000)])
        let presentation = ChatPresentation()
        let entry = ChatTimelineEntry(id: "fold", kind: .turnFold, items: [ChatItemState(turn.chatItem)])
        for size in [DynamicTypeSize.large, .accessibility1, .accessibility5] {
            let line = height(Text(verbatim: "Worked").font(.footnote).environment(\.dynamicTypeSize, size))
            let header = height(
                ChatTurnFoldRow(entry: entry, presentation: presentation).environment(\.dynamicTypeSize, size),
                width: 100)
            XCTAssertEqual(header, max(line, ChatLineMetrics.height) + 8, accuracy: 1, "\(size)")
        }
    }
}

/// Where a block stands: in a row on screen or one that scrolled away, and on which connection.
@MainActor @Observable private final class BlockPlace {
    var connected = true
    var away = false
}

private struct PlacedBlock: View {
    let model: UiBlockModel
    let place: BlockPlace

    var body: some View {
        UiBlockView(model: model, localKey: "off-screen")
            .environment(\.uiHost, UiHost(connected: place.connected))
            .environment(\.chatRowIsAway, place.away)
            .environment(\.scenePhase, .active)
    }
}
