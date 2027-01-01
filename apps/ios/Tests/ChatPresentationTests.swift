import RuimtePulsar
import XCTest

@testable import Ruimte

final class ChatPresentationTests: XCTestCase {
    @MainActor func testReplyTreesFollowBlocksReadingsAndAnswersAcrossTextUpdates() throws {
        func block(_ fallback: String) -> ChatUiBlock {
            ChatUiBlock(
                id: "block", catalogVersion: 1, start: 0, end: 0, complete: false, defaults: [:], queries: [:],
                nodes: [], diagnostics: [], fallback: fallback)
        }
        func reply(
            _ text: String, fallback: String? = "card", queries: ChatUiQueryState? = nil,
            answers: [String: ChatUiAnswer]? = nil
        ) -> ChatItem {
            .assistant(
                ChatAssistantItem(
                    id: "reply", createdAt: 0, turnId: nil, ui: fallback.map { [block($0)] }, uiAnswers: answers,
                    uiQueries: queries, text: text, streaming: true))
        }
        let record = ChatItemState(reply("before"))
        let initial = try XCTUnwrap(record.replyTrees)
        record.update(reply("after"))
        XCTAssertEqual(record.replyTrees?.blocks, initial.blocks)
        let queries = ChatUiQueryState(
            authorChatId: "chat",
            blocks: ["block": ChatUiQueryStateBlocksValue(revision: "r", readings: [:], fallback: "reading")])
        record.update(reply("after", queries: queries))
        XCTAssertEqual(record.replyTrees?.frozen["block"]?["fallback"]?.stringValue, "reading")
        let answers = [
            "block": ChatUiAnswer(
                itemId: "reply", blockId: "block", revision: "r", choiceId: "pick", label: "Answered", sourceAt: 0,
                older: false, at: 1, queued: false, turnId: "turn")
        ]
        record.update(reply("after", queries: queries, answers: answers))
        XCTAssertEqual(record.replyTrees?.answered["block"]?["label"]?.stringValue, "Answered")
        record.update(reply("after", fallback: "revised", queries: queries, answers: answers))
        XCTAssertEqual(record.replyTrees?.blocks.first?["fallback"]?.stringValue, "revised")
        record.update(reply("without UI", fallback: nil))
        XCTAssertNil(record.replyTrees)
        record.update(reply("restored"))
        XCTAssertEqual(record.replyTrees?.blocks.first?["fallback"]?.stringValue, "card")
        XCTAssertEqual(record.replyTrees?.frozen, [:])
        XCTAssertEqual(record.replyTrees?.answered, [:])
    }

    @MainActor func testASelectionSwitchStandsAboveTheTurnThatRanOnIt() {
        func pick(_ model: String, _ effort: String?) -> ChatTurnItemSelection {
            ChatTurnItemSelection(model: model, options: effort.map { ["effort": .string($0)] } ?? [:])
        }
        func turn(_ id: String, _ selection: ChatTurnItemSelection?) -> [ChatItem] {
            [
                .turn(
                    ChatTurnItem(
                        id: id, createdAt: 0, turnId: id, state: .done, selection: selection, endedAt: 1, costUsd: 0)),
                .user(ChatUserItem(id: "u-\(id)", createdAt: 0, turnId: id, text: "hi")),
            ]
        }
        let presentation = ChatPresentation()
        presentation.replace(
            turn("t1", pick("opus", "low")) + turn("t2", nil) + turn("t3", pick("opus", "low"))
                + turn("t4", pick("sonnet", "low")),
            info: nil)
        let switches = presentation.entries.filter { $0.kind == .selectionSwitch }
        XCTAssertEqual(switches.map(\.id), ["switch-t4"])
        XCTAssertEqual(switches.first?.switchedFrom, pick("opus", "low"))
        let index = presentation.entries.firstIndex { $0.kind == .selectionSwitch }!
        XCTAssertEqual(presentation.entries[index + 1].items.first?.id, "u-t4")
    }

    func testASelectionSwitchNamesOnlyWhatChanged() {
        func model(_ slug: String, _ name: String, _ options: [JSONValue]) -> ProviderModel {
            ProviderWire.model(slug, name: name, options: options).providerModel
        }
        let effort = ProviderWire.effort(choices: [
            ProviderWire.choice("low", "Low"), ProviderWire.choice("medium", "Medium"),
            ProviderWire.choice("xhigh", "Extra High"),
        ])
        let models = [
            model("opus", "Claude Opus 5.5", [effort]), model("sonnet", "Claude Sonnet 5.5", [effort]),
            model("haiku", "Claude Haiku 5.5", []),
        ]
        func pick(_ model: String, _ level: String? = nil) -> ChatTurnItemSelection {
            ChatTurnItemSelection(model: model, options: level.map { ["effort": .string($0)] } ?? [:])
        }
        func text(_ from: ChatTurnItemSelection, _ to: ChatTurnItemSelection) -> String? {
            ChatSelectionSwitch.text(from: from, to: to, models: models).map { "\($0.from) → \($0.to)" }
        }
        XCTAssertEqual(text(pick("opus", "low"), pick("opus", "xhigh")), "Low → Extra High")
        XCTAssertEqual(text(pick("opus", "low"), pick("sonnet", "low")), "Opus 5.5 → Sonnet 5.5")
        XCTAssertEqual(text(pick("opus", "xhigh"), pick("sonnet", "medium")), "Opus 5.5 Extra High → Sonnet 5.5 Medium")
        XCTAssertEqual(text(pick("haiku"), pick("opus", "low")), "Haiku 5.5 → Opus 5.5 Low")
        XCTAssertNil(text(pick("opus"), pick("opus", "medium")))
    }

