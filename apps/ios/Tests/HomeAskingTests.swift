import Foundation
import RuimtePulsar
import RuimteTransport
import Testing

@testable import Ruimte

enum HomeAskingWire {
    static func agent(_ id: String, _ title: String) -> ChatInfoSubagentsItem {
        ChatInfoSubagentsItem(id: id, toolUseId: id, title: title, status: .running, childId: id)
    }

    static func app(_ chat: String) -> JSONValue {
        .object([
            "requestId": .string("app-\(chat)"), "nodeId": .string(chat), "surface": .string("chat"),
            "nodeTitle": .null, "projectId": .null, "projectName": .null,
            "app": .object(["name": .string("Numbers"), "bundleId": .string("com.apple.Numbers")]),
            "command": .string("open"), "createdAt": .number(1), "expiresAt": .number(601),
        ])
    }

    static func question(_ ids: [String]) -> JSONValue {
        .object([
            "requestId": .string("ask"), "itemId": .string("ask"), "kind": .string("question"),
            "createdAt": .number(5),
            "question": .object([
                "questions": .array(
                    ids.map {
                        .object([
                            "id": .string($0), "header": .string($0), "question": .string("Which \($0)?"),
                            "choices": .array([.object(["label": .string("One"), "description": .string("")])]),
                            "multiSelect": .bool(false),
                        ])
                    })
            ]),
        ])
    }
}

/// What the chats of Home ask, which no project lists.
@Suite(.serialized) @MainActor struct HomeAskingTests {
    private let machine = Machine(
        id: "mac-\(UUID().uuidString)", name: "MacBook Pro", icon: nil, publicKey: String(repeating: "A", count: 43),
        brokerUrl: "wss://broker.test", lastSeenAt: nil)
    private let lone = LoneMachine()
    private let now = NowModel()
    private let session: SharedMachineSession

    init() {
        lone.runtime.machines = [machine]
        now.reconcile(runtime: lone.runtime)
        session = lone.runtime.session(for: machine)
    }

    private func stop() {
        now.stop()
        lone.connections.disconnectAll()
    }

    private func chat(_ id: String) -> HomeChat { HomeChat(projectID: "chats", chatID: id) }

    private var standing: HomeStanding {
        HomeStanding(machineID: machine.id, last: chat("last"), replaced: [chat("before")])
    }

    private func tell(_ id: String, _ status: String, _ fields: [String: JSONValue] = [:]) {
        let info = ChatWire.info(fields.merging(["chatId": .string(id), "status": .string(status)]) { $1 })
        session.attention.receive(chat: id, info: info.chatInfo)
    }

    private func agents(_ ids: [String: String]) -> JSONValue {
        .array(
            ids.map { id, title in
                .object([
                    "id": .string(id), "toolUseId": .string(id), "title": .string(title), "status": .string("running"),
                    "childId": .string(id),
                ])
            })
    }

    private var needsYou: [HomeWait] { now.home(with: ScheduledBoard(), of: standing).needsYou }
    private var badge: Int { now.attention(with: ScheduledBoard(), of: standing) }

    @Test func aReplacedChatStandsInNeedsYouOnlyWhileItAsks() throws {
        defer { stop() }
        tell("before", "running")
        #expect(needsYou.isEmpty)
        tell("before", "needs-you", ["requests": .array([HomeAskingWire.question(["year"])])])
        let entry = try #require(needsYou.first?.entry)
        #expect(entry.title == "Earlier question")
        #expect(entry.ofHome && entry.requestChatID == "before")
        #expect(now.request(of: entry)?.inlineQuestion?.text == "Which year?")
        #expect(badge == 1)
        tell("before", "running")
        #expect(needsYou.isEmpty && badge == 0)
        tell("before", "needs-you", ["suggestedTitle": .string("Release notes")])
        #expect(needsYou.first?.entry.title == "Release notes")
    }

    /// The amber button of a page over Home, and what it opens.
    @Test func aReplacedChatWaitsUnderTheButtonOfOtherPages() {
        defer { stop() }
        tell("last", "needs-you")
        tell("before", "running")
        #expect(now.board(of: standing).needsYou.isEmpty)
        tell("before", "needs-you", ["requests": .array([HomeAskingWire.question(["year"])])])
        #expect(now.board(of: standing).needsYou.map(\.target.itemID) == ["before"])
        #expect(now.board(of: nil).needsYou.isEmpty)
    }

