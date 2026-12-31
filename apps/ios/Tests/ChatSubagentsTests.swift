import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

final class ChatSubagentsTests: XCTestCase {
    private func agent(
        _ id: String, status: String = "running", started: Double = 0, finished: Double? = nil,
        extra: [String: JSONValue] = [:]
    ) -> ChatSubagentItem {
        agentValue(id, status: status, started: started, finished: finished, extra: extra).chatItem.subagentItem!
    }

    private func agentValue(
        _ id: String, status: String = "running", started: Double = 0, finished: Double? = nil,
        extra: [String: JSONValue] = [:]
    ) -> JSONValue {
        var value: [String: JSONValue] = [
            "id": .string(id), "kind": .string("subagent"), "toolUseId": .string("use-\(id)"),
            "description": .string("Agent \(id)"), "status": .string(status), "startedAt": .number(started),
            "finishedAt": finished.map(JSONValue.number) ?? .null, "itemsTruncated": .bool(false),
        ]
        value.merge(extra) { $1 }
        return ChatWire.item(value)
    }

    private func tool(_ id: String, parent: String, name: String = "Read", created: Double, input: JSONValue = .null)
        -> ChatItem
    {
        toolValue(id, parent: parent, name: name, created: created, input: input).chatItem
    }

    private func toolValue(
        _ id: String, parent: String, name: String = "Read", created: Double, input: JSONValue = .null
    ) -> JSONValue {
        ChatWire.item([
            "id": .string(id), "kind": .string("tool"), "name": .string(name), "parentToolUseId": .string(parent),
            "createdAt": .number(created), "state": .string("done"), "input": input,
        ])
    }

    @MainActor func testAStreamedWordLeavesWhatTheChatScreenReadsAlone() {
        let model = ChatModel(client: SubagentMachine(), chatID: "chat")
        let turn = { (id: String, state: String) in
            ChatWire.item(["id": .string(id), "kind": .string("turn"), "turnId": .string(id), "state": .string(state)])
        }
        let reply = ChatWire.item([
            "id": .string("reply"), "kind": .string("assistant"), "turnId": .string("t2"), "text": .string("Hi"),
            "streaming": .bool(true),
        ])
        model.attached(
            .object([
                "info": ChatWire.info(),
                "items": .array([
                    turn("t1", "done"), agentValue("a", extra: ["childId": .string("child")]), turn("t2", "running"),
                    reply,
                ]),
            ]), since: nil)
        let read = {
            (model.subagentRows.map(\.id), model.presentation.lastSettledTurnID, model.presentation.turnIDs)
        }
        XCTAssertTrue(read() == (["a"], "t1", ["t1", "t2"]))
        let invalidated = InvalidationFlag()
        withObservationTracking {
            _ = read()
        } onChange: {
            invalidated.raised = true
        }
        model.receive(.object(["type": .string("delta"), "itemId": .string("reply"), "text": .string(" there")]))
        XCTAssertFalse(invalidated.raised)
        model.receive(.object(["type": .string("item"), "item": agentValue("a", status: "done", finished: 5)]))
        XCTAssertTrue(invalidated.raised)
        XCTAssertEqual(model.subagentRows.map(\.status), [.done])
    }

    @MainActor func testTheBarNamesTheModelTheKindWhereItRunsAndWhatItSpent() {
        let item = agent(
            "a",
            extra: [
                "model": .string("claude-haiku-4-5"), "subagentType": .string("Explore"), "background": .bool(true),
                "usage": .object(["totalTokens": .number(12_300), "toolUses": .number(8), "durationMs": .number(5_000)]
                ),
            ])
        let locale = FormatLocale(region: Locale(identifier: "en_US"), language: Locale(identifier: "en"))
        XCTAssertEqual(
            ChatSubagents.facts(item, locale: locale),
            ["Claude Haiku 4.5", "Explore", "background", "12K tokens", "8 tool calls"])
        XCTAssertEqual(ChatSubagents.facts(agent("b", extra: ["usage": .null]), locale: locale), [])
        let one = agent(
            "c",
            extra: [
                "usage": .object(["totalTokens": .number(0), "toolUses": .number(1), "durationMs": .number(0)])
            ])
        XCTAssertEqual(ChatSubagents.facts(one, locale: locale), ["1 tool call"])
    }