    @MainActor func testInfoAloneStartsAndEndsWorking() {
        let presentation = ChatPresentation()
        presentation.setConnected(true)
        presentation.setInfo(ChatWire.info(["activeTurnId": .string("turn")]).chatInfo)
        // A turn without items yet has no row to close, as on the desktop.
        XCTAssertTrue(presentation.entries.isEmpty)
        XCTAssertTrue(presentation.isAnimating)
        presentation.setInfo(ChatWire.info(["activeTurnId": .null, "running": .bool(true)]).chatInfo)
        XCTAssertTrue(presentation.entries.isEmpty)
        XCTAssertFalse(presentation.isAnimating)
    }

    @MainActor func testTextDeltaKeepsRowIdentityAndStructureRevision() {
        let presentation = ChatPresentation()
        presentation.replace([item("reply", "assistant").chatItem], info: nil)
        let record = presentation.entries[0].items[0]
        let revision = presentation.revision
        presentation.upsert(item("reply", "assistant").setting("text", .string("Hello 🌍")).chatItem, textOnly: true)
        XCTAssertEqual(presentation.revision, revision)
        XCTAssertTrue(presentation.entries[0].items[0] === record)
        XCTAssertEqual(record.item.assistantItem?.text, "Hello 🌍")
    }

    @MainActor func testABatchOfChangesRebuildsOnceIntoTheSameRows() {
        let changes = [
            item("first", "tool").setting("state", .string("running")),
            item("second", "tool").setting("state", .string("running")),
            item("first", "tool").setting("state", .string("done")),
            item("reply", "assistant"),
        ]
        let oneByOne = ChatPresentation()
        oneByOne.replace([], info: nil)
        for change in changes { oneByOne.upsert(change.chatItem) }
        let batched = ChatPresentation()
        batched.replace([], info: nil)
        let revision = batched.revision
        batched.batch {
            for change in changes { batched.upsert(change.chatItem) }
            XCTAssertTrue(batched.entries.isEmpty)
        }
        XCTAssertEqual(batched.revision, revision + 1)
        XCTAssertEqual(batched.entries.map(\.id), oneByOne.entries.map(\.id))
        XCTAssertEqual(batched.entries.flatMap(\.items).map(\.id), oneByOne.entries.flatMap(\.items).map(\.id))
    }

    @MainActor func testToolGroupKeepsItsIdentityAndOrderAsCallsStartAndFinish() {
        let presentation = ChatPresentation()
        let first = item("first", "tool").setting("state", .string("running"))
        let second = item("second", "tool").setting("state", .string("running"))
        presentation.replace([first.chatItem], info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["first"])
        presentation.upsert(second.chatItem)
        presentation.upsert(second.setting("state", .string("done")).chatItem)
        XCTAssertEqual(presentation.entries.map(\.id), ["group-first"])
        XCTAssertEqual(presentation.entries[0].items.map(\.id), ["first", "second"])
        presentation.upsert(first.setting("state", .string("error")).chatItem)
        XCTAssertEqual(presentation.entries.map(\.id), ["group-first"])
        XCTAssertEqual(presentation.entries[0].items.map(\.item.toolItem?.state), [.error, .done])
    }

    @MainActor func testBlockingRequestAndDisconnectStopActiveAnimation() {
        let presentation = ChatPresentation()
        presentation.setConnected(true)
        presentation.replace(
            [
                item("question", "question").setting("state", .string("pending")).setting("async", .bool(true))
                    .setting("turnId", .string("turn"))
            ].map(\.chatItem), info: ChatWire.info(["activeTurnId": .string("turn")]).chatInfo)
        XCTAssertTrue(presentation.isAnimating)
        presentation.upsert(item("permission", "approval").setting("decision", .string("pending")).chatItem)
        XCTAssertNotNil(presentation.waitingSince)
        XCTAssertFalse(presentation.isAnimating)
        XCTAssertEqual(presentation.entries.count, 1)
        presentation.setConnected(false)
        XCTAssertFalse(presentation.connected)
    }

    @MainActor func testOnlyTheTurnThatThinksSaysHowFarItGot() {
        let presentation = ChatPresentation()
        let thinking = ChatWire.info([
            "activeTurnId": .string("turn"), "thinking": .object(["tokens": .number(3_400)]),
        ]).chatInfo
        presentation.setConnected(true)
        presentation.replace([], info: thinking)
        XCTAssertEqual(presentation.thinkingTokens(turn: "turn"), 3_400)
        XCTAssertNil(presentation.thinkingTokens(turn: "earlier"))
        presentation.setConnected(false)
        XCTAssertNil(presentation.thinkingTokens(turn: "turn"))
        presentation.setConnected(true)
        presentation.setInfo(ChatWire.info(["activeTurnId": .string("turn")]).chatInfo)
        XCTAssertNil(presentation.thinkingTokens(turn: "turn"))
    }

    @MainActor func testSnapshotReplacesOldRecordsAndUsesTurnStart() {
        let presentation = ChatPresentation()
        presentation.replace([item("old", "assistant").chatItem], info: nil)
        presentation.replace(
            [
                item("turn", "turn").setting("createdAt", .number(42)).setting("state", .string("running"))
                    .setting("turnId", .string("turn"))
            ].map(\.chatItem), info: ChatWire.info(["activeTurnId": .string("turn")]).chatInfo)
        XCTAssertEqual(presentation.startedAt, 42)
        XCTAssertEqual(presentation.entries.map(\.id), ["working-turn"])
        XCTAssertEqual(presentation.entries.first?.turnID, "turn")
    }

    func testRevealWaitsForWordsAndFinishesWithoutSplittingEmoji() {
        let shown = { (text: String, position: Int, finished: Bool) in
            String(text.prefix(ChatReveal.boundaryCount(Array(text), position: position, finished: finished)))
        }
        XCTAssertEqual(shown("Hello world", 8, false), "Hello ")
        XCTAssertEqual(shown("Hello world", 11, false), "Hello ")
        XCTAssertEqual(shown("Hello 🌍", 7, true), "Hello 🌍")
        XCTAssertEqual(shown("👩🏽‍💻 done", 1, false), "👩🏽‍💻")
    }