    /// Codex counts its requests from zero in every chat.
    @Test func anAnswerLeavesTheSameRequestOfAnotherChatStanding() async {
        defer { stop() }
        let two = HomeStanding(machineID: machine.id, last: nil, replaced: [chat("before"), chat("other")])
        for id in ["before", "other"] {
            tell(id, "needs-you", ["requests": .array([HomeAskingWire.question(["year"])])])
        }
        await now.answers.send(
            .chatAnswer, payload: .object([:]),
            key: NowAnswers.key(machineID: machine.id, chatID: "before", requestID: "ask"), client: ScriptedMachine())
        let asked = now.board(of: two).needsYou.filter { now.request(of: $0) != nil }
        #expect(asked.map(\.target.itemID) == ["other"])
    }

    @Test func theLastChatCountsOnTheBadgeAndHasNoCard() {
        defer { stop() }
        tell("last", "needs-you", ["requests": .array([HomeAskingWire.question(["year"])])])
        #expect(needsYou.isEmpty, "It asks at the prompt box")
        #expect(badge == 1)
        tell("before", "needs-you")
        #expect(badge == 2)
    }

    @Test func anAgentUnderAReplacedChatIsAnsweredInItsOwnChat() throws {
        defer { stop() }
        tell("before", "running", ["subagents": agents(["helper": "Read the logs"])])
        tell("helper", "running", ["subagents": agents(["deeper": "Read one log"])])
        tell("deeper", "needs-you", ["requests": .array([HomeAskingWire.question(["log"])])])
        let wait = try #require(needsYou.first)
        #expect(wait.entry.requestChatID == "deeper")
        #expect(wait.asks == "Read one log")
        #expect(wait.entry.title == "Earlier question")
    }

    /// A fork copies the rows of its original, and those keep the first agent of a task.
    @Test func aTaskThatWentToAnotherAgentIsFollowedThere() throws {
        defer { stop() }
        let row: JSONValue = .object([
            "id": .string("task-t1"), "toolUseId": .string("task-t1"), "title": .string("Read the logs"),
            "status": .string("running"), "origin": .string("ruimte"), "childId": .string("previous"),
        ])
        let fork: JSONValue = .object(["chatId": .string("origin"), "turnId": .string("turn"), "at": .number(15)])
        tell("before", "running", ["subagents": .array([row]), "forkOf": fork])
        for id in ["previous", "now"] {
            tell(id, "needs-you", ["requests": .array([HomeAskingWire.question(["log"])])])
        }
        #expect(session.askers(under: "before").map(\.chatID) == ["before"], "The task is not known yet")
        #expect(needsYou.isEmpty)

        session.tasks.put(TaskWire.task("t1", parent: "origin", child: "now"))
        #expect(session.askers(under: "before").map(\.chatID) == ["before", "now"])
        #expect(try #require(needsYou.first).entry.requestChatID == "now")
    }

    /// An app an agent asks for leaves its chat running.
    @Test func aCardForAnAppCountsWithoutAStatus() throws {
        defer { stop() }
        tell("before", "running")
        tell("last", "running")
        session.proposals.setApps(
            ComputerApprovals(approvals: .array([HomeAskingWire.app("before"), HomeAskingWire.app("last")])))
        let entry = try #require(needsYou.first?.entry)
        #expect(entry.cards.map(\.chatID) == ["before"])
        #expect(needsYou.count == 1)
        #expect(badge == 2)
    }

    @Test func aSnoozedOneIsQuiet() {
        defer {
            session.snoozes.clear("before")
            stop()
        }
        tell("before", "needs-you")
        session.snoozes.snooze("before", until: .distantFuture)
        #expect(needsYou.isEmpty && badge == 0)
        let snoozed = now.home(with: ScheduledBoard(), of: standing).entries(in: .snoozed)
        #expect(snoozed.map(\.target.itemID) == ["before"], "The snooze can still be ended")
    }

    private static let queue: JSONValue = .array(
        ["Write the notes", "Tag the release"].enumerated().map { index, text in
            .object(["id": .string("task-\(index)"), "text": .string(text), "createdAt": .number(1)])
        })