    @MainActor func testOnlyARowWithAToolUseIDOpens() {
        XCTAssertTrue(ChatSubagents.canOpen(agent("a")))
        XCTAssertFalse(ChatSubagents.canOpen(agent("a", extra: ["toolUseId": .string("")])))
    }

    @MainActor func testACancelledTaskReadsAsCancelledRatherThanFailed() {
        let row = agent("task-7", status: "failed", extra: ["origin": .string("ruimte")])
        XCTAssertEqual(ChatSubagents.taskID(row), "7")
        XCTAssertEqual(ChatSubagents.statusWord(row, task: nil), .failed)
        XCTAssertEqual(ChatSubagents.statusWord(row, task: TaskWire.task(status: "cancelled")), .cancelled)
        XCTAssertNil(ChatSubagents.taskID(agent("task-7")))
    }

    @MainActor func testAStoppedAgentReadsAsCancelledRatherThanFailed() {
        let row = agent("a", status: "failed", finished: 5, extra: ["stopped": .bool(true)])
        XCTAssertEqual(ChatSubagents.statusWord(row, task: nil), .cancelled)
        XCTAssertEqual(ChatSubagents.outcome(row), "1s")
        XCTAssertEqual(ChatSubagents.outcome(agent("a", status: "failed", extra: ["stopped": .bool(true)])), "canceled")
    }

    @MainActor func testStopIsOfferedByTheSameRulesAsTheDesktop() {
        let task = agent("task-1", extra: ["origin": .string("ruimte"), "childId": .string("node")])
        let stop = { (item: ChatSubagentItem, task: AgentTask?, chat: String, turnRunning: Bool) in
            ChatSubagents.stop(AgentCall(item), task: task, in: chat, forkedAt: nil, turnRunning: turnRunning)
        }
        XCTAssertEqual(stop(agent("n"), nil, "lead", false), .mark)
        XCTAssertNil(stop(agent("n"), nil, "lead", true))
        XCTAssertNil(stop(agent("d", status: "done"), nil, "lead", false))
        let native = agent("c", extra: ["native": .object(["agentId": .string("x")])])
        XCTAssertEqual(stop(native, nil, "lead", true), .native)

        let given = TaskWire.task("1", parent: "lead", child: "node", created: 10, status: "open")
        XCTAssertEqual(stop(task, given, "lead", true), .task("node"))
        XCTAssertEqual(stop(task, nil, "lead", true), .task("node"), "A closed project tells of no task")
        XCTAssertNil(stop(agent("t", extra: ["origin": .string("ruimte")]), given, "lead", false))
        XCTAssertNil(stop(task, given, "fork", true))
        let moved = TaskWire.task("1", parent: "lead", child: "after", created: 10)
        XCTAssertNil(stop(task, moved, "lead", true), "An older machine stops the agent its row still names")
        let settled = TaskWire.task("1", parent: "lead", child: "node", created: 10, status: "done", settled: 20)
        XCTAssertNil(stop(task, settled, "lead", true))
    }

    /// The question to stop a task stands open while its row may move to another agent, and a closed project has no
    /// task that says so.
    @MainActor func testAStopIsForTheAgentItsRowNamedWhenItWasOffered() {
        let stop = { (child: String) in
            ChatSubagents.stop(
                AgentCall(self.agent("task-1", extra: ["origin": .string("ruimte"), "childId": .string(child)])),
                task: nil, in: "lead", forkedAt: nil, turnRunning: true)
        }
        XCTAssertNotNil(stop("before"))
        XCTAssertEqual(stop("before"), stop("before"))
        XCTAssertNotEqual(stop("before"), stop("after"))
    }

    @MainActor func testAStopOfATaskNamesTheAgentThePersonWasAskedAbout() async throws {
        let machine = ScriptedMachine()
        let model = ChatModel(client: machine, chatID: "lead", machineID: "machine")
        try await model.stopSubagent("task-1", in: "lead", kind: .task("node"))
        try await model.stopSubagent("use", in: "lead", kind: .native)
        XCTAssertEqual(
            machine.sent.map(\.payload),
            [
                .object(["chatId": .string("lead"), "toolUseId": .string("task-1"), "childId": .string("node")]),
                .object(["chatId": .string("lead"), "toolUseId": .string("use")]),
            ])
    }

