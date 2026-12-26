import Foundation
import RuimteIntelligentUI
import RuimtePulsar
import SwiftUI
import Testing
import UIKit

@testable import Ruimte

/// Renders parts of a chat's thread to PNG files for review against the desktop. Runs only when
/// `RUIMTE_CHAT_SNAPSHOTS` names a folder (`TEST_RUNNER_RUIMTE_CHAT_SNAPSHOTS` through `xcodebuild`), since it waits on
/// web views and layout.
@Suite(.serialized) @MainActor struct ChatTimelineSnapshots {
    private nonisolated static let folder = ProcessInfo.processInfo.environment["RUIMTE_CHAT_SNAPSHOTS"]

    private static let diagrams = [
        "flowchart LR\n  Phone[iPhone] -->|offer| Broker\n  Broker --> Machine\n  Machine -->|answer| Phone",
        "sequenceDiagram\n  participant P as Phone\n  participant M as Machine\n  P->>M: chat.attach\n  M-->>P: snapshot\n  M-)P: chat.event",
        "graph TD\n  A-->",
    ]

    @Test(.enabled(if: folder != nil)) func toolGroups() async throws {
        let client = ScriptedMachine()
        let presentation = ChatPresentation()
        let states = [["running"], ["done", "running", "done"], ["done", "done"], ["done", "error"]]
        let entries = states.enumerated().map { index, states in
            let records = states.enumerated().map { offset, state in
                ChatItemState(
                    ChatWire.item([
                        "id": .string("call-\(index)-\(offset)"), "kind": .string("tool"),
                        "name": .string("Bash"), "state": .string(state),
                        "input": .object(["command": .string("bun test")]),
                    ]).chatItem)
            }
            return ChatTimelineEntry(id: "tools-\(index)", kind: .tools, items: records)
        }
        for dark in [false, true] {
            let view = VStack(alignment: .leading, spacing: 20) {
                ForEach(entries) { entry in
                    ChatEntryView(entry: entry, presentation: presentation, client: client, chatID: "snapshot")
                }
                Spacer()
            }
            .padding(20)
            try await Self.render(view, name: "tool-groups-\(dark ? "dark" : "light")", dark: dark)
        }
    }

    @Test(.enabled(if: folder != nil)) func mermaidFences() async throws {
        let reply =
            "The connection goes through three steps:\n\n"
            + Self.diagrams.map { "```mermaid\n\($0)\n```" }.joined(separator: "\n\nAnd then:\n\n")
        let keys = Self.diagrams.map { MermaidLayout.Key(source: $0, font: MermaidFont(size: 15)) }
        for dark in [false, true] {
            try await Self.render(
                ScrollView { MarkdownMessage(text: reply).padding(16) }, name: "mermaid-\(dark ? "dark" : "light")",
                dark: dark
            ) { keys.allSatisfy { MermaidLayout.shared.cached($0) != nil } }
        }
    }

    private static func text(_ id: String, _ words: String) -> JSONValue {
        UiWire.node(id, "$text", ["text": .string(words)])
    }

    private static func block(_ id: String, _ nodes: [JSONValue]) -> JSONValue {
        .object([
            "id": .string(id), "catalogVersion": .number(1), "start": .number(0), "end": .number(1),
            "complete": .bool(true), "defaults": .object([:]), "queries": .object([:]), "revision": .string("r"),
            "diagnostics": .array([]), "fallback": .string(""), "nodes": .array(nodes),
        ])
    }