    @Test func aReplacedChatStandsInNeedsYouWhileItHoldsTasks() throws {
        defer {
            session.snoozes.clear("before")
            stop()
        }
        tell("before", "running", ["activeTurnId": .string("turn"), "queue": Self.queue])
        #expect(needsYou.isEmpty, "They go out by themselves")
        tell("before", "idle", ["queue": Self.queue, "queueAsked": .object(["turnId": .string("turn")])])
        let entry = try #require(needsYou.first?.entry)
        #expect(entry.ofHome && entry.askLine == "2 tasks wait")
        #expect(entry.heldTasks?.messages.map(\.text) == ["Write the notes", "Tag the release"])
        #expect(badge == 1)
        session.snoozes.snooze("before", until: .distantFuture)
        #expect(needsYou.isEmpty && badge == 0)
        session.snoozes.clear("before")
        tell("before", "idle", ["queue": Self.queue, "queuePaused": .bool(true)])
        #expect(needsYou.count == 1, "A person paused the list")
        tell("before", "idle", ["queue": .array([])])
        #expect(needsYou.isEmpty && badge == 0)
    }

    @Test func theChatsOfAnotherMachineHomeWasOnStandInNeedsYouToo() {
        defer { stop() }
        tell("last", "needs-you", ["requests": .array([HomeAskingWire.question(["year"])])])
        tell("before", "needs-you")
        let elsewhere = HomeStanding(machineID: "mini", elsewhere: [machine.id: [chat("last"), chat("before")]])
        let board = now.home(with: ScheduledBoard(), of: elsewhere)
        #expect(board.needsYou.map(\.entry.target.itemID) == ["last", "before"])
        #expect(now.attention(with: ScheduledBoard(), of: elsewhere) == 2)
    }