    @MainActor func testSettledTurnKeepsAnswerAndWarningVisible() {
        let presentation = ChatPresentation()
        let turn = item("turn", "turn").setting("turnId", .string("turn")).setting("state", .string("done"))
        let tool = item("tool", "tool").setting("turnId", .string("turn")).setting("state", .string("done"))
        let reply = item("reply", "assistant").setting("turnId", .string("turn"))
        let note = item("warning", "note").setting("turnId", .string("turn")).setting("level", .string("warning"))
        presentation.replace([turn, tool, reply, note].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["fold-turn", "reply", "warning"])
        presentation.toggleTurn("turn")
        XCTAssertEqual(presentation.entries.map(\.id), ["fold-turn", "tool", "reply", "warning"])
    }

    @MainActor func testASteeringMessageKeepsItsPlaceInTheTurn() {
        let presentation = ChatPresentation()
        let turn = item("turn", "turn").setting("turnId", .string("turn")).setting("state", .string("running"))
        let first = item("first", "user").setting("turnId", .string("turn"))
        let early = item("early", "assistant").setting("turnId", .string("turn"))
        let steer = item("steer", "user").setting("turnId", .string("turn"))
        let tool = item("tool", "tool").setting("turnId", .string("turn")).setting("state", .string("done"))
        let reply = item("reply", "assistant").setting("turnId", .string("turn"))
        presentation.replace(
            [turn, first, early, steer, tool, reply].map(\.chatItem),
            info: ChatWire.info(["activeTurnId": .string("turn")]).chatInfo)
        XCTAssertEqual(
            presentation.entries.map(\.id), ["first", "early", "steer", "working-turn", "tool", "reply"])
        presentation.replace(
            [turn.setting("state", .string("done")), first, early, steer, tool, reply].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["first", "early", "steer", "fold-turn", "reply"])
    }

    @MainActor func testGeneratedImageStaysOutsideTheTurnFoldAndNeverDuplicatesOnExpand() {
        let presentation = ChatPresentation()
        let turn = item("turn", "turn").setting("turnId", .string("turn")).setting("state", .string("done"))
        let tool = item("tool", "tool").setting("turnId", .string("turn")).setting("state", .string("done"))
        let image = item("image", "tool").setting("turnId", .string("turn")).setting("state", .string("done")).setting(
            "name", .string("ImageGeneration"))
        let reply = item("reply", "assistant").setting("turnId", .string("turn"))
        presentation.replace([turn, tool, image, reply].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["fold-turn", "image", "reply"])
        XCTAssertEqual(presentation.entries[1].kind, .message)
        presentation.toggleTurn("turn")
        XCTAssertEqual(presentation.entries.map(\.id), ["fold-turn", "tool", "image", "reply"])
    }

    @MainActor func testSubagentTextBelongsToItsAgentAndDeltaRetainsStructure() {
        let presentation = ChatPresentation()
        let agent = item("agent", "subagent").setting("toolUseId", .string("spawn"))
        let child = item("child", "assistant").setting("parentToolUseId", .string("spawn"))
        presentation.replace([agent, child, item("main", "assistant")].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["agent", "main"])
        XCTAssertEqual(presentation.entries[0].items.map(\.id), ["agent", "child"])
        let revision = presentation.revision
        presentation.upsert(child.setting("text", .string("Only the child changes")).chatItem, textOnly: true)
        XCTAssertEqual(presentation.revision, revision)
        XCTAssertEqual(presentation.entries[0].items[1].item.assistantItem?.text, "Only the child changes")
    }

    @MainActor func testAnAgentAnAgentOpenedIsARowOfItsOwnUnderTheOneThatOpenedIt() {
        let presentation = ChatPresentation()
        let parent = item("parent", "subagent").setting("toolUseId", .string("spawn-parent"))
        let step = item("step", "tool").setting("parentToolUseId", .string("spawn-parent"))
        let nested = item("nested", "subagent").setting("toolUseId", .string("spawn-nested"))
            .setting("parentToolUseId", .string("spawn-parent"))
        let deep = item("deep", "subagent").setting("toolUseId", .string("spawn-deep"))
            .setting("parentToolUseId", .string("spawn-nested"))
        let deepStep = item("deep-step", "assistant").setting("parentToolUseId", .string("spawn-deep"))
        presentation.replace([parent, step, nested, deep, deepStep].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["parent"])
        let branch = presentation.entries[0].branch
        XCTAssertEqual(branch?.children.map(\.id), ["step"])
        XCTAssertEqual(branch?.nested.map(\.record.id), ["nested"])
        XCTAssertEqual(branch?.nested.first?.children.map(\.id), [])
        XCTAssertEqual(branch?.nested.first?.nested.first?.record.id, "deep")
        XCTAssertEqual(branch?.nested.first?.nested.first?.children.map(\.id), ["deep-step"])
        presentation.openSubagent(toolUseID: "spawn-deep")
        XCTAssertTrue(presentation.expandedSubagents.contains("deep"))
        XCTAssertEqual(presentation.requestedItemID, "parent")
    }

    @MainActor func testAChainOfAgentsThatNameEachOtherEndsAtTheNestingLimit() {
        let records = (0...10).map { depth in
            ChatItemState(
                item("agent-\(depth)", "subagent").setting("toolUseId", .string("spawn-\(depth)"))
                    .setting("parentToolUseId", depth == 0 ? .null : .string("spawn-\(depth - 1)")).chatItem)
        }
        let children = Dictionary(grouping: records.dropFirst()) { $0.item.parentToolUseID! }
        var branch: ChatSubagentBranch? = ChatSubagentBranch(records[0], children: children)
        var depth = 0
        while let next = branch?.nested.first {
            branch = next
            depth += 1
        }
        XCTAssertEqual(depth, ChatSubagentBranch.maxNesting)
    }