    private static let blocks: [JSONValue] = [
        block(
            "release",
            [
                UiWire.node(
                    "s", "Summary", ["tone": .string("success"), "badge": .string("3 of 4 checks passed")],
                    [text("s1", "Release 0.24 is ready to tag")]),
                UiWire.node(
                    "c", "Callout", ["tone": .string("warning"), "title": .string("One check is flaky")],
                    [text("c1", "The Linux shard timed out once on the packaged daemon.")]),
                UiWire.node(
                    "steps", "Steps", [:],
                    [
                        UiWire.node(
                            "st1", "Step", ["state": .string("done"), "detail": .string("2m 10s")],
                            [text("t1", "Typecheck")]),
                        UiWire.node(
                            "st2", "Step", ["state": .string("running")], [text("t2", "Unit tests on two shards")]),
                        UiWire.node("st3", "Step", ["state": .string("pending")], [text("t3", "Packaged daemon")]),
                    ]),
                UiWire.node(
                    "choices", "Choices", [:],
                    [
                        UiWire.node(
                            "ch1", "Choice", ["primary": .bool(true), "context": .string("Tag v0.24.0 now")],
                            [text("l1", "Tag the release")]),
                        UiWire.node(
                            "ch2", "Choice", ["context": .string("Run the shard again first")], [text("l2", "Wait")]),
                    ]),
            ]),
        block(
            "numbers",
            [
                UiWire.node(
                    "stats", "Stats", [:],
                    [
                        UiWire.node(
                            "a", "Stat", ["label": .string("Tests"), "value": .number(4812), "previous": .number(4700)]),
                        UiWire.node(
                            "b", "Stat", ["label": .string("Duration"), "value": .number(312), "unit": .string("s")]),
                    ]),
                UiWire.node(
                    "timeline", "Timeline", [:],
                    [
                        UiWire.node(
                            "e1", "Event",
                            [
                                "at": .string("2026-10-26T09:12:00Z"), "tone": .string("info"),
                                "detail": .string("main"),
                            ], [text("e1t", "Pushed")]),
                        UiWire.node(
                            "e2", "Event", ["at": .string("2026-10-26T09:30:00Z"), "tone": .string("success")],
                            [text("e2t", "CI green")]),
                    ]),
                UiWire.node(
                    "sections", "Sections", [:],
                    [
                        UiWire.node(
                            "sec", "Section", ["title": .string("What changed")],
                            [
                                text("sx", "Two fixes and one feature."),
                                UiWire.node(
                                    "list", "EntityList", [:],
                                    [
                                        UiWire.node(
                                            "en1", "Entry", ["label": .string("Commits")], [text("en1t", "14")]),
                                        UiWire.node("en2", "Entry", ["label": .string("Authors")], [text("en2t", "2")]),
                                    ]),
                            ])
                    ]),
            ]),
    ]

    @Test(.enabled(if: folder != nil)) func intelligentUIBlocks() async throws {
        var models: [UiBlockModel] = []
        for block in Self.blocks {
            let model = UiBlockModel(chatID: "snapshot", itemID: "item", block: block) { _, _ in
                throw CancellationError()
            }
            await model.update(block: block)
            models.append(model)
        }
        defer { models.forEach { $0.stop() } }
        for dark in [false, true] {
            let view = ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Here is where the release stands.")
                    ForEach(Array(models.enumerated()), id: \.offset) { index, model in
                        UiBlockView(model: model, localKey: "snapshot-\(index)")
                    }
                }
                .padding(.horizontal, 20)
                .environment(\.uiBandBleed, 20)
            }
            try await Self.render(
                view, name: "ui-blocks-\(dark ? "dark" : "light")", dark: dark, size: CGSize(width: 402, height: 1400))
        }
    }

    static func render(
        _ view: some View, name: String, dark: Bool, size: CGSize = CGSize(width: 402, height: 874),
        until ready: () -> Bool = { true }
    ) async throws {
        let host = UIHostingController(rootView: view.background(MobileStyle.surface).tint(MobileStyle.accent))
        host.overrideUserInterfaceStyle = dark ? .dark : .light
        let window = UIWindow.showing(host, size: size)
        defer { window.close() }
        for _ in 0..<100 where !ready() {
            try await Task.sleep(for: .milliseconds(50))
        }
        // The web views of the drawings load their pages once the layout settled.
        try await Task.sleep(for: .milliseconds(1_200))
        try window.save(to: Self.folder, name: name)
    }
}