    /// The task list loads after the thread, and a closed project tells of no task.
    @MainActor func testAForkOffersNoStopForARowItCopiedWhileItsTaskIsUnknown() {
        let fields: [String: JSONValue] = ["origin": .string("ruimte"), "childId": .string("node")]
        let stop = { (started: Double, task: AgentTask?) in
            ChatSubagents.stop(
                AgentCall(self.agent("task-1", started: started, extra: fields)), task: task, in: "fork", forkedAt: 50,
                turnRunning: true)
        }
        XCTAssertNil(stop(10, nil))
        XCTAssertEqual(stop(60, nil), .task("node"))
        XCTAssertEqual(stop(60, TaskWire.task("1", parent: "fork", child: "node", created: 60)), .task("node"))
    }

    @MainActor func testARowOfATaskThatWasHandedOnLeadsToTheAgentThatHasItNow() {
        let row = agent("task-1", extra: ["origin": .string("ruimte"), "childId": .string("before")])
        let kept = TaskWire.task("1", parent: "lead", child: "before")
        XCTAssertEqual(AgentCall(row).agent(task: kept, forkedAt: 5), .known("before"))
        XCTAssertEqual(AgentCall(row).agent(task: nil, forkedAt: nil), .known("before"))
        XCTAssertEqual(AgentCall(row).agent(task: nil, forkedAt: 5), .unknown)
        XCTAssertEqual(ChatSubagents.current(row, task: nil, forkedAt: nil).childId, "before")
        XCTAssertNil(ChatSubagents.current(row, task: nil, forkedAt: 5).childId, "The original may have handed it on")

        let moved = TaskWire.task("1", parent: "lead", child: "after")
        XCTAssertEqual(AgentCall(row).agent(task: moved, forkedAt: 5), .handedOver(to: "after", giver: "lead"))
        XCTAssertEqual(ChatSubagents.current(row, task: moved, forkedAt: 5).childId, "after")
    }

    @MainActor func testACopiedRowOfATaskThatFinishedNoLongerRuns() async throws {
        try NativePresentationProbe.enableAccessibility()
        let started = Date.now.timeIntervalSince1970 * 1000 - 95_000
        let row = agent("task-1", started: started, extra: ["origin": .string("ruimte"), "childId": .string("before")])
        let tasks = TaskStore(client: ScriptedMachine())
        let presentation = ChatPresentation()
        presentation.agentSources = ChatAgentSources(tasks: tasks)
        let host = UIHostingController(
            rootView: ChatSubagentRow(
                branch: ChatSubagentBranch(ChatItemState(.subagent(row)), children: [:]), presentation: presentation))
        let window = UIWindow.showing(host, size: CGSize(width: 402, height: 200))
        defer { window.close() }
        _ = NativePresentationProbe.labels(in: host.view)
        await displayFrames(10)
        XCTAssertFalse(NativePresentationProbe.labels(in: host.view).contains { $0.contains("3s") })

        tasks.put(
            TaskWire.task(
                "1", parent: "lead", child: "after", created: started, status: "done", settled: started + 3_000))
        await displayFrames(10)
        let labels = NativePresentationProbe.labels(in: host.view)
        XCTAssertTrue(labels.contains { $0.contains("3s") }, "\(labels)")
    }

    @MainActor func testTheTimeIsHowLongItRunsOrWhenItEnded() {
        let locale = FormatLocale(
            region: Locale(identifier: "en_US"), language: Locale(identifier: "en"),
            timeZone: TimeZone(identifier: "UTC")!)
        let now = Date(timeIntervalSince1970: 2 * 86_400 + 12 * 3600)
        let nowMs = now.timeIntervalSince1970 * 1000
        XCTAssertEqual(
            ChatSubagents.entryTime(agent("a", started: nowMs - 65_000), task: nil, now: now, locale: locale), "1m 5s")
        XCTAssertEqual(
            ChatSubagents.entryTime(agent("a", started: nowMs - 7_500_000), task: nil, now: now, locale: locale),
            "2h 5m")
        let today = ChatSubagents.entryTime(
            agent("d", status: "done", finished: nowMs - 3_600_000), task: nil, now: now, locale: locale)
        XCTAssertEqual(today, "11:00 AM")
        let earlier = ChatSubagents.entryTime(
            agent("d", status: "done", finished: nowMs - 86_400_000), task: nil, now: now, locale: locale)
        XCTAssertEqual(earlier, "Jan 2 at 12:00 PM")
        XCTAssertNil(ChatSubagents.entryTime(agent("d", status: "done"), task: nil, now: now, locale: locale))
    }