    @MainActor func testAgentTurnCanOpenTheSourceAgentOfAnEarlierTurn() {
        let presentation = ChatPresentation()
        let first = item("first", "turn").setting("turnId", .string("first")).setting("state", .string("done"))
        let agent = item("agent", "subagent").setting("turnId", .string("first")).setting("toolUseId", .string("spawn"))
            .setting("status", .string("done"))
        let second = item("second", "turn").setting("turnId", .string("second")).setting("state", .string("running"))
            .setting("origin", .string("agent"))
        presentation.replace([first, agent, second].map(\.chatItem), info: nil)
        // A settled sub-agent stands beside its turn's fold, and the running turn opens on its working row.
        XCTAssertEqual(presentation.entries.map(\.id), ["agent", "working-second"])
        presentation.openSubagent(toolUseID: "spawn")
        XCTAssertTrue(presentation.expandedSubagents.contains("agent"))
        XCTAssertEqual(presentation.requestedItemID, "agent")
        XCTAssertEqual(presentation.scrollRequest, 1)
    }

    func testAReplacementShowsThatOnlyTheEndOfItsLastLineGoes() throws {
        let tool = ChatWire.item([
            "id": .string("edit"), "kind": .string("tool"), "name": .string("Edit"), "toolUseId": .string("edit"),
            "createdAt": .number(0), "state": .string("done"),
            "input": .object([
                "file_path": .string("a.ts"), "old_string": .string("// off\n"), "new_string": .string("// off"),
            ]),
        ]).chatItem
        let change = try XCTUnwrap(ChatFileChanges.fromTool(XCTUnwrap(tool.toolItem)).first)
        XCTAssertEqual(change.diff.components(separatedBy: "\n").dropFirst(), [" // off", "\\ Final newline removed"])
    }

    func testAnExpandedEditCountsWhatTheLineAboveItCounts() throws {
        let long = (0..<401).map { "line \($0)" }.joined(separator: "\n")
        for (before, after, lines) in [
            ("a\nb\nc\n", "a\nx\ny\nc\n", [" a", "-b", "+x", "+y", " c"]),
            ("a\nb", "b\na", nil), ("", "a\nb\n", ["+a", "+b"]), ("a\nb", "", ["-a", "-b"]),
            ("a\nb\n", "", ["-a", "-b", "\\ Final newline removed"]),
            ("a\n", "b", ["-a", "+b", "\\ Final newline removed"]),
            ("a", "b\n", ["-a", "+b", "\\ Final newline added"]),
            ("a\r\n", "a", ["-a\r", "+a", "\\ Final newline removed"]),
            // Swift calls these two equal: one letter, and a letter with its accent apart.
            ("caf\u{E9}", "cafe\u{301}", ["-caf\u{E9}", "+cafe\u{301}"]),
            (long, long + "\nmore", nil),
        ] as [(String, String, [String]?)] {
            let tool = ChatWire.item([
                "id": .string("edit"), "kind": .string("tool"), "name": .string("Edit"),
                "input": .object([
                    "file_path": .string("a.ts"), "old_string": .string(before), "new_string": .string(after),
                ]),
            ]).chatTool
            let change = try XCTUnwrap(ChatFileChanges.fromTool(tool).first)
            if let counted = ChatFileChanges.changedLines(tool) {
                XCTAssertEqual(change.added, counted.added, before)
                XCTAssertEqual(change.deleted, counted.removed, before)
            }
            if let lines {
                let shown = Array(change.diff.components(separatedBy: "\n").dropFirst())
                XCTAssertEqual(shown.map { Array($0.utf8) }, lines.map { Array($0.utf8) }, "\(shown)")
                XCTAssertEqual(change.added, lines.count { $0.hasPrefix("+") }, "\(shown)")
                XCTAssertEqual(change.deleted, lines.count { $0.hasPrefix("-") }, "\(shown)")
            }
        }
    }

    func testProviderReplacementDiffsPreserveMultipleEditsToOneFile() {
        let tool = item("edit", "tool").setting("name", .string("MultiEdit")).setting(
            "input",
            .object([
                "file_path": .string("App.swift"),
                "edits": .array([
                    .object(["old_string": .string("old"), "new_string": .string("new")]),
                    .object(["old_string": .string("before"), "new_string": .string("after")]),
                ]),
            ]))
        let files = ChatFileChanges.grouped(ChatFileChanges.fromTool(tool.chatTool))
        XCTAssertEqual(files.count, 1)
        XCTAssertEqual(files[0].added, 2)
        XCTAssertEqual(files[0].deleted, 2)
        XCTAssertTrue(files[0].diff.contains("-old\n+new"))
        XCTAssertTrue(files[0].diff.contains("-before\n+after"))
        XCTAssertFalse(files[0].diff.contains("@@"))
    }

    private func item(_ id: String, _ kind: String) -> JSONValue {
        ChatWire.item(["id": .string(id), "kind": .string(kind)])
    }
}

/// The cases of `deriveTimelineRows` in the desktop's `chat/logic/timeline.test.ts`, so both threads stay pinned to the
/// same rules.
@MainActor final class ChatTimelineRulesTests: XCTestCase {
    private func item(_ id: String, _ kind: String, turn: String = "t1") -> JSONValue {
        ChatWire.item(["id": .string(id), "kind": .string(kind), "turnId": .string(turn)])
    }

    private func tool(
        _ id: String, _ name: String = "Read", _ input: [String: JSONValue] = [:], state: String = "done",
        turn: String = "t1"
    ) -> JSONValue {
        item(id, "tool", turn: turn).setting("name", .string(name)).setting("input", .object(input))
            .setting("toolUseId", .string(id)).setting("state", .string(state))
    }

    private func reply(_ id: String, _ text: String = "Done.", turn: String = "t1") -> JSONValue {
        item(id, "assistant", turn: turn).setting("text", .string(text))
    }

    private func entries(_ values: [JSONValue], active: String? = nil, expanded: String? = nil) -> [ChatTimelineEntry] {
        let presentation = ChatPresentation()
        presentation.replace(
            values.map(\.chatItem), info: active.map { ChatWire.info(["activeTurnId": .string($0)]).chatInfo })
        if let expanded { presentation.toggleTurn(expanded) }
        return presentation.entries
    }

