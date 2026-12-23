import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

final class ChatForkingTests: XCTestCase {
    private let info: JSONValue = .object([
        "provider": .string("claude"), "agentSessionId": .string("session"), "activeTurnId": .null,
        "selection": .object(["model": .string("opus"), "options": .object([:])]),
    ])

    func testRefusesATurnThatCannotBeForkedYet() {
        let turn = self.turn("t1", state: "done").chatItem
        XCTAssertNil(ChatForking.refusal(info: chat(info), turn: turn, cliCanFork: true))
        XCTAssertEqual(
            ChatForking.refusal(info: nil, turn: turn, cliCanFork: true), "This turn is not in the conversation")
        XCTAssertEqual(
            ChatForking.refusal(info: chat(info), turn: nil, cliCanFork: true), "This turn is not in the conversation")
        XCTAssertEqual(
            ChatForking.refusal(info: chat(info), turn: turn, cliCanFork: false),
            "This agent cannot fork its conversation")
        XCTAssertEqual(
            ChatForking.refusal(info: chat(info.setting("agentSessionId", .null)), turn: turn, cliCanFork: true),
            "Nothing to fork yet. Send a message first.")
        XCTAssertEqual(
            ChatForking.refusal(
                info: chat(info), turn: self.turn("t2", state: "running").chatItem, cliCanFork: true),
            "Wait for the turn to end")
        XCTAssertEqual(
            ChatForking.refusal(
                info: chat(info.setting("activeTurnId", .string("t2"))), turn: turn, cliCanFork: true),
            "Wait for the turn to end")
    }

    @MainActor func testOnlyACLIThatReportsTheForkCapabilityForks() {
        let directory = AgentDirectory()
        let machine = ScriptedMachine()
        XCTAssertTrue(
            directory.canFork("anything", on: machine), "Nothing refuses for the CLI before a machine answered")
        directory.learn(
            [
                ProviderWire.provider("newcli", name: "New CLI", capabilities: ["fork": .bool(true)]).providerInfo,
                ProviderWire.provider("plain", name: "Plain", capabilities: ["fork": .bool(false)]).providerInfo,
            ], from: machine)
        XCTAssertTrue(directory.canFork("newcli", on: machine))
        XCTAssertFalse(directory.canFork("plain", on: machine))
        XCTAssertFalse(directory.canFork("gone", on: machine))
        XCTAssertEqual(directory.name("newcli"), "New CLI")
        XCTAssertEqual(directory.name("gone"), "gone")
        XCTAssertTrue(ChatForking.canFork(ProviderWire.provider("a", capabilities: ["fork": .bool(true)]).providerInfo))
        XCTAssertFalse(
            ChatForking.canFork(ProviderWire.provider("a", capabilities: ["fork": .bool(false)]).providerInfo))
    }

    func testAMachineWithoutTheForkCapabilityForksClaudeAndCodexAsBefore() {
        XCTAssertTrue(ChatForking.canFork(ProviderWire.provider("claude").providerInfo))
        XCTAssertTrue(ChatForking.canFork(ProviderWire.provider("codex").providerInfo))
        XCTAssertFalse(ChatForking.canFork(ProviderWire.provider("grok").providerInfo))
        XCTAssertFalse(
            ChatForking.canFork(ProviderWire.provider("claude", capabilities: ["fork": .bool(false)]).providerInfo))
    }

    @MainActor func testEachMachineAnswersForItsOwnCLIs() {
        let directory = AgentDirectory()
        let older = ScriptedMachine()
        let newer = ScriptedMachine()
        directory.learn([ProviderWire.provider("grok").providerInfo], from: older)
        directory.learn([ProviderWire.provider("grok", capabilities: ["fork": .bool(true)]).providerInfo], from: newer)
        XCTAssertFalse(directory.canFork("grok", on: older))
        XCTAssertTrue(directory.canFork("grok", on: newer))
        XCTAssertTrue(
            directory.canFork("grok", on: ScriptedMachine()), "A machine that has not answered refuses itself")
    }

    func testANoteAChildLeftWhileItWaitsLeadsToAnswering() {
        let note = { (id: String) in
            ChatWire.item(["id": .string(id), "kind": .string("note"), "from": .string("chat-2")]).chatItem.noteItem!
        }
        XCTAssertTrue(ChatForking.waitingNote(note("waiting-request-1")))
        XCTAssertFalse(ChatForking.waitingNote(note("fork-summary")))
    }