    @MainActor func testANewestPageWithoutOverlapReplacesWhatIsHeld() {
        let reply: (String, String) -> ChatItem = { id, text in
            ChatWire.item(["id": .string(id), "kind": .string("assistant"), "text": .string(text)]).chatItem
        }
        let held = [reply("1", ""), reply("2", "")]
        let grown = ChatSubagents.mergeNewest(
            current: held, cursor: "c1", page: [reply("2", "x"), reply("3", "")], pageCursor: "c2")
        XCTAssertEqual(grown.items.map(\.id), ["1", "2", "3"])
        XCTAssertEqual(grown.items[1].assistantItem?.text, "x")
        XCTAssertEqual(grown.cursor, "c1")
        XCTAssertFalse(grown.replaced)
        let jumped = ChatSubagents.mergeNewest(
            current: held, cursor: "c1", page: [reply("9", "")], pageCursor: "c9")
        XCTAssertEqual(jumped.items.map(\.id), ["9"])
        XCTAssertEqual(jumped.cursor, "c9")
        XCTAssertTrue(jumped.replaced)
        let emptied = ChatSubagents.mergeNewest(current: held, cursor: "c1", page: [], pageCursor: nil)
        XCTAssertEqual(emptied.items, [])
        XCTAssertNil(emptied.cursor)
        XCTAssertTrue(emptied.replaced)
    }

    @MainActor func testAHandbackCallIsAMessageRowInTheTimeline() {
        let presentation = ChatPresentation()
        presentation.replace(
            [
                ChatWire.item([
                    "id": .string("r"), "kind": .string("tool"), "name": .string("Read"), "state": .string("done"),
                ]),
                ChatWire.item([
                    "id": .string("h"), "kind": .string("tool"), "name": .string("SubagentHandback"),
                    "state": .string("done"), "input": .object(["message": .string("Report")]),
                ]),
            ].map(\.chatItem), info: nil)
        XCTAssertEqual(presentation.entries.map(\.kind), [.call, .message])
    }

    @MainActor func testARequestOfADelegatedChatThisAppCannotReadIsNotOfferedToAnswer() async {
        let machine = SubagentMachine()
        // An approval of a newer machine: `allowAlways` lost a field it requires.
        let newer = ChatWire.item([
            "id": .string("newer"), "kind": .string("approval"), "allowAlways": .object(["label": .string("Always")]),
        ])
        machine.page = [
            "context": .object(["provider": .string("claude"), "cwd": .string("/tree"), "chatId": .string("child")]),
            "pending": .array([ChatWire.item(["id": .string("known"), "kind": .string("approval")]), newer]),
        ]
        let conversation = SubagentConversation(client: machine, chatID: "chat", toolUseID: "use")
        conversation.start()
        await machine.wait(for: 1)
        XCTAssertEqual(conversation.pending.map(\.id), ["known"])
        XCTAssertEqual(conversation.delegatedChat?.chatID, "child")
        XCTAssertEqual(conversation.cwd, "/tree")
        conversation.stop()
    }

    /// The agent that took a task over may start as a copy of the one before, so the two share messages.
    @MainActor func testAConversationThatGoesOnInAnotherChatDropsWhatOnlyThePreviousAgentSaid() async {
        let machine = SubagentMachine()
        let page = { (chat: String, ids: [String], cursor: String) -> [String: JSONValue] in
            [
                "context": .object(["provider": .string("claude"), "cwd": .string("/tree"), "chatId": .string(chat)]),
                "items": .array(
                    ids.map {
                        ChatWire.item(["id": .string($0), "kind": .string("assistant"), "text": .string($0)])
                    }),
                "history": .object(["cursor": .string(cursor)]),
            ]
        }
        machine.page = page("previous", ["shared", "old"], "old-cursor")
        let conversation = SubagentConversation(client: machine, chatID: "chat", toolUseID: "use")
        var replaced: [[String]] = []
        conversation.onChange = { if case .replaced(let items) = $0 { replaced.append(items.map(\.id)) } }
        conversation.start()
        await machine.wait(for: 1)
        machine.page = page("now", ["shared", "new"], "new-cursor")
        conversation.refresh()
        await machine.wait(for: 2)
        XCTAssertEqual(conversation.items.map(\.id), ["shared", "new"])
        XCTAssertEqual(conversation.cursor, "new-cursor")
        XCTAssertEqual(replaced.last, ["shared", "new"])

        machine.page = page("later", ["shared", "last"], "later-cursor")
        conversation.loadEarlier()
        await machine.wait(for: 4)
        XCTAssertEqual(conversation.items.map(\.id), ["shared", "last"], "An older page of another chat")
        conversation.stop()
    }

