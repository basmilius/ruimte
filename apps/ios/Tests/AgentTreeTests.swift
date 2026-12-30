import RuimtePulsar
import RuimteShared
import XCTest

@testable import Ruimte

/// The cases of `agent-tree.test.ts` in the desktop client, which this tree follows.
@MainActor final class AgentTreeTests: XCTestCase {
    private func task(
        _ parent: String, _ child: String, _ created: Double, id: String? = nil, status: String = "open",
        paused: JSONValue? = nil
    ) -> AgentTask {
        TaskWire.task(
            id ?? "task-\(child)", parent: parent, child: child, created: created, status: status,
            settled: status == "open" ? nil : 90, paused: paused)
    }

    /// The row the chat's own thread has for a task, or for an agent the CLI runs itself.
    private func row(
        _ child: String, status: String = "running", id: String? = nil, _ extra: [String: JSONValue] = [:]
    ) -> ChatSubagentItem {
        let id = id ?? "task-task-\(child)"
        return ChatWire.item(
            [
                "id": .string(id), "kind": .string("subagent"), "toolUseId": .string(id), "status": .string(status),
                "childId": .string(child), "origin": .string("ruimte"),
            ].merging(extra) { $1 }
        ).chatItem.subagentItem!
    }

    private func native(_ id: String, parent: String? = nil) -> ChatSubagentItem {
        row(
            id, id: id,
            ["origin": .null, "childId": .null, "parentToolUseId": parent.map(JSONValue.string) ?? .null])
    }

    private func summary(
        _ use: String, child: String? = nil, status: String = "running", _ extra: [String: JSONValue] = [:]
    ) -> ChatInfoSubagentsItem {
        var fields: [String: JSONValue] = [
            "id": .string(use), "toolUseId": .string(use), "title": .string(use), "status": .string(status),
        ]
        if let child {
            fields["childId"] = .string(child)
            fields["origin"] = .string("ruimte")
        }
        return try! JSONValue.object(fields.merging(extra) { $1 }).decoded(as: ChatInfoSubagentsItem.self)
    }

    private func sources(
        _ tasks: [AgentTask], statuses: [String: AgentStatus] = [:],
        subagents: [String: [ChatInfoSubagentsItem]] = [:], waits: [String: ChatWait] = [:]
    ) -> AgentTree.Sources {
        .init(
            tasks: Dictionary(uniqueKeysWithValues: tasks.map { ($0.id, $0) }), statuses: statuses, waits: waits,
            subagents: subagents)
    }

    private func shape(_ agents: [TreeAgent]) -> String {
        agents.map { $0.agents.isEmpty ? $0.id : "\($0.id)(\(shape($0.agents)))" }.joined(separator: " ")
    }

    private var approval: ChatWait {
        let request = try! JSONValue.object([
            "itemId": .string("i"), "requestId": .string("r"), "kind": .string("approval"), "createdAt": .number(60),
            "approval": .object([
                "toolName": .string("Bash"), "subject": .string("bun run move"), "description": .string("Move it"),
                "command": .string("bun run move"), "canAllowAlways": .bool(false),
            ]),
        ]).decoded(as: ChatInfoRequestsItem.self)
        return ChatWait(provider: "claude", requests: [request])
    }

    func testAgentsStandBelowTheOneThatStartedThemInTheOrderTheyWereStarted() {
        let tree = AgentTree(
            chatID: "lead", items: [row("first"), row("second")],
            sources: sources([
                task("lead", "first", 10), task("lead", "second", 20), task("first", "late", 40),
                task("first", "early", 30), task("other", "stranger", 5),
            ]))
        XCTAssertEqual(shape(tree.agents), "first(early late) second")
        XCTAssertEqual(tree.counts, .init(total: 4, done: 0, active: 4, waiting: 0))
        XCTAssertEqual(tree.label, "0 of 4 sub-agents done")
    }

    func testAgentsTheCLIRunsItselfStandUnderTheCallOrTheChatThatStartedThem() {
        let below = [
            summary("look"), summary("deeper", status: "done", ["parentToolUseId": .string("look")]),
        ]
        let tree = AgentTree(
            chatID: "lead", items: [native("own"), native("below", parent: "own"), row("child")],
            sources: sources([task("lead", "child", 10)], subagents: ["child": below]))
        XCTAssertEqual(shape(tree.agents), "own(below) child(look(deeper))")
        let deeper = tree.agents.flatMap(\.every).first { $0.id == "deeper" }
        XCTAssertEqual(deeper?.openedBy, "child")
        XCTAssertEqual(deeper?.state, .done)
    }