    private var settled: JSONValue { item("t1", "turn").setting("state", .string("done")) }
    private var running: JSONValue { item("t1", "turn").setting("state", .string("running")) }

    func testATurnThatEndsOnARefusedCallKeepsTheCallAndItsDenialBelowTheAnswerAndFoldsAnAllowedOne() {
        let refusal = { (decision: String) in
            [
                self.settled, self.item("u5", "user"), self.tool("r5"), self.reply("a5", "I will create probe.txt."),
                self.tool("c5", "Change", state: "error"),
                self.item("p5", "approval").setting("toolUseId", .string("c5")).setting("decision", .string(decision)),
            ]
        }
        XCTAssertEqual(entries(refusal("deny")).map(\.id), ["u5", "fold-t1", "a5", "c5", "p5"])
        XCTAssertEqual(entries(refusal("allow")).map(\.id), ["u5", "fold-t1", "a5"])
    }

    func testATurnThatFailedWithoutAWordKeepsItsLastErrorInSight() {
        let failed = item("t1", "turn").setting("state", .string("error"))
        let error = { (id: String) in self.item(id, "note").setting("level", .string("error")) }
        XCTAssertEqual(
            entries([failed, item("u1", "user"), error("e1"), tool("r1"), error("e2"), tool("r2")]).map(\.id),
            ["u1", "fold-t1", "e2"])
        XCTAssertEqual(
            entries([failed, item("u1", "user"), error("e1"), tool("r1"), reply("a1")]).map(\.id),
            ["u1", "fold-t1", "a1"])
    }

    func testANoteAboutMissingToolServersStaysOutOfTheFold() {
        let missing = item("n1", "note").setting("level", .string("warning"))
            .setting("mcpServers", .array([.string("docs")]))
        XCTAssertEqual(
            entries([settled, item("u1", "user"), missing, tool("r1"), reply("a1")]).map(\.id),
            ["u1", "fold-t1", "n1", "a1"])
    }

    func testAnImageThatSettlesAfterTheClosingAnswerKeepsBothVisible() {
        let rows = entries([settled, item("u1", "user"), tool("r1"), reply("a1"), tool("image", "ImageGeneration")])
        XCTAssertEqual(rows.map(\.id), ["u1", "fold-t1", "a1", "image"])
    }

    func testASubagentStaysOutOfTheFoldOfItsSettledTurnAlsoOnceItEnds() {
        let agent = { (status: String) in
            self.item("sa1", "subagent").setting("background", .bool(true)).setting("status", .string(status))
        }
        let rows = { (status: String) in
            self.entries([self.settled, self.item("u1", "user"), self.tool("r1"), agent(status), self.reply("a1")])
        }
        XCTAssertEqual(rows("running").map(\.id), ["u1", "fold-t1", "sa1", "a1"])
        XCTAssertEqual(rows("done").map(\.id), ["u1", "fold-t1", "sa1", "a1"])
    }

    func testAnUnfoldedTurnShowsItsWorkInPlaceThenTheAnswerAndWhatFollowsItThenTheChangedFiles() {
        let edit = tool(
            "e1", "Edit", ["file_path": .string("a.ts"), "old_string": .string("x"), "new_string": .string("y")])
        let early = item("n1", "note")
        let late = item("n2", "note")
        let values = [settled, item("u1", "user"), tool("r1"), early, edit, reply("a1"), late]
        XCTAssertEqual(entries(values).map(\.id), ["u1", "fold-t1", "a1", "n2", "files-t1"])
        XCTAssertEqual(
            entries(values, expanded: "t1").map(\.id),
            ["u1", "fold-t1", "r1", "n1", "e1", "a1", "n2", "files-t1"])
    }

    func testTheActiveTurnKeepsARunOfCallsInOneGroupInTheOrderTheyStarted() {
        let values = [
            running, item("u2", "user"), tool("b1", "Bash"), tool("b2", "Bash", state: "running"), tool("b3", "Bash"),
            item("a2", "assistant").setting("streaming", .bool(true)),
        ]
        let rows = entries(values, active: "t1")
        XCTAssertEqual(rows.map(\.id), ["u2", "working-t1", "group-b1", "a2"])
        XCTAssertEqual(rows[2].items.map(\.id), ["b1", "b2", "b3"])
    }

    func testAnEmptyReplyThatNoLongerStreamsHasNoRow() {
        let rows = entries([item("u", "user"), reply("a", ""), reply("live", "").setting("streaming", .bool(true))])
        XCTAssertEqual(rows.map(\.id), ["u", "live"])
    }

    func testAThoughtTitlesTheCallsOrTheRunningImageItLedTo() {
        let thought = item("k1", "thinking").setting("text", .string("The entry is written first."))
        let image = tool("image", "ImageGeneration", state: "running")
        let rows = { (values: [JSONValue]) in
            self.entries([self.running, self.item("u2", "user")] + values, active: "t1")
        }
        let calls = rows([thought, tool("r1"), tool("b1", "Bash", state: "running")])
        XCTAssertEqual(calls.map(\.id), ["u2", "working-t1", "group-r1"])
        XCTAssertEqual(calls[2].thought?.id, "k1")

        let alone = rows([thought, image])
        XCTAssertEqual(alone.map(\.id), ["u2", "working-t1", "image"])
        XCTAssertEqual(alone[2].thought?.id, "k1")

        let after = rows([thought, tool("r1"), image])
        XCTAssertEqual(after.map(\.id), ["u2", "working-t1", "group-r1", "image"])
        XCTAssertEqual(after[2].thought?.id, "k1")
        XCTAssertNil(after[3].thought)

        // Words between the thought and the image leave the thought a line of its own.
        XCTAssertEqual(rows([thought, reply("a1"), image]).map(\.id), ["u2", "working-t1", "k1", "a1", "image"])
    }