    func testSummaryWaitsForTheOriginalAndAnIdleFork() {
        XCTAssertNil(ChatForking.summaryRefusal(info: chat(info), originalPresent: true))
        XCTAssertEqual(
            ChatForking.summaryRefusal(info: chat(info), originalPresent: false),
            "Original no longer in this project")
        XCTAssertEqual(
            ChatForking.summaryRefusal(info: chat(info.setting("activeTurnId", .string("t"))), originalPresent: true),
            "Wait for the turn to end")
    }

    @MainActor func testForkPointNamesTheTurnAndCountsOnlyAWholeHistory() {
        let items = [
            turn("t1", state: "done"), user("u1", turn: "t1", text: "\n  First question  \nmore"),
            turn("t2", state: "done"), user("u2", turn: "t2", text: String(repeating: "a", count: 80)),
            turn("t3", state: "done"),
        ].map(\.chatItem)
        let first = ChatForking.point(items: items, turnID: "t1", counted: true)
        XCTAssertEqual(first?.label, "After turn 1 of 3: \"First question\"")
        XCTAssertEqual(
            ChatForking.point(items: items, turnID: "t2", counted: false)?.label,
            "After this turn: \"\(String(repeating: "a", count: 57))...\"")
        XCTAssertEqual(ChatForking.point(items: items, turnID: "t3", counted: true)?.label, "After the last turn")
        XCTAssertNil(ChatForking.point(items: items, turnID: "missing", counted: true))
        let presentation = ChatPresentation()
        presentation.replace(items + [turn("t4", state: "running").chatItem], info: nil)
        XCTAssertEqual(presentation.lastSettledTurnID, "t3")
    }

    func testPayloadSendsOnlyWhatDiffersFromTheOriginal() {
        let selection = info["selection"]!
        let same = ChatForking.payload(
            chatID: "chat", turnID: "t1", title: "  Chat (fork) ", shape: .node, origin: .node, worktree: nil,
            original: ("claude", selection), chosen: ("claude", selection))
        XCTAssertEqual(
            same, .object(["chatId": .string("chat"), "turnId": .string("t1"), "title": .string("Chat (fork)")]))

        let codex: JSONValue = .object(["model": .string("gpt"), "options": .object([:])])
        let other = ChatForking.payload(
            chatID: "chat", turnID: "t1", title: "Fork", shape: .view, origin: .node,
            worktree: (branch: " fork-branch ", filesAfterTurn: true), original: ("claude", selection),
            chosen: ("codex", codex))
        XCTAssertEqual(other["asView"], .bool(true))
        XCTAssertEqual(other["provider"], .string("codex"))
        XCTAssertEqual(other["selection"], codex)
        XCTAssertEqual(other["worktree"], .object(["branch": .string("fork-branch")]))
        XCTAssertEqual(other["filesAfterTurn"], .bool(true))

        // A view forks into a view by default, so nothing asks for one.
        let view = ChatForking.payload(
            chatID: "chat", turnID: "t1", title: "Fork", shape: .view, origin: .view,
            worktree: (branch: "b", filesAfterTurn: false), original: ("claude", selection),
            chosen: ("claude", .null))
        XCTAssertNil(view["asView"])
        XCTAssertNil(view["selection"])
        XCTAssertNil(view["filesAfterTurn"])
    }

    func testShapesOriginsAndBranches() {
        XCTAssertEqual(ChatForking.shapes(origin: .node), [.node, .view])
        XCTAssertEqual(ChatForking.shapes(origin: .view), [.view])
        XCTAssertEqual(ChatForking.shapes(origin: nil), [])
        let views: [JSONValue] = [
            .object(["id": .string("chat-view"), "kind": .string("chat"), "name": .string("Research")]),
            .object([
                "id": .string("canvas"), "kind": .string("canvas"),
                "nodes": .array([.object(["id": .string("node"), "kind": .string("chat"), "title": .string("Build")])]),
            ]),
        ]
        XCTAssertEqual(ChatForking.origin(in: ProjectWire.stored(views), chatID: "chat-view")?.shape, .view)
        XCTAssertEqual(ChatForking.origin(in: ProjectWire.stored(views), chatID: "node")?.title, "Build")
        XCTAssertNil(ChatForking.origin(in: ProjectWire.stored(views), chatID: "gone"))
        XCTAssertEqual(ChatForking.branchRefusal("  ", taken: []), "Name the branch")
        XCTAssertEqual(ChatForking.branchRefusal("main ", taken: ["main"]), "Name already taken")
        XCTAssertNil(ChatForking.branchRefusal("fork", taken: ["main"]))
    }