    func testAnAgentGivenASecondTaskStandsOnceAsItsNewestTaskSays() {
        let items = [row("first", status: "done"), row("second"), row("first", id: "task-task-again")]
        let tree = AgentTree(
            chatID: "lead", items: items,
            sources: sources([
                task("lead", "first", 10, status: "done"), task("lead", "second", 20),
                task("lead", "first", 30, id: "task-again"),
            ]))
        XCTAssertEqual(tree.agents.map(\.title), ["Task task-again", "Task task-second"])
        XCTAssertEqual(tree.agents.map(\.state), [.running, .running])
    }

    func testAnAgentWhoseTaskIsUnknownGoesByItsNewestRow() {
        let below = { (rows: [ChatInfoSubagentsItem], waits: [String: ChatWait]) in
            AgentTree(
                chatID: "lead", items: [self.row("child")],
                sources: self.sources([self.task("lead", "child", 10)], subagents: ["child": rows], waits: waits)
            ).agents[0].agents
        }
        let stopped = below(
            [
                summary("one", child: "gone", status: "done"),
                summary("two", child: "gone", status: "failed", ["stopped": .bool(true)]),
            ], [:])
        XCTAssertEqual(stopped.map(\.state), [.cancelled])
        XCTAssertEqual(stopped.first?.call?.toolUseID, "two")
        let waiting = below([summary("one", child: "gone")], ["gone": approval])
        XCTAssertEqual(waiting.map(\.state), [.waiting])
        XCTAssertEqual(waiting.first?.reason, "Move it")
        XCTAssertEqual(waiting.first?.asksQuestion, false)
    }