    @MainActor func testOnlyTheLastPageOnAConversationLetsTheMachineGo() async {
        let machine = SubagentMachine()
        let first = SubagentConversation(client: machine, chatID: "chat", toolUseID: "use")
        let second = SubagentConversation(client: machine, chatID: "chat", toolUseID: "use", limit: 10)
        first.start()
        second.start()
        await machine.wait(for: 2)
        XCTAssertEqual(machine.payloads.map { $0["watch"] }, [.bool(true), .bool(true)])
        XCTAssertEqual(first.items.map(\.id), ["1"])
        for handler in machine.handlers { handler(.object(["chatId": .string("chat"), "toolUseId": .string("use")])) }
        await machine.wait(for: 4)
        XCTAssertNil(machine.payloads[2]["watch"])
        first.stop()
        second.stop()
        await machine.wait(for: 5)
        XCTAssertEqual(machine.payloads.last?["watch"], .bool(false))
        XCTAssertEqual(machine.payloads.filter { $0["watch"] == .bool(false) }.count, 1)
    }

    @MainActor func testAConversationLeftWhileAReadWaitsStillFollowsOnceItIsBack() async {
        let machine = SubagentMachine()
        let conversation = SubagentConversation(client: machine, chatID: "chat", toolUseID: "use")
        let change = {
            for handler in machine.handlers {
                handler(.object(["chatId": .string("chat"), "toolUseId": .string("use")]))
            }
        }
        machine.holdsNext = true
        conversation.start()
        await machine.wait(for: 1)
        change()
        conversation.stop()
        machine.release()
        await machine.wait(for: 2)

        conversation.start()
        await machine.wait(for: 3)
        change()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(machine.payloads.count, 4)
        conversation.stop()
    }

    @MainActor func testAgentsTheMachineDoesNotCountAreUnknownAndStillWarnedOf() async {
        let machine = ScriptedMachine([.agentChildren: { _ in .object(["nodeIds": .array([.string("child")])]) }])
        let counted = await ChatSubagents.agentsEnded(with: ["chat"], client: machine)
        XCTAssertEqual(counted, 1)
        machine.refusals = [.agentChildren: "busy"]
        let unknown = await ChatSubagents.agentsEnded(with: ["chat"], client: machine)
        XCTAssertNil(unknown)
        let warning = "Also stops the agents it started. Their nodes and work stay on the canvas."
        XCTAssertTrue(ChatSubagents.stopsSubagentsWarning(unknown).hasSuffix(warning))
        XCTAssertTrue(ChatSubagents.stopsTaskWarning(unknown).hasSuffix(warning))
        XCTAssertEqual(SessionEnding.warning(chats: 1, terminals: 0, agents: unknown)?.hasSuffix(warning), true)
    }

    @MainActor func testTheChipCountsWhatRunsAndWhatSettledSinceThePersonLastWrote() {
        let user: (String, Double) -> ChatItem = { id, created in
            ChatWire.item(["id": .string(id), "kind": .string("user"), "createdAt": .number(created)]).chatItem
        }
        let items: [ChatItem] = [
            .subagent(agent("old", status: "done", finished: 5, extra: ["turnId": .string("t1")])),
            .subagent(agent("running-turn", status: "done", finished: 6, extra: ["turnId": .string("t2")])),
            .subagent(agent("still", extra: ["turnId": .string("t2")])),
            user("u", 10),
            .subagent(agent("late", status: "failed", finished: 12)),
            .subagent(agent("new", status: "done", finished: 20)),
        ]
        XCTAssertEqual(ChatSubagents.activity(items).map(\.id), ["running-turn", "still", "late", "new"])
    }

    func testTheBackgroundChipNamesOnlyTheKindsThatRun() {
        let task: (ChatInfoBackgroundItemKind) -> ChatInfoBackgroundItem = {
            ChatInfoBackgroundItem(id: UUID().uuidString, kind: $0, description: "", command: nil, startedAt: 0)
        }
        XCTAssertEqual(ChatBackground.label([task(.shell), task(.monitor)]), "1 shell · 1 monitor")
        XCTAssertEqual(ChatBackground.label([task(.monitor), task(.monitor)]), "2 monitors")
        XCTAssertEqual(ChatBackground.label([task(.shell)]), "1 shell")
        XCTAssertEqual(ChatBackground.label([task(.unknown("cron"))]), "1 background task")
    }

