import Foundation
import RuimtePulsar
import RuimteTransport
import XCTest

@testable import Ruimte

@MainActor final class ChatSendTests: XCTestCase {
    private var root: URL!
    private var client: ComposerClientFake!
    private var model: ChatModel!

    override func setUp() async throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        client = ComposerClientFake()
        model = ChatModel(client: client, chatID: "chat", machineID: "machine", draftRoot: root)
        model.connected = true
    }

    override func tearDown() async throws {
        await model.composition.flush()
        model = nil
        try? FileManager.default.removeItem(at: root)
    }

    func testSuccessfulSendClearsOnlyTheSubmittedDraft() async throws {
        model.draft = "Read @file.swift using $review and #Related"
        model.mentions = ["file.swift", "deleted.swift"]
        model.skills = ["review"]
        model.composition.chats = [
            ChatDraftReference(id: "related", title: "Related"), ChatDraftReference(id: "erased", title: "Erased"),
        ]
        await model.addAttachment(data: Data("File".utf8), name: "file.txt", mime: "text/plain")
        await model.send()
        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatSend }?.1)
        XCTAssertEqual(payload["mentions"], .array([.string("file.swift")]))
        XCTAssertEqual(payload["skills"], .array([.string("review")]))
        XCTAssertEqual(payload["chats"], .array([.string("related")]))
        XCTAssertEqual(payload.list("attachments").first?["data"], .string(Data("File".utf8).base64EncodedString()))
        XCTAssertFalse(model.composition.hasContent)
        XCTAssertFalse(model.sendUncertain)
        XCTAssertTrue(model.composition.chats.isEmpty)
        XCTAssertFalse(ChatComposition(machineID: "machine", chatID: "chat", root: root).hasContent)
    }

    func testWhatIsTypedWhileTheSendIsPreparedStaysInTheDraft() async throws {
        model.draft = "Show the release"
        await model.send { [model] in model?.draft = "And then" }
        let sent = client.requests.filter { $0.0 == .chatSend }.map { $0.1["text"] }
        XCTAssertEqual(sent, [.string("Show the release")])
        XCTAssertEqual(model.draft, "And then")
    }

    func testOnlyAMessageThatIsSentHereNowTakesTheThreadToItsEnd() async {
        client.replies[.chatSend] = .object(["queued": .bool(true)])
        model.draft = "For later"
        await model.send()
        XCTAssertEqual(model.presentation.latestRequest, 0, "It waits in the queue")
        model.presentation.upsert(ChatWire.item("later", "user", at: 1, ["text": .string("For later")]).chatItem)
        XCTAssertEqual(model.presentation.latestRequest, 0, "The queue or another device sent it")
        client.replies[.chatSend] = .object(["queued": .bool(false)])
        model.draft = "Now"
        await model.send()
        XCTAssertEqual(model.presentation.latestRequest, 1)
        let waiting = ChatInfoQueueItem(id: "waiting", text: "Next", createdAt: 0)
        model.info = queueInfo([waiting])
        await model.queueAction(waiting, sendNow: true)
        XCTAssertEqual(model.presentation.latestRequest, 2)
    }

    /// A timeout while preparing says nothing about the message, which never left.
    func testAFailedPreparationSendsNothingAndPutsTheDraftBack() async throws {
        model.draft = "Show the release"
        await model.send { throw MachineClientError.timeout("home.start") }
        XCTAssertFalse(client.requests.contains { $0.0 == .chatSend })
        XCTAssertEqual(model.draft, "Show the release")
        XCTAssertFalse(model.sendUncertain)
        XCTAssertNotNil(model.sendProblem)
    }

    func testASendJoinsTheTurnOnlyWhereTheProviderTakesItAndFollowsTheMachineUnlessTold() async throws {
        func delivery(steer: Bool, byDefault: Bool, asked: ChatDelivery? = nil) async throws -> JSONValue? {
            model.info = ChatWire.info(["provider": .string("claude")]).chatInfo
            model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(steer)]).providerInfo]
            model.steersByDefault = { byDefault }
            model.draft = "Look at the tests first"
            await model.send(asked)
            return try XCTUnwrap(client.requests.last { $0.0 == .chatSend }?.1)["delivery"]
        }
        let steer = JSONValue.string("steer")
        let queue = JSONValue.string("queue")
        let followed = try await delivery(steer: true, byDefault: true)
        XCTAssertEqual(followed, steer)
        let waiting = try await delivery(steer: true, byDefault: false)
        XCTAssertEqual(waiting, queue)
        let asked = try await delivery(steer: true, byDefault: false, asked: .steer)
        XCTAssertEqual(asked, steer)
        let held = try await delivery(steer: true, byDefault: true, asked: .queue)
        XCTAssertEqual(held, queue)
        let unable = try await delivery(steer: false, byDefault: true, asked: .steer)
        XCTAssertEqual(unable, queue)
    }

    func testAQuoteOfAnotherDeviceIsSentAboveTheTextAndComesBackWhenTheSendFails() async throws {
        model.composition.take(DraftContent(text: "Why?", quote: "One\n\nTwo", quoteSource: "reply"), rev: 1)
        client.failure = .server(code: "refused", message: "No")
        await model.send()
        XCTAssertEqual(model.draft, "Why?")
        XCTAssertEqual(model.composition.quote, "One\n\nTwo")
        client.failure = nil
        await model.send()
        let payload = try XCTUnwrap(client.requests.last { $0.0 == .chatSend }?.1)
        XCTAssertEqual(payload["text"], .string("> One\n>\n> Two\n\nWhy?"))
        XCTAssertEqual(
            payload["quotes"],
            .array([
                .object([
                    "from": .number(0), "to": .number(13),
                    "answer": .object(["from": .number(15), "to": .number(19)]),
                    "source": .object(["kind": .string("reply"), "itemId": .string("reply")]),
                ])
            ]))
        XCTAssertFalse(model.composition.hasContent)
    }

    func testAMessageForTheQueueIsATaskOfTheListAndOneForTheAgentIsNot() async throws {
        func sent(_ values: [String: JSONValue], waiting: [ChatInfoQueueItem] = [], byDefault: Bool = false)
            async throws -> [JSONValue?]
        {
            let queue = try JSONValue(encoding: waiting)
            model.info =
                ChatWire.info(values.merging(["provider": .string("claude"), "queue": queue]) { $1 }).chatInfo
            model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
            model.steersByDefault = { byDefault }
            model.draft = "Look at the tests first"
            await model.send()
            let payload = try XCTUnwrap(client.requests.last { $0.0 == .chatSend }?.1)
            return [payload["delivery"], payload["listed"]]
        }
        client.answered = [.chatMoveQueued, .chatStopQueue]
        let running: [String: JSONValue] = ["activeTurnId": .string("turn")]
        let task = [ChatInfoQueueItem(id: "task", text: "Next", createdAt: 0)]
        let steered = [ChatInfoQueueItem(id: "steered", text: "Now", createdAt: 0, steering: true)]
        let listed: [JSONValue?] = [.string("queue"), .bool(true)]
        let steer: [JSONValue?] = [.string("steer"), nil]

        let behindTheTurn = try await sent(running)
        XCTAssertEqual(behindTheTurn, listed)
        let intoTheTurn = try await sent(running, byDefault: true)
        XCTAssertEqual(intoTheTurn, steer)
        let idle = try await sent([:])
        XCTAssertEqual(idle, [.string("queue"), nil])
        let besideASteeredOne = try await sent([:], waiting: steered)
        XCTAssertEqual(besideASteeredOne, [.string("queue"), nil], "No task waits")
        let paused = try await sent(["queuePaused": .bool(true)], waiting: task)
        XCTAssertEqual(paused, listed)
        let aheadOfThePaused = try await sent(["queuePaused": .bool(true)], waiting: task, byDefault: true)
        XCTAssertEqual(aheadOfThePaused, steer)
        let answered = try await sent(["queueStops": .bool(true)], waiting: task)
        XCTAssertEqual(answered, steer, "The list waits for the person")
    }

    func testASteeredMessageStandsInTheQueueUntilTheThreadHasIt() {
        let waiting = [
            ChatInfoQueueItem(id: "steered", text: "Now", createdAt: 0, steering: true),
            ChatInfoQueueItem(id: "lost", text: "Lost", createdAt: 0, steering: true, undelivered: .unsure),
            ChatInfoQueueItem(id: "task", text: "Next", createdAt: 1),
        ]
        model.info = queueInfo(waiting)
        XCTAssertEqual(model.queue.map(\.id), ["steered", "lost", "task"])
        XCTAssertEqual(model.undelivered, 1)
        XCTAssertEqual(ChatActivity(info: queueInfo(waiting)).queued, 1)
        let taken = ChatWire.item("user-steered", "user", at: 1, ["text": .string("Now")]).chatItem
        model.apply(.item(ChatItemEvent(item: taken)))
        XCTAssertEqual(model.queue.map(\.id), ["lost", "task"])
    }

    /// The machine ends a turn it cannot put a message into, so the button has to say so.
    func testSendNowStopsATurnThatTakesNoMessageIn() throws {
        client.answered = [.chatMoveQueued, .chatStopQueue]
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        let selection = { (model: String) in
            JSONValue.object(["model": .string(model), "options": .object([:])])
        }
        let turn = ChatWire.item(
            "t1", "turn", at: 0, ["state": .string("running"), "selection": selection("opus")]
        ).chatItem
        func stops(_ changes: [String: JSONValue]) -> Bool {
            let running: [String: JSONValue] = [
                "status": .string("running"), "running": .bool(true), "activeTurnId": .string("t1"),
                "permissionMode": .string("default"),
            ]
            model.info = ChatWire.info(running.merging(changes) { _, changed in changed }).chatInfo
            return model.sendNowStops(ChatInfoQueueItem(id: "waiting", text: "Look at the tests", createdAt: 0))
        }
        XCTAssertFalse(stops([:]))
        model.apply(.item(ChatItemEvent(item: turn)))
        XCTAssertFalse(stops([:]))
        XCTAssertTrue(stops(["queuePaused": .bool(true)]))
        XCTAssertTrue(stops(["selection": selection("sonnet")]))
        XCTAssertTrue(stops(["runtimeMode": .string("full-access")]))
        XCTAssertTrue(stops(["account": .string("work")]))
        XCTAssertFalse(stops([:]), "Picked back")
    }

    func testSendNowStopsATurnForACommandAndNotForAPath() {
        client.answered = [.chatMoveQueued, .chatStopQueue]
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        model.info =
            ChatWire.info([
                "status": .string("running"), "running": .bool(true), "activeTurnId": .string("t1"),
                "permissionMode": .string("default"),
                "slashCommands": .array([.string("team/review")]),
            ]).chatInfo
        func stops(_ text: String) -> Bool {
            model.sendNowStops(ChatInfoQueueItem(id: "waiting", text: text, createdAt: 0))
        }
        for command in ["/review", "/review the tests", "/apps/web:deploy", "/apps/web:deploy now", "/team/review"] {
            XCTAssertTrue(stops(command), command)
        }
        for message in ["/src/app.ts fails", "/src/app.ts:12 fails", "Look at /review", "Deploy it"] {
            XCTAssertFalse(stops(message), message)
        }
    }

    /// It leaves as a blockquote, so its first word is no command.
    func testAQuestionThatOpensWithASlashJoinsTheRunningTurn() async throws {
        func sent(_ write: () -> Void) async throws -> JSONValue? {
            write()
            await model.send(.steer)
            return try XCTUnwrap(client.requests.last { $0.0 == .chatSend }?.1)["delivery"]
        }
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        model.info = ChatWire.info(["provider": .string("claude"), "activeTurnId": .string("turn")]).chatInfo

        let one = try await sent {
            model.composition.ask(["/review the tests"], from: "reply")
            model.draft = "Yes"
        }
        XCTAssertEqual(one, .string("steer"))
        let two = try await sent {
            model.composition.ask(["/review the tests", "/deploy"], from: "reply")
            model.draft = "/review the tests\nYes\n/deploy\nNo"
        }
        XCTAssertEqual(two, .string("steer"))
        let command = try await sent { model.draft = "/review the tests" }
        XCTAssertEqual(command, .string("queue"))
    }

    /// The machine only puts a message into a turn whose agent has started, and ends one that has not.
    func testSendNowSaysItStopsATurnThatStillStarts() {
        client.answered = [.chatMoveQueued, .chatStopQueue]
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        let waiting = ChatInfoQueueItem(id: "waiting", text: "Look at the tests", createdAt: 0)
        let turn = { (pending: [String: JSONValue]) in
            ChatItemEvent(
                item: ChatWire.item(
                    "t1", "turn", at: 0, pending.merging(["state": .string("running")]) { $1 }
                ).chatItem)
        }
        func info(_ changes: [String: JSONValue]) -> ChatInfo {
            let running: [String: JSONValue] = [
                "status": .string("running"), "running": .bool(true), "activeTurnId": .string("t1"),
                "permissionMode": .string("default"),
            ]
            return ChatWire.info(running.merging(changes) { $1 }).chatInfo
        }
        model.info = info([:])
        model.apply(.item(turn(["deliveryPending": .bool(true)])))
        XCTAssertTrue(model.sendNowStops(waiting))
        model.apply(.item(turn([:])))
        XCTAssertFalse(model.sendNowStops(waiting))
        // Claude Code never says it took a slash command, so the mark stays until the turn ends.
        let work: [(String, [String: JSONValue])] = [
            ("assistant", ["text": .string("On it"), "streaming": .bool(true)]),
            ("thinking", ["text": .string("Hm"), "streaming": .bool(true)]),
        ]
        for (kind, fields) in work {
            let id = "t-" + kind
            model.info = info(["activeTurnId": .string(id)])
            let pending = ChatWire.item(
                id, "turn", at: 1, ["state": .string("running"), "deliveryPending": .bool(true)])
            model.apply(.item(ChatItemEvent(item: pending.chatItem)))
            XCTAssertTrue(model.sendNowStops(waiting), kind)
            let item = ChatWire.item(kind, kind, at: 2, fields.merging(["turnId": .string(id)]) { $1 })
            model.apply(.item(ChatItemEvent(item: item.chatItem)))
            XCTAssertFalse(model.sendNowStops(waiting), kind)
        }
        model.info = info([:])
        model.apply(
            .item(
                ChatItemEvent(
                    item: ChatWire.item(
                        "answer", "assistant", at: 3,
                        ["turnId": .string("t1"), "text": .string("Half"), "streaming": .bool(false)]
                    ).chatItem)))
        model.apply(.item(turn(["resumePending": .bool(true)])))
        XCTAssertTrue(model.sendNowStops(waiting), "Taken up again after it had worked")
    }

    /// A compaction and a turn from before the loaded messages bring no mark of their own start.
    func testSendNowSaysItStopsATurnWhoseProcessStillStarts() {
        client.answered = [.chatMoveQueued, .chatStopQueue]
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        let waiting = ChatInfoQueueItem(id: "waiting", text: "Look at the tests", createdAt: 0)
        func run(_ id: String, _ fields: [String: JSONValue] = [:]) {
            let running: [String: JSONValue] = [
                "status": .string("running"), "running": .bool(true), "activeTurnId": .string(id),
            ]
            model.info = ChatWire.info(running.merging(fields) { $1 }).chatInfo
        }
        for id in ["compaction", "unloaded"] {
            if id == "compaction" {
                let turn = ChatWire.item(id, "turn", at: 0, ["state": .string("running")])
                model.apply(.item(ChatItemEvent(item: turn.chatItem)))
            }
            run(id, ["running": .bool(false)])
            XCTAssertTrue(model.sendNowStops(waiting), id)
            run(id)
            XCTAssertTrue(model.sendNowStops(waiting), id)
            run(id, ["permissionMode": .string("default")])
            XCTAssertFalse(model.sendNowStops(waiting), id)
        }
    }

    func testAMessageOpenInTheComposerIsNeitherSentNorRemoved() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        let next = ChatInfoQueueItem(id: "next", text: "Next", createdAt: 1)
        model.info = queueInfo([queued, next])
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        await model.queueAction(queued)
        await model.queueAction(queued, sendNow: true)
        XCTAssertTrue(client.requests.isEmpty)
        XCTAssertEqual(model.queue.map(\.id), ["queued", "next"])
        await model.queueAction(next)
        XCTAssertEqual(client.requests.map(\.0), [.chatUnqueue])
        model.cancelQueueEdit()
        await model.queueAction(queued)
        XCTAssertTrue(model.queue.isEmpty)
    }

    /// It leaves as a blockquote, which ends the block, so the answers under it are ordinary text.
    func testAnOpenCodeBlockInAQuestionSaysNothingAboutItsAnswer() {
        let question = "Run this\n```sh\nmake"
        model.composition.ask([question, "Two"], from: "reply")
        model.draft = question + "\nSee @fi\nTwo\nNo"
        model.composition.selection = NSRange(location: (question as NSString).length + 8, length: 0)
        XCTAssertEqual(model.draftQuery?.text, "fi")
        model.chooseSuggestion(ChatSuggestion(kind: "@", value: "file.swift", title: "file.swift", detail: ""))
        XCTAssertEqual(model.draft, question + "\nSee @file.swift \nTwo\nNo")
        XCTAssertEqual(model.composition.tokens.map(\.value), ["file.swift"])

        model.draft = question + "\n```\nSee @file.swift\nTwo\nNo"
        XCTAssertEqual(model.composition.tokens, [], "A block of the answer itself")
    }

    func testAQueuedMessageKeepsItsQuotesWhenItIsEdited() async throws {
        let text = "Before\n\n> One\n\nYes\n\n> Two\n\nNo\n\n---\n\nAfter"
        let quote = { (from: Int64, answer: Int64, id: String) in
            ChatInfoQueueItemQuotesItem(
                from: from, to: from + 5, answer: .init(from: answer, to: id == "a" ? answer + 3 : answer + 2),
                source: .init(itemId: id))
        }
        let queued = ChatInfoQueueItem(
            id: "queued", text: text, createdAt: 0, quotes: [quote(8, 15, "a"), quote(20, 27, "b")])
        model.info = queueInfo([queued])
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "Before\nOne\nYes\nTwo\nNo\nAfter")
        let place = (model.draft as NSString).range(of: "Yes")
        model.draft = (model.draft as NSString).replacingCharacters(in: place, with: "Yes, now")
        await model.send()
        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatEditQueued }?.1)
        let sent = payload.text("text")
        XCTAssertEqual(sent, "Before\n\n> One\n\nYes, now\n\n> Two\n\nNo\n\n---\n\nAfter")
        let quotes = ChatQuote.read(payload["quotes"])
        XCTAssertEqual(quotes.map(\.source?.itemId), ["a", "b"])
        XCTAssertEqual(
            quotes.map { (sent as NSString).substring(with: $0.answer!.range) }, ["Yes, now", "No"])
    }

    private func pickTwoPlans() {
        model.referenceSource = ChatReferenceSource(
            items: {
                [
                    ChatReferable(id: "first", name: "Plan", kind: "drawing", group: .views),
                    ChatReferable(id: "second", name: "Plan", kind: "drawing", group: .views),
                ]
            }, viewReferences: { true })
    }

    func testAMessageGoesOutWithTheNamesItsTextSpellsItsReferencesBy() async throws {
        pickTwoPlans()
        model.composition.references = [
            ChatDraftReference(id: "first", title: "Plan"), ChatDraftReference(id: "second", title: "Plan 2"),
            ChatDraftReference(id: "erased", title: "Erased"),
        ]
        model.draft = "Compare #Plan with #Plan 2"
        await model.send()
        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatSend }?.1)
        XCTAssertEqual(payload["references"], .array([.string("first"), .string("second")]))
        XCTAssertEqual(
            payload["referenceNames"], .object(["first": .string("Plan"), "second": .string("Plan 2")]))
    }

    func testAQueuedMessageKeepsTwoReferencesOfOneNameApartWhenItIsEdited() async throws {
        pickTwoPlans()
        let queued = ChatInfoQueueItem(
            id: "queued", text: "Compare #Plan with #Plan 2", createdAt: 0, references: ["first", "second"],
            referenceNames: ["first": "Plan", "second": "Plan 2"])
        model.info = queueInfo([queued])
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "Compare #Plan with #Plan 2")
        XCTAssertEqual(model.composition.references.map(\.title), ["Plan", "Plan 2"])
        await model.send()
        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatEditQueued }?.1)
        XCTAssertEqual(payload["references"], .array([.string("first"), .string("second")]))
        XCTAssertEqual(
            payload["referenceNames"], .object(["first": .string("Plan"), "second": .string("Plan 2")]))
    }

    func testTypingAndImportingDuringSendRetainsNewWork() async throws {
        model.draft = "First"
        await model.addAttachment(data: Data("First".utf8), name: "first.txt", mime: "text/plain")
        client.holdSend = true
        let sending = Task { await model.send() }
        await client.waitForSend()
        XCTAssertTrue(ChatComposition(machineID: "machine", chatID: "chat", root: root).deliveryUncertain)
        model.draft = "Second"
        await model.addAttachment(data: Data("Second".utf8), name: "second.txt", mime: "text/plain")
        await model.send()
        XCTAssertEqual(client.requests.filter { $0.0 == .chatSend }.count, 1)
        client.finishSend()
        await sending.value
        XCTAssertEqual(model.draft, "\(ChatAttachmentText.object) Second")
        XCTAssertEqual(model.attachments.map(\.name), ["second.txt"])
        XCTAssertFalse(model.sendUncertain)
    }

    func testTypingOnDuringSendLeavesOnlyWhatWasTypedSince() async throws {
        model.draft = "Read @file.swift"
        model.mentions = ["file.swift"]
        client.holdSend = true
        let sending = Task { await model.send() }
        await client.waitForSend()
        model.draft += " and this"
        client.finishSend()
        await sending.value
        XCTAssertEqual(model.draft, " and this")
        XCTAssertTrue(model.mentions.isEmpty)
    }

    func testARefusedMessageComesBackAboveWhatWasTypedSince() async throws {
        model.draft = "First @file.swift"
        model.mentions = ["file.swift"]
        await model.addAttachment(data: Data("First".utf8), name: "first.txt", mime: "text/plain")
        let first = model.draft
        client.holdSend = true
        let sending = Task { await model.send() }
        await client.waitForSend()
        XCTAssertEqual(model.draft, "")
        XCTAssertTrue(model.attachments.isEmpty)
        model.draft = "Second"
        model.composition.selection = NSRange(location: 3, length: 0)
        client.failSend(.server(code: "invalid", message: "Refused"))
        await sending.value
        XCTAssertEqual(model.draft, first + "\n\nSecond")
        XCTAssertEqual(model.composition.selection.location, (first as NSString).length + 2 + 3)
        XCTAssertEqual(model.mentions, ["file.swift"])
        XCTAssertEqual(model.sendProblem, "Refused")
        XCTAssertTrue(model.canSend)
        let file = try XCTUnwrap(model.attachments.first)
        XCTAssertEqual(try Data(contentsOf: file.url), Data("First".utf8))
        XCTAssertEqual(model.composition.pills.map(\.upload), [file.id])
    }

    func testAnAppThatEndsDuringSendKeepsTheMessageAndWhatWasTypedSince() async throws {
        model.draft = "First"
        await model.addAttachment(data: Data("First".utf8), name: "first.txt", mime: "text/plain")
        let first = model.draft
        client.holdSend = true
        let sending = Task { await model.send() }
        await client.waitForSend()
        model.draft = "Second"
        await model.composition.flush()

        let reopened = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        XCTAssertEqual(reopened.text, first + "\n\nSecond")
        XCTAssertTrue(reopened.deliveryUncertain)
        let file = try XCTUnwrap(reopened.uploads.first)
        XCTAssertEqual(try Data(contentsOf: file.url), Data("First".utf8))
        client.finishSend()
        await sending.value
    }

    func testTimeoutRetainsDraftAndRequiresCheckingAfterReopening() async {
        model.draft = "Keep this"
        client.failure = MachineClientError.timeout("chat.send")
        await model.send()
        XCTAssertTrue(model.sendUncertain)
        XCTAssertFalse(model.canSend)
        XCTAssertEqual(model.draft, "Keep this")
        let restored = ChatModel(client: client, chatID: "chat", machineID: "machine", draftRoot: root)
        XCTAssertTrue(restored.sendUncertain)
        XCTAssertNotNil(restored.sendProblem)
    }

    func testDefiniteServerRejectionAllowsRetry() async {
        model.draft = "Keep this"
        client.failure = MachineClientError.server(code: "invalid", message: "Refused")
        await model.send()
        XCTAssertEqual(model.sendProblem, "Refused")
        XCTAssertFalse(model.sendUncertain)
        XCTAssertTrue(model.canSend)
        client.failure = nil
        await model.send()
        XCTAssertTrue(model.draft.isEmpty)
        XCTAssertNil(model.sendProblem)
    }

    func testAPickedWayHoldsWhereTheListWaitsForThePerson() {
        client.answered = [.chatMoveQueued, .chatStopQueue]
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        let task = try! JSONValue(encoding: [ChatInfoQueueItem(id: "task", text: "Next", createdAt: 0)])
        model.draft = "Look at the tests"
        for fields: [String: JSONValue] in [["queueStops": .bool(true)], ["queuePaused": .bool(true)]] {
            model.info = ChatWire.info(fields.merging(["queue": task]) { $1 }).chatInfo
            XCTAssertEqual(model.destination(.queue).delivery, .queue)
            XCTAssertTrue(model.destination(.queue).listed)
            XCTAssertEqual(model.destination(.steer).delivery, .steer)
            XCTAssertFalse(model.destination(.steer).listed)
        }
        model.info = ChatWire.info(["queueStops": .bool(true), "queue": task]).chatInfo
        XCTAssertEqual(model.destination().delivery, .steer, "Without a pick it is the answer")
    }

    /// The pick belongs to the message that failed, and goes with its error.
    func testAnErrorThatIsGoneTakesThePickAlong() async {
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        model.info = ChatWire.info(["provider": .string("claude"), "activeTurnId": .string("turn")]).chatInfo
        for gone in [{ self.model.sendProblem = nil }, { self.model.sendProblem = "Already sent." }] {
            model.draft = "Keep this"
            client.failure = .server(code: "invalid", message: "Refused")
            await model.send(.steer)
            gone()
            client.failure = nil
            await model.sendAgain()
            XCTAssertEqual(client.requests.last?.1["delivery"], .string("queue"))
        }
    }

    func testSendingAgainGoesTheWayThatWasPicked() async {
        model.providers = [ProviderWire.provider("claude", capabilities: ["steer": .bool(true)]).providerInfo]
        model.info = ChatWire.info(["provider": .string("claude"), "activeTurnId": .string("turn")]).chatInfo
        let refused = MachineClientError.server(code: "invalid", message: "Refused")
        func deliveries() -> [JSONValue?] { client.requests.map { $0.1["delivery"] } }
        model.draft = "Keep this"
        client.failure = refused
        await model.send(.steer)
        await model.sendAgain()
        client.failure = nil
        await model.sendAgain()
        XCTAssertEqual(deliveries(), Array(repeating: .string("steer"), count: 3))

        client.requests = []
        client.failure = refused
        model.draft = "Left to the setting"
        await model.send()
        client.failure = nil
        await model.sendAgain()
        XCTAssertEqual(deliveries(), Array(repeating: .string("queue"), count: 2))
    }

    func testUnreadableSendResponseDoesNotInviteADuplicate() async {
        model.draft = "Keep this"
        client.failure = MachineClientError.invalid("Unreadable response")
        await model.send()
        XCTAssertTrue(model.sendUncertain)
        XCTAssertFalse(model.canSend)
        XCTAssertEqual(model.draft, "Keep this")
    }

    func testPendingOrFailedImportPreventsSendingAndOfflineDraftStillSaves() async throws {
        model.draft = "Attach this"
        let id = try XCTUnwrap(model.composition.reserve("File"))
        XCTAssertFalse(model.canSend)
        model.composition.failImport(id, error: DraftFailure("Could not import"))
        XCTAssertFalse(model.canSend)
        model.composition.imports.removeAll()
        XCTAssertTrue(model.canSend)
        model.connected = false
        model.draft += " offline"
        await model.send()
        await model.composition.flush()
        XCTAssertTrue(client.requests.isEmpty)
        XCTAssertEqual(ChatComposition(machineID: "machine", chatID: "chat", root: root).text, "Attach this offline")
    }

    func testEditingQueueMergesDraftAndPreservesContext() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", skills: ["review"], createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "Earlier\n\nNew thought")
        XCTAssertEqual(model.skills, ["review"])
        XCTAssertTrue(model.queue.isEmpty)
        XCTAssertEqual(client.requests.first?.0, .chatUnqueue)
        XCTAssertNil(model.queueProblem)
    }

    func testFailedUnqueueDoesNotChangeEitherMessage() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        client.failure = MachineClientError.server(code: "not-queued", message: "Already sent")
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "New thought")
        XCTAssertEqual(model.queue, [queued])
        XCTAssertNotNil(model.queueProblem)
        XCTAssertFalse(model.queueBusy)
    }

    func testInterruptedUnqueueKeepsALocalCopyAndRequiresChecking() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        client.failure = MachineClientError.disconnected
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "Earlier\n\nNew thought")
        XCTAssertTrue(model.sendUncertain)
        XCTAssertNotNil(model.queueProblem)
        let restored = ChatComposition(machineID: "machine", chatID: "chat", root: root)
        XCTAssertEqual(restored.text, "Earlier\n\nNew thought")
        XCTAssertTrue(restored.deliveryUncertain)
    }

    func testAMessageThatNoLongerFitsTheDraftSaysWhyItIsNotThere() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        client.failure = MachineClientError.disconnected
        // Files shared to Ruimte may land in the draft while the machine is asked.
        client.onRequest = { [model] in
            model?.attachments = (0..<9).map { index in
                let name = "\(index).txt"
                return ChatUpload(
                    descriptor: ChatUploadDescriptor(id: UUID(), name: name, mime: "text/plain", size: 1),
                    url: URL(filePath: "/\(name)"))
            }
        }
        await model.queueAction(queued, edit: true)
        XCTAssertEqual(model.draft, "New thought")
        XCTAssertEqual(model.queueProblem, "Choose up to 8 files per message.")
    }

    func testEditOnAMachineThatAnswersSavesTheMessageWhereItStands() async throws {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", skills: ["review"], createdAt: 0)
        model.info = queueInfo([queued, ChatInfoQueueItem(id: "next", text: "Next", createdAt: 1)])
        model.draft = "New thought"
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        XCTAssertTrue(client.requests.isEmpty)
        XCTAssertEqual(model.editingQueued, "queued")
        XCTAssertEqual(model.draft, "Earlier")
        XCTAssertEqual(model.skills, ["review"])
        XCTAssertEqual(model.queue.map(\.id), ["queued", "next"])

        model.draft = "Later"
        client.replies[.chatEditQueued] = .object([
            "message": try JSONValue(encoding: ChatInfoQueueItem(id: "queued", text: "Later", createdAt: 0))
        ])
        await model.send()

        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatEditQueued }?.1)
        XCTAssertEqual(payload["messageId"], .string("queued"))
        XCTAssertEqual(payload["text"], .string("Later"))
        XCTAssertFalse(client.requests.contains { $0.0 == .chatSend })
        XCTAssertNil(model.editingQueued)
        XCTAssertEqual(model.draft, "New thought")
        XCTAssertEqual(model.queue.map(\.text), ["Later", "Next"])
        XCTAssertNil(model.sendProblem)
    }

    func testEditOfAMessageThatAlreadyWentKeepsItAboveTheDraft() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        model.draft = "Later"
        client.replies[.chatEditQueued] = .object(["message": .null])
        await model.send()
        XCTAssertNil(model.editingQueued)
        XCTAssertEqual(model.draft, "Later\n\nNew thought")
        XCTAssertEqual(model.sendProblem, "Already sent. Your edit is back in the draft.")
    }

    func testFailedSaveKeepsTheEditOpen() async {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        model.draft = "Later"
        client.failure = .disconnected
        await model.send()
        XCTAssertEqual(model.editingQueued, "queued")
        XCTAssertEqual(model.draft, "Later")
        XCTAssertFalse(model.sendUncertain)
        XCTAssertNotNil(model.sendProblem)
        XCTAssertTrue(model.canSend)
    }

    func testCanceledEditBringsBackTheDraftAndItsFilesAfterReopening() async throws {
        let queued = ChatInfoQueueItem(id: "queued", text: "Earlier", createdAt: 0)
        model.info = queueInfo([queued])
        model.draft = "New thought"
        await model.addAttachment(data: Data("Kept".utf8), name: "kept.txt", mime: "text/plain")
        client.answered = [.chatEditQueued]
        await model.queueAction(queued, edit: true)
        XCTAssertTrue(model.attachments.isEmpty)
        await model.composition.flush()

        let reopened = ChatModel(client: client, chatID: "chat", machineID: "machine", draftRoot: root)
        reopened.connected = true
        XCTAssertEqual(reopened.editingQueued, "queued")
        reopened.cancelQueueEdit()
        XCTAssertNil(reopened.editingQueued)
        XCTAssertEqual(reopened.draft, "\(ChatAttachmentText.object) New thought")
        let kept = try XCTUnwrap(reopened.attachments.first)
        XCTAssertEqual(reopened.composition.pills, [ChatDraftPill(location: 0, upload: kept.id)])
        XCTAssertEqual(try Data(contentsOf: kept.url), Data("Kept".utf8))
        await reopened.composition.flush()
    }

    func testOnlyAMessageHeldForTheHourlyLimitOffersDeliverNow() throws {
        let note: JSONValue = .object([
            "from": .string("lead"), "title": .string("Lead"), "state": .string("waiting"), "limited": .bool(true),
            "text": .string("Next step"),
        ])
        XCTAssertTrue(ChatHeldMessages.held(try note.decoded(as: ChatNoteItemMessage.self)))
        XCTAssertFalse(
            ChatHeldMessages.held(ChatNoteItemMessage(from: "lead", title: "Lead", state: .waiting, text: "Next step")))
        XCTAssertFalse(
            ChatHeldMessages.held(
                ChatNoteItemMessage(from: "lead", title: "Lead", state: .dropped, limited: true, text: "Next step")))
        // Delivered: the machine drops both fields from the same note.
        XCTAssertFalse(ChatHeldMessages.held(ChatNoteItemMessage(from: "lead", title: "Lead", text: "Next step")))
    }

    func testDeliverNowSendsThePersonsPromptToThisChat() async {
        let problem = await ChatHeldMessages.deliver(chatID: "chat", client: client)

        XCTAssertNil(problem)
        XCTAssertEqual(client.requests.map(\.0), [.chatSend])
        XCTAssertEqual(
            client.requests.first?.1,
            .object(["chatId": .string("chat"), "text": .string("Read the waiting messages and act on them.")]))
    }

    func testDeliverNowSaysWhyTheMachineRefused() async {
        client.failure = .server(code: "chat-busy", message: "The chat is busy")

        let problem = await ChatHeldMessages.deliver(chatID: "chat", client: client)

        XCTAssertEqual(problem, "Could not deliver the messages: The chat is busy")
    }

    func testDeliverNowAsksToCheckTheChatWhenTheAnswerGotLost() async {
        client.failure = .disconnected

        let problem = await ChatHeldMessages.deliver(chatID: "chat", client: client)

        XCTAssertEqual(
            problem,
            "This message may already be sent. Check the chat before you send it again.")
    }

    func testPillsLeaveAsLabelsWithTheFilesInTheOrderTheTextNamesThem() async throws {
        model.draft = "and"
        model.composition.selection = NSRange(location: 3, length: 0)
        await model.addAttachment(data: Data("PNG".utf8), name: "a.png", mime: "image/png")
        model.composition.selection = NSRange(location: 0, length: 0)
        await model.addAttachment(data: Data("PDF".utf8), name: "b.pdf", mime: "application/pdf")
        await model.send()
        let payload = try XCTUnwrap(client.requests.first { $0.0 == .chatSend }?.1)
        XCTAssertEqual(payload["text"], .string("[File #1] and [Image #1] "))
        XCTAssertEqual(payload.list("attachments").map { $0["name"] }, [.string("b.pdf"), .string("a.png")])
    }

    func testAQueuedMessageTakenBackGetsItsPillsAgain() async {
        model.composition.text = "Typed since"
        let incoming = ChatDraftRecord(text: "Compare [Image #1]")
        let upload = ChatUpload(
            descriptor: ChatUploadDescriptor(id: UUID(), name: "a.png", mime: "image/png", size: 3),
            url: root.appendingPathComponent("a.png"))
        XCTAssertNoThrow(try model.composition.takeBack(incoming, uploads: [upload]))
        XCTAssertEqual(model.draft, "Compare \(ChatAttachmentText.object)\n\nTyped since")
        XCTAssertEqual(model.composition.pills, [ChatDraftPill(location: 8, upload: upload.id)])
    }

    private func queueInfo(_ queue: [ChatInfoQueueItem]) -> ChatInfo {
        ChatWire.info(["queue": try! JSONValue(encoding: queue)]).chatInfo
    }
}

@MainActor private final class ComposerClientFake: MachineRequesting, MachineFeatures {
    var requests: [(WireRequest, JSONValue)] = []
    var failure: MachineClientError?
    var onRequest: (() -> Void)?
    var holdSend = false
    var answered: Set<WireRequest> = []
    var replies: [WireRequest: JSONValue] = [:]
    private var pendingSend: CheckedContinuation<JSONValue, any Error>?
    private var waiting: CheckedContinuation<Void, Never>?

    func answers(_ type: WireRequest) -> Bool { answered.contains(type) }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        requests.append((type, payload))
        onRequest?()
        if let failure { throw failure }
        if let reply = replies[type] { return reply }
        if type == .chatSend, holdSend {
            return try await withCheckedThrowingContinuation {
                pendingSend = $0
                waiting?.resume()
                waiting = nil
            }
        }
        return .object([:])
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }

    func waitForSend() async {
        if pendingSend != nil { return }
        await withCheckedContinuation { waiting = $0 }
    }

    func failSend(_ error: MachineClientError) {
        pendingSend?.resume(throwing: error)
        pendingSend = nil
    }

    func finishSend() {
        pendingSend?.resume(returning: .object([:]))
        pendingSend = nil
    }
}