    /// The machine puts a chat at rest out of memory, so it is loaded before anything is asked of it.
    @Test func goingOnAndRemovingLoadTheChatFirst() async throws {
        let info = ChatWire.info(["queue": Self.queue, "queuePaused": .bool(true)]).chatInfo
        let held = try #require(HeldTasks(info))
        let client = ScriptedMachine()
        let run = ChatRun(provider: "claude", cwd: "/chats", running: false, turns: 1)
        let chat = HeldTasksChat(client: client, chatID: "before", run: run, account: nil)
        try await chat.goOn(held, seq: 7)
        #expect(client.requests == [.chatCreate, .chatStopQueue])
        #expect(
            client.sent.last?.payload
                == .object(["chatId": .string("before"), "stops": .bool(false), "seq": .number(7)]))
        client.refusals = [.chatStopQueue: "request-not-found"]
        await #expect(throws: HeldTasksChanged.self) { try await chat.goOn(held, seq: 7) }
        client.refusals = [.chatUnqueue: "request-not-found"]
        try await chat.remove(held)
        #expect(client.requests.suffix(3) == [.chatCreate, .chatUnqueue, .chatUnqueue], "Another device was first")
    }

    @Test func theHoldIsReadWithThePlaceItWasReadAt() async throws {
        let info = ChatWire.info(["queue": Self.queue, "queuePaused": .bool(true)])
        let client = ScriptedMachine([
            .chatAttach: { _ in .object(["info": info, "items": .array([]), "seq": .number(7)]) }
        ])
        let run = ChatRun(provider: "claude", cwd: "/chats", running: false, turns: 1)
        let read = try await HeldTasksChat(client: client, chatID: "before", run: run, account: nil).read()
        #expect(read == HeldTasksRead(hold: HeldTasks.Hold(info.chatInfo), seq: 7, question: nil))
    }

    /// The queue skips a message the agent never got, so the tasks behind it would go out ahead of it.
    @Test(arguments: [1, 2]) func messagesTheAgentNeverGotGoOutBeforeTheTasks(missed: Int) async throws {
        let steered = (0..<missed).map { index in
            JSONValue.object([
                "id": .string("missed-\(index)"), "text": .string("Use staging only"), "createdAt": .number(1),
                "steering": .bool(true), "undelivered": .string("unsent"),
            ])
        }
        let info = ChatWire.info(["queue": .array(steered + (Self.queue.arrayValue ?? [])), "queuePaused": .bool(true)])
        let held = try #require(HeldTasks(info.chatInfo))
        let client = ScriptedMachine([.chatAttach: { _ in .object(["info": info, "items": .array([])]) }])
        try await HeldTasksChat(client: client, chatID: "before", run: nil, account: nil).goOn(held, seq: 7)
        let sent = client.sent.filter { [.chatStopQueue, .chatSendNow].contains($0.type) }
        #expect(sent.map(\.type) == (missed == 1 ? [.chatSendNow] : [.chatStopQueue, .chatSendNow]))
        #expect(sent.last?.payload["messageId"] == .string("missed-0"))
        if missed > 1 { #expect(sent.first?.payload["stops"] == .bool(true)) }
    }

    @Test func aMessageIsNotSentOnceSomethingElseHoldsTheTasks() async throws {
        let steered: JSONValue = .array([
            .object([
                "id": .string("missed"), "text": .string("Use staging only"), "createdAt": .number(1),
                "steering": .bool(true), "undelivered": .string("unsent"),
            ])
        ])
        let held = try #require(HeldTasks(ChatWire.info(["queue": steered, "queuePaused": .bool(true)]).chatInfo))
        let now = ChatWire.info(["queue": steered, "queuePaused": .bool(true), "queueStops": .bool(true)])
        let client = ScriptedMachine([.chatAttach: { _ in .object(["info": now, "items": .array([])]) }])
        let chat = HeldTasksChat(client: client, chatID: "before", run: nil, account: nil)
        await #expect(throws: HeldTasksChanged.self) { try await chat.goOn(held, seq: 7) }
        #expect(!client.requests.contains(.chatSendNow))
    }

    private func reply(_ text: String, choices: String? = nil) throws -> ChatAssistantItem {
        var fields: [String: JSONValue] = ["id": .string("said"), "kind": .string("assistant"), "text": .string(text)]
        if let choices, let range = text.range(of: choices) {
            let nodes = ["Merge it", "Wait"].map { label in
                JSONValue.object([
                    "type": .string("Choice"), "fallback": .string("\(label)\nWith its context\n"),
                    "children": .array([.object(["type": .string("$text"), "fallback": .string(label)])]),
                ])
            }
            fields["ui"] = .array([
                .object([
                    "id": .string("pick"), "catalogVersion": .number(1), "complete": .bool(true),
                    "start": .number(Double(range.lowerBound.utf16Offset(in: text))),
                    "end": .number(Double(range.upperBound.utf16Offset(in: text))), "defaults": .object([:]),
                    "queries": .object([:]), "diagnostics": .array([]), "fallback": .string(""),
                    "nodes": .array([.object(["type": .string("Choices"), "children": .array(nodes)])]),
                ])
            ])
        }
        guard case .assistant(let item) = try ChatWire.item(fields).decoded(as: ChatItem.self) else {
            throw CancellationError()
        }
        return item
    }

    @Test func theQuestionIsTheParagraphTheReplyEndsWith() throws {
        let asked = try HeldTasks.closingQuestion(reply("The notes are done.\n\nShall I tag it?\n"))
        #expect(asked == HeldTasks.ClosingQuestion(text: "Shall I tag it?"))
        #expect(try HeldTasks.closingQuestion(reply("Look:\n\n```ts\nrun()\n```")).text == nil)
        #expect(try HeldTasks.closingQuestion(reply("  ")).text == nil)
    }

    @Test(arguments: ["Green \u{1F7E2}.\n\nWhat now?\n\n<Choices>", "Green.\n\n<Choices>\n\nWhat now?"])
    func aQuestionComesWithTheLabelsOfItsChoices(text: String) throws {
        let asked = try HeldTasks.closingQuestion(reply(text, choices: "<Choices>"))
        #expect(asked == HeldTasks.ClosingQuestion(text: "What now?", options: ["Merge it", "Wait"]))
    }

    /// The chat opens nowhere, so its card asks every question itself.
    @Test func aRequestWithSeveralQuestionsIsAnsweredOneAfterAnother() throws {
        defer { stop() }
        tell("before", "needs-you", ["requests": .array([HomeAskingWire.question(["year", "month"])])])
        let request = try #require(needsYou.first.flatMap { now.request(of: $0.entry) })
        var draft = NowRequestDraft(reply: "2026", replying: true)
        #expect(draft.take(["year": "2026"], of: request) == nil)
        #expect(draft == NowRequestDraft(given: ["year": "2026"]), "Nothing typed is offered to the next question")
        #expect(draft.take(["month": "May"], of: request) == ["year": "2026", "month": "May"])
    }

    /// Another question would take the chat away, and its card with it.
    @Test(arguments: ["last", "helper"])
    func theBoxStaysWithTheLastChatWhileACardOfItWaits(asker: String) {
        defer { stop() }
        tell("last", "running", ["subagents": agents(["helper": "Read the logs"])])
        #expect(session.cardHolders(under: "last").isEmpty)
        session.proposals.setApps(ComputerApprovals(approvals: .array([HomeAskingWire.app(asker)])))
        #expect(session.cardHolders(under: "last").map(\.chatID) == [asker])

        let box = HomeBoxChats(session: session)
        defer { box.letGo() }
        box.follow(chat: chat("last"), next: chat("next"), held: false)
        #expect(box.boxed?.chatID == "next" && !box.continues)
        box.last?.model.info = ChatWire.info(["chatId": .string("last")]).chatInfo
        box.follow(chat: chat("last"), next: chat("next"), held: true)
        #expect(box.boxed?.chatID == "last" && box.continues)

        box.follow(chat: chat("last"), next: chat("next"), held: false)
        #expect(!box.continues, "The next message is a question again")
    }

    /// Typed over a card, the command already stands in the chat it is about.
    @Test(arguments: [true, false]) func aCommandAboutTheThreadIsInItsComposerWhenItOpens(held: Bool) throws {
        defer { stop() }
        let box = HomeBoxChats(session: session)
        defer { box.letGo() }
        box.follow(chat: chat("last"), next: chat("next"), held: held)
        let boxed = try #require(box.boxed)
        let last = try #require(box.last?.model)
        #expect((boxed === last) == held)
        boxed.draft = "/clear"
        box.passOn("/clear", from: boxed)
        #expect(last.draft == "/clear")
        #expect(held || boxed.draft.isEmpty)
        last.draft = ""
    }

    @Test func whatStandsInAReplacedChatJoinsTheQuestionTheBoxTurnsTo() throws {
        defer { stop() }
        let box = HomeBoxChats(session: session)
        defer { box.letGo() }
        box.follow(chat: chat("gone"), next: chat("next"), held: true)
        let gone = try #require(box.boxed)
        gone.draft = "Show the release"
        box.follow(chat: chat("last"), next: chat("next"), held: false)
        #expect(box.boxed === gone, "The next one was not read yet")
        let next = try #require(session.openChat("next"))
        next.draft = "Something else"
        next.info = ChatWire.info(["chatId": .string("next")]).chatInfo
        box.turn()
        #expect(box.boxed === next)
        #expect(next.draft == "Show the release\n\nSomething else")
        #expect(!gone.composition.hasContent)
        next.draft = ""
    }

    /// Another conversation may take the place of the one the message just moved to, before or after the box got there.
    @Test(arguments: [true, false]) func aMessageGoesAlongWhenItsNextChatIsReplacedToo(boxed: Bool) async throws {
        defer { stop() }
        func read(_ id: String) throws -> ChatModel {
            let model = try #require(session.openChat(id))
            model.info = ChatWire.info(["chatId": .string(id)]).chatInfo
            return model
        }
        let box = HomeBoxChats(session: session)
        defer { box.letGo() }
        box.follow(chat: chat("gone"), next: chat("between"), held: true)
        let gone = try #require(box.boxed)
        await gone.addAttachment(data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        gone.draft += "Show the release"
        gone.sendUncertain = true
        box.follow(chat: chat("last"), next: chat("between"), held: false)
        if boxed {
            _ = try read("between")
            box.turn()
            #expect(box.boxed?.chatID == "between")
        } else {
            HomeBoxChats.carry(from: gone, to: try #require(session.openChat("between")), joining: true)
        }
        box.follow(chat: chat("last"), next: chat("next"), held: false)
        let next = try read("next")
        box.turn()
        #expect(box.boxed === next)
        #expect(next.draft.contains("Show the release") && next.sendUncertain)
        #expect(try next.attachments.map { try Data(contentsOf: $0.url) } == [Data("a".utf8)])
        next.sendUncertain = false
        next.draft = ""
        next.composition.uploads = []
    }

    @Test func aFileStillBeingReadGoesAlongFromAReplacedChat() async throws {
        defer { stop() }
        let box = HomeBoxChats(session: session)
        defer { box.letGo() }
        box.follow(chat: chat("gone"), next: chat("next"), held: true)
        let gone = try #require(box.boxed)
        let id = try #require(gone.composition.reserve("a.txt"))
        box.follow(chat: chat("last"), next: chat("next"), held: false)
        let next = try #require(session.openChat("next"))
        next.info = ChatWire.info(["chatId": .string("next")]).chatInfo
        box.turn()
        await gone.composition.finishImport(id, data: Data("a".utf8), name: "a.txt", mime: "text/plain")
        #expect(next.attachments.map(\.name) == ["a.txt"])
        #expect(next.composition.imports.isEmpty && gone.composition.isEmpty)
        next.composition.uploads = []
    }
}