    func testCallsThatNameEachOtherEndInsteadOfGoingRound() {
        let call = { (id: String, tool: String, parent: String?) in
            self.summary(
                tool, child: nil,
                ["id": .string(id)].merging(
                    parent.map { ["parentToolUseId": .string($0)] } ?? [:]
                ) { $1 })
        }
        let rows = [call("one", "a", nil), call("two", "b", "a"), call("three", "a", "b")]
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10)], subagents: ["child": rows]))
        XCTAssertEqual(tree.agents.first.map { shape($0.agents) }, "a(b)")
    }

    func testAWaitNothingIsKnownOfReadsAsAPermission() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10)], statuses: ["child": .needsYou]))
        XCTAssertEqual(tree.agents.map(\.state), [.waiting])
        XCTAssertNil(tree.agents.first?.ask)
        XCTAssertEqual(tree.agents.first?.asksQuestion, false)
    }

    func testAnAgentBelowAnotherWithASecondTaskGoesByTheRowOfThatTask() {
        let tasks = [
            task("lead", "child", 10), task("child", "deep", 20, id: "task-one", status: "done"),
            task("child", "deep", 30, id: "task-two"),
        ]
        let settled = summary("spawn-one", child: "deep", status: "done", ["id": .string("task-task-one")])
        let running = summary("spawn-two", child: "deep", ["id": .string("task-task-two")])
        let call = { (rows: [ChatInfoSubagentsItem]) in
            AgentTree(
                chatID: "lead", items: [self.row("child")], sources: self.sources(tasks, subagents: ["child": rows])
            ).agents[0].agents.map { "\($0.state) \($0.call?.toolUseID ?? "")" }
        }
        XCTAssertEqual(call([settled]), ["running task-task-two"])
        XCTAssertEqual(call([settled, running]), ["running spawn-two"])
    }

    func testAnAgentOnASecondTaskLeavesOutWhatItStartedForTheFirst() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child", id: "task-task-again")],
            sources: sources([
                task("lead", "child", 10, status: "done"), task("child", "old", 20, status: "done"),
                task("child", "going", 21), task("lead", "child", 100, id: "task-again"),
                task("child", "new", 110, status: "done"),
            ]))
        XCTAssertEqual(shape(tree.agents), "child(going new)")
    }

    func testATaskHandedOnShowsItsNewChildAloneAndAForkCannotStopIt() {
        let moved = task("lead", "after", 10, id: "task-child")
        let own = AgentTree(chatID: "lead", items: [row("child")], sources: sources([moved]))
        XCTAssertEqual(shape(own.agents), "after")
        XCTAssertNotNil(own.agents[0].call)
        let fork = AgentTree(chatID: "fork", items: [row("child")], sources: sources([moved]))
        XCTAssertEqual(shape(fork.agents), "after")
        XCTAssertNil(fork.agents[0].call)
        XCTAssertNotNil(fork.agents[0].toolUseID)
        XCTAssertEqual(fork.agents[0].openedBy, "fork")
        let kept = AgentTree(
            chatID: "fork", items: [row("child")], sources: sources([task("lead", "child", 10, id: "task-child")]))
        XCTAssertEqual(kept.agents[0].openedBy, "fork")
    }

    func testACopiedRowNamesNoAgentWhileItsTaskIsUnknown() {
        var known = sources(
            [task("lead", "child", 10)], statuses: ["old": .needsYou],
            subagents: ["child": [summary("task-moved", child: "old")], "old": [summary("deep", child: "deep")]])
        known.forkedAt = ["fork": 50, "child": 50]
        let fork = AgentTree(chatID: "fork", items: [row("old", ["startedAt": .number(10)])], sources: known)
        XCTAssertEqual(shape(fork.agents), "task-task-old")
        XCTAssertEqual(fork.agents[0].state, .running)
        let nested = AgentTree(chatID: "lead", items: [row("child")], sources: known)
        XCTAssertEqual(shape(nested.agents), "child(task-moved)")
        let own = AgentTree(chatID: "fork", items: [row("old", ["startedAt": .number(60)])], sources: known)
        XCTAssertEqual(shape(own.agents), "old(deep)")
    }

    func testACopiedRowBelowAnotherAgentKeepsItsPlaceOnceItsTaskIsKnown() {
        let nested = { (tasks: [AgentTask], items: [ChatSubagentItem]) in
            var known = self.sources(
                [self.task("lead", "child", 10)] + tasks,
                subagents: ["child": [self.summary("task-moved", child: "old")]])
            known.forkedAt = ["child": 50]
            return AgentTree(chatID: "lead", items: items, sources: known)
        }
        XCTAssertEqual(shape(nested([], [row("child")]).agents), "child(task-moved)")
        for child in ["old", "new"] {
            let tree = nested([task("origin", child, 5, id: "moved")], [row("child")])
            XCTAssertEqual(shape(tree.agents), "child(\(child))")
            XCTAssertNil(tree.agents.first?.agents.first?.call, "Only the original may stop it")
        }
        let given = nested([task("lead", "new", 5, id: "moved")], [row("child"), row("old", id: "task-moved")])
        XCTAssertEqual(shape(given.agents), "child new", "It stands under the chat that gave the task")
        XCTAssertNotNil(given.agents.last?.toolUseID)
    }

    func testAnAgentStandsUnderTheChatThatGaveItsTaskWhicheverComesFirst() {
        var known = sources(
            [task("lead", "fork", 10), task("lead", "origin", 20), task("origin", "worker", 5, id: "copied")],
            subagents: ["fork": [summary("task-copied", child: "worker")]])
        known.forkedAt = ["fork": 50]
        for order in [["fork", "origin"], ["origin", "fork"]] {
            let tree = AgentTree(chatID: "lead", items: order.map { row($0) }, sources: known)
            XCTAssertEqual(
                shape(tree.agents), order.map { $0 == "origin" ? "origin(worker)" : $0 }.joined(separator: " "))
            let origin = tree.agents.first { $0.id == "origin" }
            XCTAssertNotNil(origin?.agents.first?.call, "Only there it can be stopped")
        }
        let copied = row("worker", id: "task-copied")
        let root = AgentTree(chatID: "lead", items: [copied, row("origin")], sources: known)
        XCTAssertEqual(shape(root.agents), "origin(worker)")
    }

    func testAnAgentBelowTheOneItGaveATaskKeepsItsPlace() {
        let known = sources([task("worker", "origin", 20), task("origin", "worker", 5, id: "copied")])
        let tree = AgentTree(chatID: "fork", items: [row("worker", id: "task-copied")], sources: known)
        XCTAssertEqual(shape(tree.agents), "worker(origin)")
    }

    func testASettledAgentThatRunsAgainOnAnUnknownTaskReadsAsRunning() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources(
                [task("lead", "child", 10), task("child", "deep", 20, status: "done")],
                subagents: ["child": [summary("spawn-new", child: "deep", ["id": .string("task-task-new")])]]))
        XCTAssertEqual(tree.agents[0].agents.map(\.state), [.running])
        XCTAssertEqual(tree.agents[0].agents.first?.call?.toolUseID, "spawn-new")
    }

    func testTwoAgentsThatGaveEachOtherATaskEndTheWalk() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10), task("child", "lead", 20)]))
        XCTAssertEqual(shape(tree.agents), "child")
    }

    func testOneBelowThatWaitsOnAPersonIsFoundFromTheTop() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10), task("child", "deep", 20)], waits: ["deep": approval]))
        XCTAssertEqual(tree.counts.waiting, 1)
        XCTAssertEqual(tree.summary, .waiting)
        XCTAssertEqual(tree.label, "0 of 2 sub-agents done, 1 needs you")
        XCTAssertEqual(tree.agents[0].trouble?.id, "deep")
    }

    func testOneWhoseTurnIsOverWhileItsAgentsGoOnIsNotAtWorkItself() {
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10), task("child", "deep", 20)], statuses: ["child": .idle]))
        XCTAssertEqual(tree.agents[0].state, .delegating)
        XCTAssertEqual(tree.agents[0].agents[0].state, .running)
    }

    func testOneWhoseAgentsAllWaitOutALimitIsPausedAsWell() {
        let limited = TaskWire.task(
            "deep", parent: "child", child: "deep", created: 20, paused: .object(["kind": .string("usage")]))
        let tree = AgentTree(
            chatID: "lead", items: [row("child")],
            sources: sources([task("lead", "child", 10), limited], statuses: ["child": .idle]))
        XCTAssertEqual(tree.agents[0].state, .paused)
    }

    func testARowFoldsAwayOnceAllOfItSettledAndNothingFailed() {
        let tree = { (own: String, below: String) in
            AgentTree(
                chatID: "lead", items: [self.row("child")],
                sources: self.sources([
                    self.task("lead", "child", 10, status: own), self.task("child", "deep", 20, status: below),
                ])
            ).agents[0]
        }
        XCTAssertTrue(tree("done", "done").finished)
        XCTAssertTrue(tree("cancelled", "done").finished)
        XCTAssertFalse(tree("done", "open").finished)
        XCTAssertFalse(tree("failed", "done").finished)
        XCTAssertFalse(tree("done", "failed").finished)
        // While an agent is at work, what failed below it is its own to deal with.
        XCTAssertNil(tree("open", "failed").trouble)
        XCTAssertEqual(tree("done", "failed").trouble?.id, "deep")
    }

    func testTheTimeCountsWholeMinutesAndAPausedOneSaysWhenItGoesOn() {
        let locale = FormatLocale(
            region: Locale(identifier: "en_US"), language: Locale(identifier: "en"),
            timeZone: TimeZone(identifier: "UTC")!)
        let now = Date(timeIntervalSince1970: 12 * 3600)
        let time = { (task: AgentTask) in
            AgentTree(chatID: "lead", items: [self.row("child")], sources: self.sources([task])).agents[0]
                .time(now: now, locale: locale)
        }
        let clock = now.timeIntervalSince1970 * 1000
        XCTAssertEqual(time(task("lead", "child", clock - 42_000)), "42s")
        XCTAssertEqual(time(task("lead", "child", clock - 65_000)), "1m")
        let paused = task(
            "lead", "child", 10,
            paused: .object(["kind": .string("usage"), "until": .number(clock + 3_600_000)]))
        XCTAssertEqual(time(paused), "01:00 PM")
    }

    func testTheReasonOfAFailureIsItsFirstLineOfWords() {
        var agent = TreeAgent(id: "a", title: "A", state: .failed, openedBy: "lead", agents: [])
        XCTAssertEqual(agent.reason, "Failed")
        agent.failure = "\n## **Could not build**\nMore"
        XCTAssertEqual(agent.reason, "Could not build**")
    }
}