    func testAScheduledWakeupReadsItsTimeFromItsIDAndCountsApart() {
        let wakeup = ChatInfoBackgroundItem(
            id: "wakeup-1800000000000-toolu_w", kind: .monitor, description: "Scheduled wakeup", command: nil,
            startedAt: 1_799_999_000_000)
        let monitor = ChatInfoBackgroundItem(
            id: "toolu_m", kind: .monitor, description: "Watch CI", command: nil, startedAt: 1_799_999_000_000)
        XCTAssertEqual(ChatBackground.wakesAt(wakeup.id), 1_800_000_000_000)
        XCTAssertNil(ChatBackground.wakesAt(monitor.id))
        XCTAssertNil(ChatBackground.wakesAt("wakeup-later-toolu_w"))
        XCTAssertEqual(ChatBackground.label([wakeup]), "1 scheduled wakeup")
        XCTAssertEqual(ChatBackground.label([monitor, wakeup, wakeup]), "1 monitor · 2 scheduled wakeups")
        XCTAssertEqual(ChatBackground.icon(shell: false, wakeupsOnly: true), "clock")
        XCTAssertEqual(
            ChatBackground.name(id: wakeup.id, description: "", command: nil, kind: .monitor), "Scheduled wakeup")
        let fires = Date(timeIntervalSince1970: 1_800_000_000)
        XCTAssertEqual(
            ChatBackground.time(id: wakeup.id, startedAt: wakeup.startedAt, now: fires),
            "wakes at \(Format.moment(fires, now: fires))")
    }

    /// A pushed page makes its chat screen disappear, and a chat nobody holds stops: without the page holding it, the
    /// questions and approvals of the parent chat never reached the composer under a sub-agent.
    @MainActor func testASubagentPageHoldsItsChatOnceItsScreenLetsGo() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        let disconnected: (JSONValue) throws -> JSONValue = { _ in throw MachineClientError.disconnected }
        let machine = ScriptedMachine([.chatAttach: disconnected, .chatSubagent: disconnected])
        let model = session.retainChat(ChatModel(client: machine, chatID: "chat", machineID: "machine"))
        let crumb = SubagentCrumb(agent("one"))
        let host = UIHostingController(
            rootView: NavigationStack { SubagentConversationPage(model: model, crumb: crumb, session: session) })
        let window = UIWindow.showing(host)
        await displayFrames(10)

        session.releaseChat(model)
        await displayFrames(10)
        XCTAssertFalse(machine.requests.contains(.chatDetach))

