import RuimtePulsar
import Testing

@testable import Ruimte

/// Which rows a thread gathers is held to the desktop in `AdecorePortTests`; these are about what a person reads on the
/// line and where a tap takes them.
@MainActor struct ChatLimitRunTests {
    private static let limitText = "You've hit your 5-hour limit"
    private static let refusal = "The request failed: rate limit"
    private static let usage: JSONValue = .object(["kind": .string("usage")])

    private static func item(
        _ id: String, _ kind: String, turn: String?, at: Double, _ extra: [String: JSONValue] = [:]
    ) -> JSONValue {
        ChatWire.item(
            [
                "id": .string(id), "kind": .string(kind), "turnId": turn.map(JSONValue.string) ?? .null,
                "createdAt": .number(at),
            ].merging(extra) { $1 })
    }

    private static func refused(_ agent: String, at: Double) -> JSONValue {
        item(
            "note-\(agent)", "note", turn: nil, at: at,
            [
                "level": .string("error"), "text": .string(refusal), "limit": usage,
                "parentToolUseId": .string(agent),
            ])
    }

    private static func refusedTurn(_ id: String, at: Double, _ extra: [String: JSONValue] = [:]) -> [JSONValue] {
        let error = { (suffix: String, text: String) in
            item(
                "\(id)-\(suffix)", "note", turn: id, at: at,
                ["level": .string("error"), "text": .string(text), "limit": usage])
        }
        return [
            item(
                id, "turn", turn: id, at: at,
                ["state": .string("error"), "limit": usage, "endedAt": .number(at + 1000)].merging(extra) { $1 }),
            item("\(id)-reply", "assistant", turn: id, at: at, ["text": .string(limitText)]),
            error("request", refusal), error("error", limitText),
        ]
    }

    private static let thread: [JSONValue] =
        [
            item("t1", "turn", turn: "t1", at: 1, ["state": .string("done"), "endedAt": .number(30)]),
            item("u1", "user", turn: "t1", at: 1, ["text": .string("review it")]),
            item(
                "row-a1", "subagent", turn: "t1", at: 10,
                [
                    "toolUseId": .string("a1"), "description": .string("Review the parser"),
                    "status": .string("failed"), "startedAt": .number(5000),
                ]),
            item("r1", "assistant", turn: "t1", at: 20, ["text": .string("The review is running.")]),
            refused("a1", at: 65_000),
        ]
        + refusedTurn(
            "t2", at: 66_000,
            [
                "origin": .string("agent"), "label": .string("Review the parser"), "taskToolUseId": .string("a1"),
                "taskFailed": .bool(true),
            ]) + [refused("a2", at: 67_000)]

    private func presentation(_ items: [JSONValue] = thread) -> ChatPresentation {
        let presentation = ChatPresentation()
        presentation.replace(items.map(\.chatItem), info: nil)
        return presentation
    }

    private func run(_ presentation: ChatPresentation) throws -> ChatLimitRun {
        try #require(presentation.entries.compactMap(\.limit).first)
    }

    /// The thread with fields of its sub-agent changed.
    private func thread(agent extra: [String: JSONValue]) -> [JSONValue] {
        Self.thread.map { item in
            item["id"]?.stringValue == "row-a1" ? .object((item.objectValue ?? [:]).merging(extra) { $1 }) : item
        }
    }

    @Test func aJumpToWhatTheLineGatheredLandsOnIt() {
        let presentation = presentation()
        #expect(presentation.entries.map(\.id) == ["u1", "row-a1", "r1", "limit-note-a1"])
        for id in ["note-a1", "note-a2", "t2-reply", "t2-request", "t2-error", "t2"] {
            #expect(presentation.revealItem(id, flashing: true))
            #expect(presentation.requestedItemID == "limit-note-a1", "\(id)")
            #expect(presentation.flash?.entryID == "limit-note-a1")
        }
        #expect(presentation.expandedTurns.isEmpty)
        #expect(presentation.revealItem("r1"))
        #expect(presentation.requestedItemID == "r1")
    }

    @Test func aJumpToWhatTheTurnHidesOpensTheTurn() {
        let items = Self.refusedTurn("t3", at: 100)
        let worked =
            [
                items[0], Self.item("early", "assistant", turn: "t3", at: 101, ["text": .string("First.")]),
                Self.item("later", "assistant", turn: "t3", at: 102, ["text": .string("I start with the parser.")]),
            ] + items.dropFirst()
        let presentation = presentation(worked)
        #expect(presentation.entries.map(\.kind) == [.turnFold, .message, .limit])
        #expect(presentation.revealItem("early"))
        #expect(presentation.requestedItemID == "early")
        #expect(presentation.expandedTurns == ["t3"])
    }

