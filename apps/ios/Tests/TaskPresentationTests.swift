import RuimtePulsar
import XCTest

@testable import Ruimte

final class TaskPresentationTests: XCTestCase {
    @MainActor func testAWakeTurnSaysHowManyTasksWokeIt() {
        let turn: [String: JSONValue] = ["kind": .string("turn"), "label": .string("Tests")]
        // Claude Code also wakes the agent for a background command, which has no sub-agent row to name.
        XCTAssertEqual(ChatPresentation.agentTurnLabel(Self.turn(turn)), "Continued, Tests")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(Self.turn(turn.merging(["taskToolUseId": .string("call")]) { $1 })),
            "Continued, \"Tests\" is done")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(Self.turn(turn.merging(["taskIds": .array([.string("a")])]) { $1 })),
            "Continued, \"Tests\" is done")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(
                Self.turn(turn.merging(["taskToolUseId": .string("call"), "taskFailed": .bool(true)]) { $1 })),
            "Continued, \"Tests\" failed")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(
                Self.turn(["kind": .string("turn"), "taskIds": .array([.string("a"), .string("b")])])),
            "Continued, 2 tasks are done")
        XCTAssertEqual(ChatPresentation.agentTurnLabel(Self.turn(["kind": .string("turn")])), "Continued by itself")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(Self.turn(["kind": .string("turn"), "wakeup": .bool(true)])),
            "Continued at a scheduled wake-up")
    }

    @MainActor func testAWakeTurnSaysHowManyMessagesWokeIt() {
        let from = { (ids: [String], label: String) in
            Self.turn([
                "kind": .string("turn"), "label": .string(label), "messageFrom": .array(ids.map(JSONValue.string)),
            ])
        }
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(from(["chat-2"], "Message from Lexer")),
            "Continued after a message")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(from(["chat-2", "chat-3"], "Messages from Lexer, Docs")),
            "Continued after 2 messages")
        XCTAssertEqual(
            ChatPresentation.agentTurnLabel(
                Self.turn(["kind": .string("turn"), "messageFrom": .array([.string("chat-2")])])),
            "Continued after a message")
    }

    @MainActor func testATurnTheMachineCouldNotResumeIsNotStoppedByYou() {
        let turn = Self.turn([
            "id": .string("t1"), "turnId": .string("t1"), "kind": .string("turn"), "state": .string("aborted"),
            "createdAt": .number(0), "endedAt": .number(4000),
        ])
        XCTAssertEqual(ChatPresentation.turnLabel(turn), "Stopped by you after 4s")
        let note = ChatWire.item([
            "kind": .string("note"), "turnId": .string("t1"), "level": .string("warning"),
            "text": .string("This turn could not be resumed after the machine restarted: gone"),
        ])
        XCTAssertEqual(ChatPresentation.turnLabel(turn, items: [note.chatItem]), "Stopped after 4s")
        XCTAssertEqual(
            ChatPresentation.turnLabel(turn, items: [note.setting("turnId", .string("other")).chatItem]),
            "Stopped by you after 4s")
    }

    private static func turn(_ fields: [String: JSONValue]) -> ChatTurnItem {
        ChatWire.item(fields).chatItem.turnItem!
    }

    @MainActor func testAChildShowsItsNewestTaskAndAProjectAnswerReplacesItsOwn() {
        let store = TaskStore(client: ScriptedMachine())
        store.put(TaskWire.task("old", project: "p", child: "c", created: 1, status: "done"))
        store.put(TaskWire.task("new", project: "p", child: "c", created: 2, status: "open"))
        store.put(TaskWire.task("other", project: "q", child: "d", created: 1, status: "failed"))
        XCTAssertEqual(store.childTask("c")?.id, "new")
        store.setProjectTasks("p", [TaskWire.task("only", project: "p", child: "c", created: 3, status: "cancelled")])
        XCTAssertEqual(Set(store.tasks.keys), ["only", "other"])
        XCTAssertEqual(store.childTask("c")?.status, .cancelled)
    }

    @MainActor func testAResultTheListLeftOutIsReadOnceTheMachineAnswersIt() async {
        let machine = ScriptedMachine([
            .taskRead: { _ in
                .object([
                    "task": .object([
                        "id": .string("t1"), "projectId": .string("p"), "parentId": .string("parent"),
                        "childId": .string("c"), "title": .string("Task"), "prompt": .string("Do it."),
                        "status": .string("done"), "createdAt": .number(0), "settledAt": .number(1),
                        "wake": .string("none"),
                        "result": .object([
                            "text": .string("The report"), "source": .string("done"), "at": .number(1),
                        ]),
                    ])
                ])
            }
        ])
        let store = TaskStore(client: machine)
        store.put(TaskWire.task("t1", status: "done", settled: 1))
        await store.readResult("t1")
        XCTAssertTrue(machine.requests.isEmpty, "An older machine lists the result itself")
        machine.features = [.taskRead]
        await store.readResult("t1")
        XCTAssertEqual(store.task("t1")?.result?.text, "The report")
    }

    /// The task may have gone to another agent while the link was down, and only a project somebody watches is read again.
    @MainActor func testATaskFromBeforeTheConnectionDoesNotOverrideARow() async {
        let machine = ScriptedMachine()
        let store = TaskStore(client: machine)
        store.start()
        defer { store.stop() }
        let row = ChatWire.item([
            "id": .string("task-1"), "kind": .string("subagent"), "toolUseId": .string("task-1"),
            "status": .string("running"), "childId": .string("after"), "origin": .string("ruimte"),
        ]).chatItem.subagentItem!
        let named = { (forkedAt: Double?) in ChatSubagents.current(row, in: store, forkedAt: forkedAt).childId }
        store.put(TaskWire.task("1", child: "before"))
        XCTAssertEqual(named(nil), "before")

        machine.setConnected(false)
        machine.setConnected(true)
        XCTAssertEqual(named(nil), "after")
        XCTAssertNil(named(5), "Nobody can tell for the copy of a fork")
        let sources = AgentTree.Sources(tasks: store, attention: nil)
        XCTAssertEqual(AgentTree(chatID: "parent", items: [row], sources: sources).agents.map(\.id), ["after"])
        XCTAssertNotNil(store.childTask("before"), "What only shows a task keeps it until it is read again")

        store.put(TaskWire.task("1", child: "before"))
        XCTAssertEqual(named(nil), "before", "The same task heard again counts")
    }

    @MainActor func testAParentWaitsThroughAnOpenChildThatNeedsYouOrIsPaused() {
        let store = TaskStore(client: ScriptedMachine())
        store.put(TaskWire.task("ask", project: "p", parent: "lead", child: "asks", created: 2, status: "open"))
        store.put(TaskWire.task("works", project: "p", parent: "lead", child: "works", created: 1, status: "open"))
        store.put(TaskWire.task("settled", project: "p", parent: "other", child: "asks", created: 1, status: "done"))
        store.put(
            TaskWire.task(
                "limit", project: "p", parent: "third", child: "limited", created: 1, status: "open",
                paused: .object(["kind": .string("usage")])))
        let asks = WaitingChild(id: "asks", title: "Task ask", reason: .person)
        let limited = WaitingChild(id: "limited", title: "Task limit", reason: .limit)
        XCTAssertEqual(store.waitingChildren { $0 == "asks" }, ["lead": asks, "third": limited])
        XCTAssertEqual(store.waitingChildren { _ in false }, ["third": limited])
    }

    func testAParentWhoseChildrenAllHoldStillShowsNoWork() {
        let limited = TaskWire.task(
            "limit", parent: "lead", child: "limited", created: 1,
            paused: .object(["kind": .string("usage"), "until": .number(900)]))
        let other = TaskWire.task("other", parent: "lead", child: "other", created: 2)

        let paused = delegated([limited])
        XCTAssertEqual(paused.held, ["lead"])
        XCTAssertEqual(paused.working, [])
        XCTAssertEqual(paused.stops, ["lead": .paused(overload: false, resetsAt: 900, resumeAt: nil)])

        // One that goes on, on another account say, keeps its parent at work.
        let mixed = delegated([limited, other], busy: ["other"])
        XCTAssertEqual(mixed.working, ["lead"])
        XCTAssertEqual(mixed.held, [])
        XCTAssertEqual(mixed.stops, [:])

        let asks = delegated([limited, other], waits: ["other"])
        XCTAssertEqual(asks.asking, ["lead"])
        XCTAssertEqual(asks.stops, [:])

        // What the parent runs itself says more than what its children wait for.
        XCTAssertEqual(delegated([limited], busy: ["lead"]).held, [])
    }

    func testAChildHoldsStillThroughItsOwnChildren() {
        let child = TaskWire.task("child", parent: "lead", child: "child", created: 1)
        let deep = TaskWire.task(
            "deep", parent: "child", child: "deep", created: 2, paused: .object(["kind": .string("usage")]))
        XCTAssertEqual(delegated([child, deep], known: ["child"]).held, ["lead", "child"])
        XCTAssertNotNil(delegated([child, deep], known: ["child"]).stops["lead"])
        XCTAssertEqual(delegated([child, deep], busy: ["child"]).working, ["lead"])
        XCTAssertEqual(delegated([child, deep]).working, ["lead"])
    }

    private func delegated(
        _ tasks: [AgentTask], busy: Set<String> = [], waits: Set<String> = [], known: Set<String> = []
    ) -> DelegatedWork {
        DelegatedWork(tasks: tasks, busy: busy.contains, waits: waits.contains, known: known.contains)
    }

    @MainActor func testAChildThatAsksComesBeforeAnOlderOneThatIsPaused() {
        let store = TaskStore(client: ScriptedMachine())
        store.put(
            TaskWire.task(
                "limit", project: "p", parent: "lead", child: "limited", created: 1, status: "open",
                paused: .object(["kind": .string("usage")])))
        store.put(TaskWire.task("ask", project: "p", parent: "lead", child: "asks", created: 2, status: "open"))
        XCTAssertEqual(store.waitingChildren { $0 == "asks" }["lead"]?.id, "asks")
        XCTAssertEqual(store.waitingChildren { _ in false }["lead"]?.reason, .limit)
    }
}