        window.close()
        await displayFrames(10)
        XCTAssertTrue(machine.requests.contains(.chatDetach))
    }

    /// The machine finds an agent only in a chat it has loaded, which the one that started this may not be.
    @MainActor func testAnAgentBelowAnotherIsReadOnceTheOneThatStartedItIsLoaded() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        var asked: [String] = []
        let machine = ScriptedMachine([
            .chatAttach: { payload in
                asked.append("attach \(payload["chatId"]?.stringValue ?? "")")
                throw MachineClientError.disconnected
            },
            .chatSubagent: { payload in
                asked.append("read \(payload["chatId"]?.stringValue ?? "")")
                throw MachineClientError.disconnected
            },
        ])
        let root = ChatModel(client: machine, chatID: "lead", machineID: "machine")
        let crumb = SubagentCrumb(toolUseID: "use", description: "Find loops", chatID: "helper")
        let host = UIHostingController(
            rootView: NavigationStack {
                SubagentOpener(model: root, crumb: crumb, session: session) { opener in
                    SubagentConversationPage(
                        model: opener, crumb: crumb, session: session, root: root.presentation)
                }
            })
        let window = UIWindow.showing(host)
        defer { window.close() }
        await displayFrames(20)
        XCTAssertEqual(asked.first, "attach helper")
        XCTAssertTrue(asked.contains("read helper"), "\(asked)")
        XCTAssertFalse(asked.contains { $0.hasSuffix("lead") }, "\(asked)")
    }

    /// A fork's copy of a row never follows its task, so once the task is known the page moves to the chat that gave it.
    @MainActor func testAnOpenPageOfACopiedRowMovesToTheAgentThatHasTheTask() async throws {
        try NativePresentationProbe.enableAccessibility()
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        let row = { (child: String) in
            self.agentValue(
                "task-1", started: 10,
                extra: [
                    "toolUseId": .string("task-1"), "origin": .string("ruimte"), "childId": .string(child),
                ])
        }
        var read: [String] = []
        let machine = ScriptedMachine([
            .chatAttach: { payload in
                let chat = payload["chatId"]?.stringValue ?? ""
                var info: [String: JSONValue] = ["chatId": .string(chat), "activeTurnId": .null]
                if chat == "fork" {
                    info["forkOf"] = .object(["chatId": .string("parent"), "turnId": .string("t"), "at": .number(15)])
                }
                return .object([
                    "info": ChatWire.info(info), "items": .array([row(chat == "fork" ? "before" : "after")]),
                ])
            },
            .chatSubagent: { payload in
                let chat = payload["chatId"]?.stringValue ?? ""
                if payload["watch"] != .bool(false) { read.append(chat) }
                let child = chat == "fork" ? "before" : "after"
                let request = ChatWire.item([
                    "id": .string("ask-\(child)"), "kind": .string("approval"), "requestId": .string("ask-\(child)"),
                    "toolName": .string("Bash"), "description": .string("Command of \(child)"),
                    "input": .object(["command": .string("run-\(child)")]),
                ])
                return .object([
                    "items": .array([]), "history": .object(["cursor": .null, "hasMore": .bool(false)]),
                    "live": .bool(true), "source": .string("claude-transcript"), "pending": .array([request]),
                    "context": .object([
                        "provider": .string("claude"), "cwd": .string("/tree"), "chatId": .string(child),
                    ]),
                ])
            },
        ])
        let fork = session.retainChat(ChatModel(client: machine, chatID: "fork", machineID: "machine"))
        defer { session.releaseChat(fork) }
        fork.furnish(session: session, workspace: nil)
        await displayFrames(10)
        let crumb = SubagentCrumb(row("before").chatItem.subagentItem!)
        let host = UIHostingController(
            rootView: NavigationStack {
                SubagentOpener(model: fork, crumb: crumb, session: session) { opener in
                    SubagentConversationPage(model: opener, crumb: crumb, session: session, root: fork.presentation)
                }
            })
        let window = UIWindow.showing(host)
        defer { window.close() }
        _ = NativePresentationProbe.labels(in: host.view)
        await displayFrames(20)
        XCTAssertEqual(Set(read), ["fork"])
        let waiting = NativePresentationProbe.labels(in: host.view)
        XCTAssertFalse(waiting.contains { $0.contains("run-") }, "\(waiting)")

        session.tasks.put(TaskWire.task("1", parent: "parent", child: "after", created: 10))
        await displayFrames(30)
        XCTAssertEqual(read.last, "parent")
        let moved = NativePresentationProbe.labels(in: host.view)
        XCTAssertTrue(moved.contains { $0.contains("run-after") }, "\(moved)")
        XCTAssertFalse(moved.contains { $0.contains("run-before") }, "\(moved)")
    }

    @MainActor func testAConversationIsReadAgainOnceTheChatThatFailedToLoadIsThere() async throws {
        let runtime = AppRuntime(connections: MachineConnections(monitorPaths: false))
        defer { runtime.connections.disconnectAll() }
        let session = SharedMachineSession.test(runtime: runtime)
        var loaded = false
        var asked: [String] = []
        let machine = ScriptedMachine([
            .chatAttach: { _ in
                asked.append("attach")
                guard loaded else { throw MachineClientError.server(code: "chat-not-found", message: "Not loaded") }
                return .object(["info": ChatWire.info(["chatId": .string("helper")]), "items": .array([])])
            },
            .chatSubagent: { _ in
                asked.append("read")
                throw MachineClientError.server(code: "chat-not-found", message: "Not loaded")
            },
        ])
        let root = ChatModel(client: machine, chatID: "lead", machineID: "machine")
        let crumb = SubagentCrumb(toolUseID: "use", description: "Find loops", chatID: "helper")
        let host = UIHostingController(
            rootView: NavigationStack {
                SubagentOpener(model: root, crumb: crumb, session: session) { opener in
                    SubagentConversationPage(
                        model: opener, crumb: crumb, session: session, root: root.presentation)
                }
            })
        let window = UIWindow.showing(host)
        defer { window.close() }
        await displayFrames(20)
        XCTAssertEqual(asked, ["attach", "read"], "A failed chat is not asked for again by itself")

        loaded = true
        asked = []
        let opener = session.retainChat(ChatModel(client: machine, chatID: "helper", machineID: "machine"))
        defer { session.releaseChat(opener) }
        opener.attach()
        await displayFrames(20)
        XCTAssertEqual(asked, ["attach", "read"], "Once, since the next failure is a real one")
    }

    /// Only a row without a tool use opens in place, so that is the one whose own steps follow the setting.
    @MainActor func testAnOpenRowLeavesOutItsToolLinesWhileTheyAreHiddenAndKeepsItsTextAndImages() async throws {
        // Without UIKit's accessibility bridge the hosted row exposes no labels, whichever test ran before.
        try NativePresentationProbe.enableAccessibility()
        let row = ChatItemState(agentValue("one", status: "done", extra: ["toolUseId": .string("")]).chatItem)
        let steps = [
            toolValue("read", parent: "", created: 1, input: .object(["file_path": .string("notes.md")])),
            ChatWire.item([
                "id": .string("text"), "kind": .string("assistant"), "text": .string("Looked it over."),
            ]),
            ChatWire.item([
                "id": .string("image"), "kind": .string("tool"), "name": .string("ImageGeneration"),
                "parentToolUseId": .string(""), "createdAt": .number(3), "state": .string("running"),
                "input": .object([:]),
            ]),
        ]
        let branch = ChatSubagentBranch(row, children: ["": steps.map { ChatItemState($0.chatItem) }])
        let presentation = ChatPresentation()
        presentation.toggleSubagent("one")
        let host = UIHostingController(rootView: ChatSubagentRow(branch: branch, presentation: presentation))
        let window = UIWindow.showing(host, size: CGSize(width: 402, height: 874))
        defer { window.close() }
        // The steps reach the accessibility tree only on a read after the first one.
        _ = NativePresentationProbe.labels(in: host.view)
        let shown = { () async -> [String] in
            await displayFrames(10)
            return NativePresentationProbe.labels(in: host.view)
        }

        let everything = await shown()
        XCTAssertTrue(everything.contains("Read, notes.md"), "\(everything)")
        XCTAssertTrue(everything.contains("Looked it over."), "\(everything)")
        XCTAssertTrue(everything.contains { $0.hasPrefix("Generating image") }, "\(everything)")

        presentation.setHidesToolCalls(true)
        let hidden = await shown()
        XCTAssertFalse(hidden.contains("Read, notes.md"), "\(hidden)")
        XCTAssertTrue(hidden.contains("Looked it over."), "\(hidden)")
        XCTAssertTrue(hidden.contains { $0.hasPrefix("Generating image") }, "\(hidden)")
    }
}