    @Test func theLineOpensAndStaysOpenWhileItGrows() throws {
        let presentation = presentation(Array(Self.thread.dropLast()))
        let before = try run(presentation)
        presentation.toggleLimit(before)
        #expect(presentation.entries.last?.expanded == true)

        presentation.upsert(try #require(Self.thread.last).chatItem)
        let after = try run(presentation)
        #expect(after.id == before.id)
        #expect(after.failures.count == 3)
        #expect(presentation.entries.last?.expanded == true)

        presentation.replace(Self.thread.map(\.chatItem), info: nil)
        #expect(presentation.entries.last?.expanded == true)
        presentation.toggleLimit(after)
        #expect(presentation.entries.last?.expanded == false)
    }

    @Test func twoOpenLinesThatBecomeOneCloseAtOnce() throws {
        let error = { (id: String, at: Double, text: String) in
            Self.item(
                id, "note", turn: "t1", at: at,
                ["level": .string("error"), "text": .string(text), "limit": Self.usage])
        }
        let work = [
            error("n1", 110, Self.refusal),
            Self.item("r2", "assistant", turn: "t1", at: 115, ["text": .string(Self.limitText)]),
            error("n2", 120, Self.refusal),
        ]
        let running = Self.item("t1", "turn", turn: "t1", at: 100, ["state": .string("running"), "endedAt": .null])
        let presentation = presentation([running] + work)
        for run in presentation.entries.compactMap(\.limit) { presentation.toggleLimit(run) }
        #expect(presentation.entries.count { $0.kind == .limit && $0.expanded } == 2)

        presentation.upsert(Self.refusedTurn("t1", at: 100)[0].chatItem)
        presentation.upsert(error("n3", 130, Self.limitText).chatItem)
        #expect(presentation.entries.map(\.kind) == [.limit])
        #expect(presentation.entries.first?.expanded == true)
        presentation.toggleLimit(try run(presentation))
        #expect(presentation.entries.first?.expanded == false)
    }

    @Test func theLineCountsTheSubAgentsThatFailed() throws {
        let failed = try run(presentation(Array(Self.thread.dropLast())))
        #expect(ChatLimitWords.title(failed) == "Hit the usage limit")
        #expect(ChatLimitWords.detail(failed) == "1 sub-agent failed")

        // The sub-agent of the second request is not in the thread, so nothing says that it failed.
        let requests = try run(presentation(Array(Self.thread.prefix(5)) + [Self.refused("a2", at: 67_000)]))
        #expect(ChatLimitWords.detail(requests) == "2 requests failed")
    }

    @Test func everyFailureSaysWhoAndHowLongAndEachErrorShowsOnce() throws {
        let run = try run(presentation())
        #expect(run.failures.map(ChatLimitWords.name) == ["Review the parser", "This chat", "Sub-agent"])
        #expect(
            run.failures.map(ChatLimitWords.detail) == [
                "failed after 1m", "continued for \"Review the parser\", failed after 1s", "a request failed",
            ])
        #expect(run.texts == [Self.refusal, Self.limitText])
    }

    @Test func aTapOnASubAgentOpensItsConversation() throws {
        let presentation = presentation()
        let failure = try #require(run(presentation).failures.first)
        presentation.openConversation(toolUseID: try #require(failure.toolUseID))
        #expect(presentation.conversationRequest?.toolUseID == "a1")
        #expect(presentation.conversationRequest?.description == "Review the parser")
        #expect(presentation.scrollRequest == 0)
    }

    @Test func aTapOnASubAgentWithoutAConversationLeadsToItsRow() {
        let presentation = presentation(thread(agent: ["toolUseId": .string("")]))
        presentation.openConversation(toolUseID: "")
        #expect(presentation.conversationRequest == nil)
        #expect(presentation.requestedItemID == "row-a1")
    }

    @Test func aSubAgentThatDidNotFailOverTheRequestIsNotCalledFailed() throws {
        let detail = { (extra: [String: JSONValue]) throws -> String in
            ChatLimitWords.detail(try #require(run(presentation(thread(agent: extra))).failures.first))
        }
        #expect(try detail(["status": .string("running")]) == "a request failed after 1m")
        #expect(try detail(["stopped": .bool(true)]) == "a request failed after 1m")
        // A start after the refused request says nothing about how long that one took.
        #expect(
            try detail(["status": .string("done"), "startedAt": .number(70_000)]) == "a request failed")
    }

    @Test func aRequestOfATurnThatWentOnSaysTheNextOneWentThrough() throws {
        let overload: JSONValue = .object(["kind": .string("overload")])
        let run = try run(
            presentation([
                Self.item("t1", "turn", turn: "t1", at: 100, ["state": .string("done"), "endedAt": .number(400)]),
                Self.item("read", "tool", turn: "t1", at: 150),
                Self.item("r1", "assistant", turn: "t1", at: 160, ["text": .string("Done.")]),
                Self.item(
                    "n1", "note", turn: "t1", at: 200,
                    ["level": .string("error"), "text": .string("The request failed: overloaded"), "limit": overload]),
            ]))
        #expect(ChatLimitWords.title(run) == "1 request failed, the next one went through")
        #expect(ChatLimitWords.detail(run) == "Model too busy")
    }
}