    func testAnEditThatFailedOrWasRefusedCountsAsACallNeverAsAFileEdited() {
        let write = { (path: String, state: String) in
            self.tool(path, "Write", ["file_path": .string(path)], state: state).chatTool
        }
        let edit = { (path: String, state: String) in
            self.tool(path, "Edit", ["file_path": .string(path)], state: state).chatTool
        }
        XCTAssertEqual(
            ChatToolPresentation.groupLabel([write("a", "done"), write("b", "error")]).text, "1 file edited, 1 tool")
        XCTAssertEqual(
            ChatToolPresentation.groupLabel([write("a", "error"), write("b", "error")]).text, "2 tools")
        XCTAssertEqual(ChatToolPresentation.groupLabel([edit("a", "error"), edit("b", "error")]).text, "2 tools")
    }

    func testARunSaysHowManyOfItsCallsFailedApartFromItsLine() {
        let read = { (path: String, state: String) in
            self.tool(path, "Read", ["file_path": .string(path)], state: state).chatTool
        }
        XCTAssertNil(ChatToolPresentation.groupFailures([read("a", "done"), read("b", "done")]))
        XCTAssertEqual(
            ChatToolPresentation.groupFailures([read("a", "error"), read("b", "done"), read("c", "error")]), "2 failed")
        let stopped = tool("s", "Read", ["file_path": .string("s")], state: "error").setting("stopped", .bool(true))
            .chatTool
        XCTAssertFalse(ChatToolPresentation.failed(stopped))
        XCTAssertEqual(ChatToolPresentation.groupFailures([read("a", "error"), stopped]), "1 failed")
        XCTAssertNil(ChatToolPresentation.groupFailures([stopped]))
        XCTAssertEqual(
            ChatToolPresentation.groupLabel([read("a", "error"), read("b", "done"), read("c", "error")]).text,
            "3 files")
    }

    func testATurnTheMachineCutShortKeepsWhatItLastSaidInSight() {
        let note = item("n1", "note").setting("level", .string("warning"))
            .setting("text", .string("This turn could not be resumed after the machine restarted: the CLI is gone."))
        let aborted = item("t1", "turn").setting("state", .string("aborted"))
        let values = [aborted, item("u1", "user"), tool("r1"), reply("a1"), tool("r2")]
        XCTAssertEqual(entries(values + [note]).map(\.id), ["u1", "fold-t1", "a1", "n1"])
        XCTAssertEqual(entries(values).map(\.id), ["u1", "fold-t1", "a1"])
        // Commentary closes no turn, but it is what a turn the machine ended last said.
        let commentary = reply("c1", "Reading the parser first.").setting("phase", .string("commentary"))
        let thinking = [aborted, item("u1", "user"), tool("r1"), commentary, tool("r2")]
        XCTAssertEqual(entries(thinking + [note]).map(\.id), ["u1", "fold-t1", "c1", "n1"])
        XCTAssertEqual(entries(thinking).map(\.id), ["u1", "fold-t1"])
    }

    func testAMessageFromAnotherNodeAfterTheAnswerIsWorkOfTheTurnWhereAPlainNoteStays() {
        let message = item("m1", "note").setting(
            "message", .object(["from": .string("chat-2"), "title": .string("Lexer"), "text": .string("Done here.")]))
        let values = [settled, item("u1", "user"), tool("r1"), reply("a1")]
        XCTAssertEqual(entries(values + [item("n1", "note")]).map(\.id), ["u1", "fold-t1", "a1", "n1"])
        XCTAssertEqual(entries(values + [message]).map(\.id), ["u1", "fold-t1", "a1"])
        XCTAssertEqual(
            entries(values + [message], expanded: "t1").map(\.id), ["u1", "fold-t1", "r1", "a1", "m1"])
    }

    func testEachRunningTurnStartsOnAWorkingRowOfItsOwnOverItsCalls() {
        let rows = entries([
            running, item("u1", "user"), tool("b1", "Bash", state: "running"), tool("g1", "Grep", state: "running"),
            tool("r1"), item("t2", "turn", turn: "t2"), item("u2", "user", turn: "t2"), reply("a2", turn: "t2"),
        ])
        XCTAssertEqual(rows.map(\.id), ["u1", "working-t1", "group-b1", "u2", "a2"])
        XCTAssertEqual(rows[2].items.map(\.id), ["b1", "g1", "r1"])
        let answered = [settled, item("u1", "user"), reply("a1")]
        XCTAssertEqual(entries(answered, active: "t1").map(\.id), ["u1", "working-t1", "a1"])
        // An active turn without items yet has nothing to stand over.
        XCTAssertFalse(entries(answered, active: "t9").contains { $0.kind == .activity })
    }

    func testAnEarlierPageFoldsTheTurnItStartsAndJoinsTheRunItContinues() {
        let presentation = ChatPresentation()
        presentation.replace([tool("b2", "Bash"), reply("a1")].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["b2", "a1"])
        presentation.prepend([settled, item("u1", "user"), tool("b1", "Bash")].map(\.chatItem))
        XCTAssertEqual(presentation.entries.map(\.id), ["u1", "fold-t1", "a1"])
        XCTAssertEqual(presentation.expandedTurns, [])
        presentation.toggleTurn("t1")
        XCTAssertEqual(presentation.entries.map(\.id), ["u1", "fold-t1", "group-b1", "a1"])
        XCTAssertEqual(presentation.entries[2].items.map(\.id), ["b1", "b2"])
    }

    func testTheChangedFilesCardCountsOnlyFileChangesAndNeedsSomethingToShow() {
        let patch: JSONValue = .array([
            .object(["path": .string("a.ts"), "kind": .string("update"), "diff": .string("@@ -1 +1 @@\n-x\n+y")])
        ])
        let ids = { (values: [JSONValue]) in
            self.entries(
                [self.settled.setting("checkpoint", .string("abc")), self.item("u1", "user")] + values
                    + [self.reply("a1")]
            ).map(\.id)
        }
        XCTAssertFalse(ids([tool("r1")]).contains("files-t1"))
        XCTAssertFalse(ids([tool("b1", "Bash").setting("changes", patch)]).contains("files-t1"))
        XCTAssertTrue(ids([tool("p1", "ApplyPatch").setting("changes", patch)]).contains("files-t1"))
    }