@MainActor private final class SubagentMachine: MachineRequesting {
    var page: [String: JSONValue] = [:]
    var payloads: [JSONValue] = []
    var handlers: [@MainActor @Sendable (JSONValue) -> Void] = []
    /// Keeps the next request open until `release`.
    var holdsNext = false
    private var held: CheckedContinuation<Void, Never>?
    private var waiters: [(Int, CheckedContinuation<Void, Never>)] = []

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        XCTAssertEqual(type, .chatSubagent)
        payloads.append(payload)
        let reached = waiters.filter { payloads.count >= $0.0 }
        waiters.removeAll { payloads.count >= $0.0 }
        reached.forEach { $0.1.resume() }
        if holdsNext {
            holdsNext = false
            await withCheckedContinuation { held = $0 }
        }
        return .object(
            [
                "items": .array([
                    ChatWire.item(["id": .string("1"), "kind": .string("assistant"), "text": .string("Hi")])
                ]),
                "history": .object(["cursor": .null]), "source": .string("claude-transcript"), "live": .bool(true),
            ].merging(page) { _, given in given })
    }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        if event == .chatSubagentChanged { handlers.append(handler) }
        return {}
    }

    func release() {
        held?.resume()
        held = nil
    }

    func wait(for count: Int) async {
        if payloads.count < count { await withCheckedContinuation { waiters.append((count, $0)) } }
        for _ in 0..<10 { await Task.yield() }
    }
}