    func testFindsForksPerTurnOfThisChat() {
        let chats: [JSONValue] = [
            fork("a", of: "chat", after: "t1"), fork("b", of: "chat", after: "t1"), fork("c", of: "chat", after: "t2"),
            fork("d", of: "other", after: "t1"), .object(["chatId": .string("plain")]),
        ]
        XCTAssertEqual(ChatForking.forks(chats: chats, chatID: "chat"), ["t1": ["a", "b"], "t2": ["c"]])
        XCTAssertEqual(ChatForking.forksLabel(1), "A fork after this turn")
        XCTAssertEqual(ChatForking.forksLabel(3), "3 forks after this turn")
    }

    func testSummaryNoteFoldsAfterItsFirstLine() {
        let parts = ChatForking.noteParts("Summary from fork Build (node n)\n\nChanged the parser.\n")
        XCTAssertEqual(parts.head, "Summary from fork Build (node n)")
        XCTAssertEqual(parts.rest, "Changed the parser.")
        XCTAssertEqual(ChatForking.noteParts("One line").rest, "")
    }

    func testNoteOfAnExtensionThatSetTheChatNamesItAndLeavesOtherNotesAlone() {
        let note = "The extension \"Ruimte\" set this chat to Claude Opus 5.5, effort High"
        XCTAssertEqual(ChatForking.noteText(note), note)
        let older = "Ruimte set this chat to Claude Opus 5.5, effort High"
        XCTAssertEqual(ChatForking.noteText(older), older)
    }

    @MainActor func testMessageIndexListsPersonMessagesAndWakeTurns() {
        let presentation = ChatPresentation()
        presentation.replace(
            [
                turn("t1", state: "done"), user("u1", turn: "t1", text: "Hello"),
                turn("t2", state: "done").setting("origin", .string("agent")).setting(
                    "taskIds", .array([.string("task")])),
                turn("t3", state: "done").setting("origin", .string("agent")),
                turn("t4", state: "done"),
                user("u4", turn: "t4", text: "").setting(
                    "attachments",
                    .array([
                        .object([
                            "id": .string("a"), "name": .string("a.png"), "mime": .string("image/png"),
                            "size": .number(1),
                            "path": .string("/tmp/a.png"),
                        ])
                    ])),
            ].map(\.chatItem), info: chat(info))
        let marks = ChatForking.marks(entries: presentation.entries)
        XCTAssertEqual(marks.map(\.id), ["u1", "start-t2", "u4"])
        XCTAssertEqual(marks.map(\.kind), [.person, .wake, .person])
        XCTAssertEqual(marks.map(\.turnID), ["t1", "t2", "t4"])
        XCTAssertEqual(marks.last?.text, "a.png")
        XCTAssertEqual(marks[1].text, "Woken by a task")

        let request = presentation.scrollRequest
        presentation.reveal(entryID: "u1")
        XCTAssertEqual(presentation.requestedItemID, "u1")
        XCTAssertEqual(presentation.scrollRequest, request + 1)
        XCTAssertNil(presentation.forkRefusal(turnID: "t1"))
    }

    @MainActor func testChatModelMarksTurnsWithTheForksItFinds() async {
        let machine = ForkListMachine()
        let model = ChatModel(client: machine, chatID: "chat")
        XCTAssertTrue(model.presentation.forkable)
        await model.refreshForks()
        XCTAssertEqual(model.presentation.forks, ["t1": ["fork"]])
        machine.fails = true
        await model.refreshForks()
        XCTAssertEqual(model.presentation.forks, ["t1": ["fork"]])
    }

    private func chat(_ info: JSONValue) -> ChatInfo { ChatWire.info(info.objectValue ?? [:]).chatInfo }

    private func turn(_ id: String, state: String) -> JSONValue {
        ChatWire.item([
            "id": .string(id), "kind": .string("turn"), "turnId": .string(id), "state": .string(state),
            "createdAt": .number(1),
        ])
    }

    private func user(_ id: String, turn: String, text: String) -> JSONValue {
        ChatWire.item([
            "id": .string(id), "kind": .string("user"), "turnId": .string(turn), "text": .string(text),
            "createdAt": .number(1),
        ])
    }

    private func fork(_ id: String, of chatID: String, after turnID: String) -> JSONValue {
        .object([
            "chatId": .string(id),
            "forkOf": .object(["chatId": .string(chatID), "turnId": .string(turnID), "at": .number(1)]),
        ])
    }
}

@MainActor private final class ForkListMachine: MachineRequesting {
    var fails = false

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        XCTAssertEqual(type, .chatList)
        if fails { throw MachineClientError.server(code: "internal", message: "Failed") }
        return .object([
            "chats": .array([
                .object([
                    "chatId": .string("fork"),
                    "forkOf": .object(["chatId": .string("chat"), "turnId": .string("t1"), "at": .number(1)]),
                ])
            ])
        ])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
}