    func testAnOpenRunOfCallsStaysOpenWithItsThread() {
        let presentation = ChatPresentation()
        presentation.replace([item("u1", "user"), tool("r1"), tool("r2")].map(\.chatItem), info: nil)
        presentation.toggleGroup("group-r1")
        XCTAssertEqual(presentation.expandedGroups, ["group-r1"])
        presentation.upsert(tool("r3").chatItem)
        XCTAssertEqual(presentation.expandedGroups, ["group-r1"])
        presentation.replace([item("u1", "user")].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.expandedGroups, [])
    }

    func testAPageOfTheSameThreadKeepsOpenWhatIsStillThere() {
        let presentation = ChatPresentation()
        let agent = { (id: String, turn: String) in
            self.item(id, "subagent", turn: turn).setting("toolUseId", .string("use-\(id)"))
        }
        let first = [
            settled, item("u1", "user"), tool("r1"), tool("q1"), agent("s1", "t1"), reply("a1"),
        ]
        let second = [
            settled.setting("id", .string("t2")).setting("turnId", .string("t2")), item("u2", "user", turn: "t2"),
            tool("r2", turn: "t2"), tool("q2", turn: "t2"), agent("s2", "t2"), reply("a2", turn: "t2"),
        ]
        let open = {
            presentation.expandedTurns.count + presentation.expandedGroups.count + presentation.expandedSubagents.count
        }
        presentation.replace((first + second).map(\.chatItem), info: nil)
        for id in ["1", "2"] {
            presentation.toggleTurn("t\(id)")
            presentation.toggleGroup("group-r\(id)")
            presentation.toggleSubagent("s\(id)")
        }
        let rows = presentation.entries.map(\.id)
        XCTAssertEqual(open(), 6)

        presentation.replace((first + second).map(\.chatItem), info: nil)
        XCTAssertEqual(open(), 6)
        XCTAssertEqual(presentation.entries.map(\.id), rows)

        // The page starts inside the second turn, whose own item is on the page before it.
        presentation.replace(second.dropFirst().map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.expandedTurns, ["t2"])
        XCTAssertEqual(presentation.expandedGroups, ["group-r2"])
        XCTAssertEqual(presentation.expandedSubagents, ["s2"])
        presentation.prepend((first + second.prefix(1)).map(\.chatItem))
        XCTAssertEqual(
            presentation.entries.map(\.id),
            ["u1", "fold-t1", "s1", "a1", "u2", "fold-t2", "group-r2", "r2", "q2", "s2", "a2"])

        let other = [item("u9", "user", turn: "t9"), tool("r9", turn: "t9"), agent("s9", "t9")]
        presentation.replace(other.map(\.chatItem), info: nil)
        XCTAssertEqual(open(), 0)
    }

    func testHiddenToolCallsLeaveTheTurnItsFoldAndImagesAndOpenOnlyWhatShows() {
        let presentation = ChatPresentation()
        presentation.setHidesToolCalls(true)
        let ids = { (values: [JSONValue], active: String?) in
            presentation.replace(
                values.map(\.chatItem), info: active.map { ChatWire.info(["activeTurnId": .string($0)]).chatInfo })
            return presentation.entries.map(\.id)
        }
        let onlyCalls = [settled, item("u1", "user"), tool("r1"), tool("image", "ImageGeneration"), reply("a1")]
        XCTAssertEqual(ids(onlyCalls, nil), ["u1", "fold-t1", "image", "a1"])
        XCTAssertFalse(presentation.entries[1].expandable)
        presentation.toggleTurn("t1")
        XCTAssertEqual(presentation.entries.map(\.id), ["u1", "fold-t1", "image", "a1"])
        let thought = item("k1", "thinking").setting("text", .string("Which file first?"))
        _ = ids([settled, item("u1", "user"), thought, tool("r1"), reply("a1")], nil)
        XCTAssertEqual(presentation.entries.map(\.id), ["u1", "fold-t1", "k1", "a1"])
        presentation.setHidesToolCalls(false)
        XCTAssertEqual(presentation.entries.map(\.id), ["u1", "fold-t1", "group-r1", "a1"])
        presentation.setHidesToolCalls(true)
        XCTAssertEqual(
            ids([running, item("u1", "user"), tool("r1", state: "running")], "t1"), ["u1", "working-t1"])
    }

    func testRuimteRunAsACommandAndAsAToolIsTwoLooks() {
        let command = tool("c1", "Bash", ["command": .string("ruimte-context read note-1")]).chatTool
        let call = tool("m1", "mcp__ruimte__context_read", ["id": .string("note-1")]).chatTool
        XCTAssertEqual(ChatToolPresentation.groupLabel([command, command]).text, "Used Ruimte Context 2 times")
        XCTAssertEqual(ChatToolPresentation.groupLabel([call, call]).text, "Used Ruimte Context 2 times")
        XCTAssertEqual(ChatToolPresentation.groupLabel([command, call]).text, "Used Ruimte Context once, 1 tool")
        XCTAssertEqual(ChatToolPresentation.groupMark([command, call]), .lucide("terminal"))
        XCTAssertEqual(ChatToolPresentation.groupMark([call, call]), .ruimte)
    }

    func testARunWearsTheMarkOfItsFirstCall() {
        let read = tool("r1").chatTool
        let grep = tool("g1", "Grep", state: "running").chatTool
        let bash = tool("b1", "Bash", state: "running").chatTool
        XCTAssertEqual(ChatToolPresentation.groupMark([read, grep, bash]), .lucide("eye"))
        XCTAssertEqual(ChatToolPresentation.groupMark([grep, read]), .lucide("search"))
    }

