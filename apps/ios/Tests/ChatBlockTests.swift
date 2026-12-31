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

    func testABlockThatLeftTheScreenReadsNothingWhenTheConnectionComesBack() async throws {
        let block = block([stat], live: true)
        let machine = ScriptedMachine()
        let model = UiBlockModel(
            chatID: "chat", itemID: "item", block: block, readInterval: .zero, pollInterval: nil,
            request: machine.request)
        await model.update(block: block)
        func view(connected: Bool) -> some View {
            UiBlockView(model: model, localKey: "off-screen").environment(\.uiHost, UiHost(connected: connected))
                .environment(\.scenePhase, .active)
        }
        let host = UIHostingController(rootView: view(connected: true))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 300))
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery])

        window.rootViewController = UIViewController()
        await displayFrames(4)
        host.rootView = view(connected: false)
        host.view.layoutIfNeeded()
        await displayFrames(4)
        host.rootView = view(connected: true)
        host.view.layoutIfNeeded()
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery])

        window.rootViewController = host
        await displayFrames(4)
        await model.refresh()
        XCTAssertEqual(machine.requests, [.uiQuery, .uiQuery])
        window.close()
        model.stop()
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
        XCTAssertEqual(bare, 160, accuracy: 0.5)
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