    func testACallThatWaitsOnAnApprovalIsKnownByItsToolUse() {
        let presentation = ChatPresentation()
        let approval = item("p", "approval").setting("toolUseId", .string("call"))
        presentation.replace([running, tool("call", "Bash", state: "running"), approval].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.awaitingApproval, ["call"])
        presentation.upsert(approval.setting("decision", .string("allow")).chatItem)
        XCTAssertEqual(presentation.awaitingApproval, [])
    }

    func testAJumpThatSearchedLightsUpTheRowItLandedOn() {
        let presentation = ChatPresentation()
        presentation.replace([item("u1", "user")].map(\.chatItem), info: nil)
        XCTAssertTrue(presentation.revealItem("u1"))
        XCTAssertNil(presentation.flash)
        XCTAssertTrue(presentation.revealItem("u1", flashing: true))
        let first = presentation.flash
        XCTAssertEqual(first?.entryID, "u1")
        XCTAssertEqual(first?.fresh, true)
        presentation.reveal(entryID: "u1", flashing: true)
        XCTAssertNotEqual(presentation.flash?.nonce, first?.nonce)
    }

    func testAQuoteWhoseReplyIsGoneSaysSoUntilItIsTappedAgain() throws {
        let presentation = ChatPresentation()
        presentation.requestQuote(messageID: "u2", sourceID: "a1")
        let jump = try XCTUnwrap(presentation.quoteRequest)
        XCTAssertEqual(jump.sourceID, "a1")
        presentation.finishQuote(jump, gone: true)
        XCTAssertNil(presentation.quoteRequest)
        XCTAssertEqual(presentation.goneQuotes, ["a1"])
        presentation.requestQuote(messageID: "u2", sourceID: "a1")
        XCTAssertEqual(presentation.goneQuotes, [])
    }

}

final class ChatToolPresentationTests: XCTestCase {
    func testANamedToolSaysWhatItWasCalledWith() {
        XCTAssertEqual(summary("Bash", ["command": .string("bun test")]), "bun test")
        XCTAssertEqual(
            summary("Bash", ["command": .string("bun test"), "description": .string("Run the tests")]), "Run the tests")
        XCTAssertEqual(summary("Read", ["file_path": .string("/a/b.ts")]), "/a/b.ts")
        XCTAssertEqual(summary("Grep", ["pattern": .string("todo")]), "todo")
    }

    func testAToolNobodyNamedShowsWhateverStringItWasCalledWith() {
        XCTAssertEqual(summary("Unknown", ["target": .string("src/app.ts")]), "src/app.ts")
        XCTAssertEqual(summary("Unknown", ["depth": .number(3), "reason": .string("why")]), "why")
        XCTAssertEqual(summary("Unknown", ["depth": .number(3)]), "")
    }

    func testACallThatNamesNothingSaysWhatItsProgressReports() {
        let progress: JSONValue = .object(["startedAt": .null, "description": .string("Still going"), "output": .null])
        let call = { (state: String, input: [String: JSONValue]) in
            ChatWire.item([
                "kind": .string("tool"), "name": .string("Unknown"), "input": .object(input), "state": .string(state),
                "progress": progress,
            ]).chatTool
        }
        XCTAssertEqual(ChatToolPresentation.lineDetail(call("running", [:])), "Still going")
        XCTAssertEqual(ChatToolPresentation.lineDetail(call("running", ["target": .string("a.ts")])), "a.ts")
        XCTAssertEqual(ChatToolPresentation.lineDetail(call("done", [:])), "Still going")
    }

    func testThePatchANotebookReadAPlanAndAWorkflowSayWhatTheDesktopsCatalogDoes() {
        XCTAssertEqual(
            summary("ApplyPatch", ["summary": .string("a.ts, b.ts"), "patch": .string("***")]), "a.ts, b.ts")
        XCTAssertEqual(summary("NotebookRead", ["notebook_path": .string("a.ipynb")]), "a.ipynb")
        XCTAssertEqual(summary("Workflow", ["script": .string("run()")]), "")
        XCTAssertEqual(summary("TodoWrite", ["title": .string("Plan")]), "")
        XCTAssertTrue(
            ChatToolPresentation.summaryIsPath(name: "NotebookRead", input: .object(["notebook_path": .string("a")])))
        XCTAssertFalse(
            ChatToolPresentation.summaryIsPath(name: "ApplyPatch", input: .object(["summary": .string("a")])))
    }

    func testAnApprovalSaysWhatItsCallIsAbout() {
        XCTAssertEqual(
            ChatToolPresentation.summary(name: "Edit", input: .object(["file_path": .string("/a/b.ts")])), "/a/b.ts")
        XCTAssertTrue(ChatToolPresentation.summaryIsPath(name: "Edit", input: .object(["file_path": .string("/a")])))
        XCTAssertFalse(ChatToolPresentation.summaryIsPath(name: "Bash", input: .object(["command": .string("ls")])))
    }

    func testRuimteSaysANoteWithoutTheNameEachParagraphLedWith() {
        let note = ChatWire.item([
            "kind": .string("note"), "level": .string("info"), "said": .bool(true),
            "text": .string("Ruimte: First line\nstill first.\n\nRuimte: Second.\n\nThird, Ruimte: kept."),
        ]).chatItem
        guard case .note(let decoded) = note else {
            return XCTFail("Expected a note")
        }
        XCTAssertEqual(decoded.said, true)
        XCTAssertEqual(
            ChatRuimteSaid.words(decoded.text), "First line\nstill first.\n\nSecond.\n\nThird, Ruimte: kept.")
        XCTAssertEqual(ChatRuimteSaid.words("Ruimte:no space"), "Ruimte:no space")
    }

    private func summary(_ name: String, _ input: [String: JSONValue]) -> String {
        ChatToolPresentation.summary(
            ChatWire.item(["kind": .string("tool"), "name": .string(name), "input": .object(input)]).chatTool)
    }
}
