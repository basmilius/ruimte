import Observation
import RuimtePulsar
import RuimteShared
import XCTest

@testable import Ruimte

final class NowBoardTests: XCTestCase {
    private func project(
        _ id: String, name: String, opened: Double, scratch: Bool = false, views: [JSONValue]?
    ) -> ProjectSidebarEntry {
        ProjectRowWire.sidebarEntry(
            ProjectRowWire.summary(id, name: name, opened: opened, scratch: scratch), views: views
        ).sidebarEntry
    }

    private func view(_ id: String, kind: String, name: String = "", nodes: [JSONValue] = []) -> JSONValue {
        ProjectRowWire.sidebarView(id, kind: kind, name: name, nodes: nodes)
    }

    private func node(_ id: String, kind: String, title: String) -> JSONValue {
        ProjectRowWire.sidebarNode(id, kind: kind, title: title)
    }

    func testSectionsFollowStatusAndUnseen() {
        let projects = [
            project(
                "app", name: "Recept Maker", opened: 10,
                views: [
                    view("chat-a", kind: "chat", name: "Refactor reconnect loop"),
                    view(
                        "canvas", kind: "canvas", name: "Main canvas",
                        nodes: [
                            node("term", kind: "terminal", title: "bun dev"),
                            node("chat-b", kind: "chat", title: "Add shopping list"),
                        ]),
                    view("chat-c", kind: "chat", name: "Update case study"),
                    view("chat-d", kind: "chat", name: "Idle"),
                ])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["chat-a": .needsYou, "term": .running, "chat-b": .running, "chat-c": .idle],
                    unseen: ["chat-c", "chat-a"]))
        ])
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["chat-a"])
        XCTAssertEqual(board.working.map(\.target.itemID), ["term", "chat-b"])
        XCTAssertEqual(board.finished.map(\.target.itemID), ["chat-c"])
        XCTAssertEqual(board.working.first?.target.viewID, "canvas")
        XCTAssertEqual(board.working.first?.title, "bun dev")
        XCTAssertEqual(board.needsYou.first?.projectName, "Recept Maker")
    }

    func testALaterChatOfADesignStandsAsItselfAndOpensInTheDesign() throws {
        func holding(_ chats: [String], _ item: JSONValue) -> JSONValue {
            item.setting("chats", .array(chats.map(JSONValue.string)))
        }
        let design = view("site", kind: "unknown", name: "Lighthouse site").setting("design", .bool(true))
            .setting("self", holding(["later", "idle"], node("site", kind: "chat", title: "Lighthouse site")))
        let canvas = view(
            "canvas", kind: "canvas", name: "Main",
            nodes: [holding(["board-later"], node("board", kind: "chat", title: "Board"))])
        let projects = [project("app", name: "Lighthouse", opened: 1, views: [design, canvas])]
        let attention = NowAttention(statuses: ["later": .running, "board-later": .needsYou])
        let board = NowBoard.build([
            NowMachineInput(machineID: "mac", machineName: "MacBook Pro", projects: projects, attention: attention)
        ])
        XCTAssertEqual(board.working.map(\.target.itemID), ["later"])
        XCTAssertEqual(board.working.first?.title, "Lighthouse site")
        XCTAssertEqual(board.working.first?.target.viewID, "site")
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["board-later"])
        let glyph = try XCTUnwrap(ProjectKinds.row("design")?.icon)
        XCTAssertEqual(board.working.first?.iconName, glyph)
        XCTAssertEqual(board.needsYou.first?.iconName, glyph)

        let target = try XCTUnwrap(NowBoard.locate("later", machineID: "mac", in: projects))
        XCTAssertEqual(target.viewID, "site")
        XCTAssertEqual(NowBoard.preview(target, in: projects)?.item.id, "site")
        let onCanvas = try XCTUnwrap(NowBoard.locate("board-later", machineID: "mac", in: projects))
        XCTAssertEqual(onCanvas.viewID, "canvas")
        XCTAssertEqual(NowBoard.preview(onCanvas, in: projects)?.item.id, "board")

        let activity = ProjectOverview.activity(
            views: projects[0].views ?? [], attention: attention, snoozed: [])
        XCTAssertEqual(activity.working, 1)
        XCTAssertEqual(activity.needsYou, 1)
    }

    @MainActor func testTheFirstChatOfADesignIsAnsweredWhereItWaits() throws {
        let design = view("site", kind: "unknown", name: "Lighthouse site").setting("design", .bool(true))
            .setting("self", node("site", kind: "chat", title: "Lighthouse site"))
        let request = try XCTUnwrap(
            NowRequest(
                .object([
                    "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("approval"),
                    "createdAt": .number(5),
                    "approval": .object([
                        "toolName": .string("Bash"), "subject": .string("bun install"), "description": .null,
                        "command": .string("bun install"), "canAllowAlways": .bool(false),
                    ]),
                ])))
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro",
                projects: [project("app", name: "Lighthouse", opened: 1, views: [design])],
                attention: NowAttention(statuses: ["site": .needsYou], requests: ["site": [request]]))
        ])
        XCTAssertNotNil(NowModel().request(of: try XCTUnwrap(board.needsYou.first)))
    }

    private func board(_ ids: [String], _ attention: NowAttention, snoozes: [String: Date] = [:]) -> NowBoard {
        NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro",
                projects: [project("app", name: "App", opened: 1, views: ids.map { view($0, kind: "chat") })],
                attention: attention, snoozes: snoozes)
        ])
    }

    private func ids(_ entries: [ProjectViewEntry]) -> [String] { entries.map(\.target.itemID) }

    func testEveryAgentStandsInTheOneGroupTheDesktopPutsItIn() {
        let paused = NodeStop.paused(overload: false, resetsAt: nil, resumeAt: 9_000)
        let board = board(
            [
                "asks", "failed", "failed-delegating", "old-error", "seen-error", "silent", "silent-idle", "paused",
                "paused-delegating", "works", "shell", "done", "rest",
            ],
            NowAttention(
                statuses: [
                    "asks": .needsYou, "failed": .idle, "failed-delegating": .idle, "old-error": .error,
                    "seen-error": .error, "silent": .running, "silent-idle": .idle, "paused": .idle,
                    "paused-delegating": .idle, "works": .running, "shell": .idle, "done": .idle, "rest": .idle,
                ],
                unseen: ["failed", "old-error", "paused", "done", "shell"],
                delegating: ["failed-delegating", "paused-delegating"],
                activity: ["shell": ChatActivity(background: [.init(description: "bun dev", startedAt: 1)])],
                finishedAt: ["failed": 5_000, "done": 6_000, "rest": 4_000, "paused": 3_000, "seen-error": 2_000],
                stops: [
                    "asks": .failed(at: 1), "failed": .failed(at: 5_000), "failed-delegating": .failed(at: 1),
                    "paused": paused, "paused-delegating": paused,
                ],
                silentSince: ["silent": 7_000, "silent-idle": 7_000]))
        XCTAssertEqual(ids(board.needsYou), ["asks"])
        XCTAssertEqual(ids(board.failed), ["failed", "failed-delegating", "old-error"])
        XCTAssertEqual(ids(board.silent), ["silent"])
        XCTAssertEqual(ids(board.paused), ["paused", "paused-delegating"])
        XCTAssertEqual(ids(board.working), ["works", "shell"])
        XCTAssertEqual(ids(board.finished), ["done"])
        // What failed or stands still is no finished turn, so it leaves the list of those.
        XCTAssertEqual(ids(board.recentlyFinished), ["done", "rest", "seen-error"])
    }

    func testARowSaysSinceWhenItFailedOrWentSilentAndAPausedOneNothing() {
        let board = board(
            ["failed", "silent", "paused"],
            NowAttention(
                statuses: ["failed": .idle, "silent": .running, "paused": .idle], finishedAt: ["paused": 60_000],
                stops: [
                    "failed": .failed(at: 120_000), "paused": .paused(overload: true, resetsAt: nil, resumeAt: 1),
                ], silentSince: ["silent": 180_000]))
        XCTAssertEqual(ProjectOverview.tone(board.failed[0]), .failed)
        XCTAssertEqual(ProjectOverview.moment(board.failed[0]), Date(timeIntervalSince1970: 120))
        XCTAssertEqual(ProjectOverview.tone(board.silent[0]), .silent)
        XCTAssertEqual(ProjectOverview.moment(board.silent[0]), Date(timeIntervalSince1970: 180))
        XCTAssertEqual(ProjectOverview.tone(board.paused[0]), .paused)
        XCTAssertNil(ProjectOverview.moment(board.paused[0]))
        let project = UnifiedProjectRow.ID(machineID: "mac", projectID: "app")
        XCTAssertEqual(ids(ProjectOverview.moving(project, board: board)), ["silent", "failed", "paused"])
    }

    func testTheBadgeLeavesOutAFinishedAgentNoProjectLists() throws {
        let machine = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [
                project(
                    "app", name: "App", opened: 1,
                    views: [
                        view("done", kind: "chat"),
                        view("canvas", kind: "canvas", nodes: [node("node", kind: "chat", title: "Node")]),
                        view("later", kind: "chat"),
                    ])
            ],
            attention: NowAttention(
                statuses: ["routine": .needsYou, "later": .needsYou, "hidden": .idle],
                unseen: ["done", "node", "hidden"]),
            snoozes: ["later": Date(timeIntervalSince1970: 1)])
        let keys = NowBoard.attentionKeys([machine], entries: NowBoard.entries([machine]))
        let expected = try ["done", "node", "routine"].map {
            try PushReplayLedger.nodeKey(machineID: "mac", nodeID: $0)
        }
        XCTAssertEqual(keys, Set(expected))
    }

    func testRecentlyFinishedListsWhatStoppedReadOrNotTheLatestFirst() {
        let ids = (1...12).map { "done-\($0)" }
        let projects = [
            project(
                "new", name: "New", opened: 20,
                views: (ids.prefix(6) + ["running", "asks", "never"]).map { view($0, kind: "chat") }),
            project("old", name: "Old", opened: 10, views: ids.suffix(6).map { view($0, kind: "chat") }),
        ]
        var finishedAt = Dictionary(uniqueKeysWithValues: ids.enumerated().map { ($1, Double($0 + 1) * 1000) })
        finishedAt["running"] = 100_000
        finishedAt["asks"] = 100_000
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["running": .running, "asks": .needsYou], unseen: ["done-1", "done-12"],
                    finishedAt: finishedAt))
        ])
        XCTAssertEqual(board.recentlyFinished.map(\.target.itemID), (1...12).reversed().map { "done-\($0)" })
        XCTAssertEqual(board.recentlyFinished.map(\.unseen).filter { $0 }.count, 2)
        XCTAssertEqual(board.finished.map(\.target.itemID), ["done-1", "done-12"])
    }

    @MainActor func testAParentWaitsThroughItsChildOnlyWhileTheChildIsNotOnNowItself() {
        let projects = [
            project(
                "app", name: "Recept Maker", opened: 10,
                views: [
                    view("lead", kind: "chat", name: "Release plan"),
                    view("other", kind: "chat", name: "Docs pass"),
                    view("asks", kind: "chat", name: "Changelog"),
                ])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["lead": .idle, "other": .idle, "asks": .needsYou],
                    delegating: ["lead", "other"],
                    waitingChildren: [
                        "lead": WaitingChild(id: "hidden", title: "Write the notes", reason: .person),
                        "other": WaitingChild(id: "asks", title: "Changelog", reason: .person),
                    ]))
        ])
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["lead", "asks"])
        XCTAssertEqual(board.working.map(\.target.itemID), ["other"])
        XCTAssertEqual(
            NowCard.subtitle(board.needsYou[0]), "Recept Maker · Sub-agent waiting")
        XCTAssertEqual(NowCard.childLine(board.needsYou[0]), "Sub-agent: Write the notes")
        XCTAssertNil(NowCard.childLine(board.needsYou[1]))
    }

    /// A child stopped on a usage limit asks nothing, so a parent another child works for stays among the working.
    @MainActor func testAParentWithOneChildPausedOnALimitAndAnotherAtWorkNeedsNoAnswer() {
        let projects = [
            project("app", name: "Recept Maker", opened: 10, views: [view("lead", kind: "chat", name: "Release plan")])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["lead": .idle], delegating: ["lead"],
                    waitingChildren: ["lead": WaitingChild(id: "limited", title: "Run the suite", reason: .limit)]))
        ])
        XCTAssertEqual(board.needsYou.map(\.target.itemID), [])
        XCTAssertEqual(board.working.map(\.target.itemID), ["lead"])
        XCTAssertEqual(board.working[0].workingLine, "Recept Maker · Sub-agent paused")
        XCTAssertEqual(NowCard.subtitle(board.working[0]), "Recept Maker")
    }

    /// A sub-agent no view holds is on Now only through its parent, so the parent's card shows what it asks and answers
    /// it in the sub-agent's own chat, as the desktop's Needs you card does.
    @MainActor func testAParentsCardShowsAndAnswersWhatItsHiddenChildAsks() throws {
        let request = try XCTUnwrap(
            NowRequest(
                .object([
                    "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("approval"),
                    "createdAt": .number(5),
                    "approval": .object([
                        "toolName": .string("Bash"), "subject": .string("bun install"), "description": .null,
                        "command": .string("bun install"), "canAllowAlways": .bool(false),
                    ]),
                ])))
        let projects = [
            project("app", name: "Recept Maker", opened: 10, views: [view("lead", kind: "chat", name: "Release plan")])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["lead": .idle, "hidden": .needsYou], requests: ["hidden": [request]],
                    providers: ["lead": "codex", "hidden": "claude"], delegating: ["lead"],
                    waitingChildren: ["lead": WaitingChild(id: "hidden", title: "Install", reason: .person)]),
                denyReason: ["claude"])
        ])
        let card = try XCTUnwrap(board.needsYou.first)
        XCTAssertEqual(card.target.itemID, "lead")
        XCTAssertEqual(card.requests, [request])
        XCTAssertEqual(card.requestChatID, "hidden")
        XCTAssertEqual(card.waitingSince, 5)
        XCTAssertTrue(card.repliesWithMessage)
        XCTAssertEqual(NowCard.childLine(card), "Sub-agent: Install")
        // A chat that asks something itself answers its own.
        XCTAssertEqual(
            NowBoard.build([
                NowMachineInput(
                    machineID: "mac", machineName: "MacBook Pro", projects: projects,
                    attention: NowAttention(statuses: ["lead": .needsYou], requests: ["lead": [request]]))
            ]).needsYou.first?.requestChatID, "lead")
    }

    func testProjectsOpenedLastComeFirstAcrossMachines() {
        let mac = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [project("old", name: "Old", opened: 1, views: [view("one", kind: "chat")])],
            attention: NowAttention(statuses: ["one": .running]))
        let studio = NowMachineInput(
            machineID: "studio", machineName: "Studio",
            projects: [
                project("chats", name: "scratch", opened: 5, scratch: true, views: [view("two", kind: "terminal")])
            ],
            attention: NowAttention(statuses: ["two": .running]))
        let board = NowBoard.build([mac, studio])
        XCTAssertEqual(board.working.map(\.target.itemID), ["two", "one"])
        XCTAssertEqual(board.working.first?.projectName, "Chats")
        XCTAssertEqual(board.working.first?.title, "Terminal")
    }

    func testDividersUnreadableProjectsAndUnknownSessionsStayOut() {
        let input = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [
                project(
                    "app", name: "App", opened: 1,
                    views: [view("line", kind: "separator"), view("chat", kind: "chat", name: "Chat")]),
                project("broken", name: "Broken", opened: 2, views: nil),
            ],
            attention: NowAttention(statuses: ["line": .running, "elsewhere": .needsYou, "chat": .exited]))
        let board = NowBoard.build([input])
        XCTAssertTrue(board.isEmpty)
        XCTAssertEqual(NowBoard.entries([input]).map(\.target.itemID), ["chat"])
    }

    func testAViewWithAnImageCarriesItToNowSearchAndTheSidebarAndANodeDoesNot() {
        let digest = String(repeating: "c", count: 64)
        let image = JSONValue.object(["light": .object(["digest": .string(digest), "ext": .string("png")])])
        let input = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [
                project(
                    "app", name: "App", opened: 1,
                    views: [
                        view("canvas", kind: "canvas", nodes: [node("agent", kind: "chat", title: "Agent")])
                            .setting("image", image),
                        view("plain", kind: "chat"),
                    ])
            ],
            attention: NowAttention(statuses: [:]))
        let entries = Dictionary(uniqueKeysWithValues: NowBoard.entries([input]).map { ($0.target.itemID, $0) })
        XCTAssertEqual(
            entries["canvas"]?.artwork,
            ViewArtworkReference(
                machineID: "mac", projectID: "app", viewID: "canvas",
                image: ViewImage(light: .init(digest: digest, ext: "png"), dark: nil)))
        XCTAssertNil(entries["agent"]?.artwork)
        XCTAssertNil(entries["plain"]?.artwork)
    }

    func testLocateFindsAViewOrTheCanvasHoldingANode() {
        let projects = [
            project("a", name: "A", opened: 1, views: [view("chat", kind: "chat")]),
            project(
                "b", name: "B", opened: 2,
                views: [view("canvas", kind: "canvas", nodes: [node("term", kind: "terminal", title: "Shell")])]),
        ]
        XCTAssertEqual(
            NowBoard.locate("chat", machineID: "mac", in: projects),
            ProjectViewTarget(machineID: "mac", projectID: "a", viewID: "chat", itemID: "chat"))
        XCTAssertEqual(
            NowBoard.locate("term", machineID: "mac", in: projects),
            ProjectViewTarget(machineID: "mac", projectID: "b", viewID: "canvas", itemID: "term"))
        XCTAssertNil(NowBoard.locate("gone", machineID: "mac", in: projects))
        XCTAssertNil(NowBoard.locate("", machineID: "mac", in: projects))
    }

    func testPreviewHoldsTheRowATargetOpensAndItsProjectsName() {
        let projects = [
            project("a", name: "A", opened: 1, views: [view("chat", kind: "chat", name: "Plan")]),
            project(
                "b", name: "B", opened: 2,
                views: [view("canvas", kind: "canvas", nodes: [node("term", kind: "terminal", title: "Shell")])]),
        ]
        let chat = NowBoard.preview(
            ProjectViewTarget(machineID: "mac", projectID: "a", viewID: "chat", itemID: "chat"), in: projects)
        XCTAssertEqual(chat?.item.name, "Plan")
        XCTAssertEqual(chat?.projectName, "A")
        let term = NowBoard.preview(
            ProjectViewTarget(machineID: "mac", projectID: "b", viewID: "canvas", itemID: "term"), in: projects)
        XCTAssertEqual(term?.item.kind, "terminal")
        XCTAssertEqual(term?.projectName, "B")
        XCTAssertNil(
            NowBoard.preview(
                ProjectViewTarget(machineID: "mac", projectID: "a", viewID: "canvas", itemID: "term"), in: projects))
    }

    func testThePaletteFindsAViewByItsTitleOrProject() {
        let input = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [
                project(
                    "app", name: "Recept Maker", opened: 1,
                    views: [
                        view("chat", kind: "chat", name: "Refactor pool"), view("doc", kind: "file", name: "README"),
                    ])
            ])
        let entries = NowBoard.entries([input])
        let rank = { (query: String) in
            PaletteRanking.rank(entries, query: query, text: \.title, extra: \.projectName)
        }
        XCTAssertEqual(rank("pool").map(\.target.itemID), ["chat"])
        XCTAssertEqual(rank("recept").count, 2)
        XCTAssertTrue(rank("  ").isEmpty)
    }
    func testAChatWithWorkStillOutIsWorkingNotFinished() {
        let projects = [
            project(
                "app", name: "App", opened: 1,
                views: [
                    view("subagents", kind: "chat"), view("parent", kind: "chat"), view("asks", kind: "chat"),
                    view("done", kind: "chat"),
                ])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["subagents": .idle, "asks": .needsYou, "done": .idle],
                    unseen: ["subagents", "parent", "done"], delegating: ["subagents", "parent", "asks"]))
        ])
        XCTAssertEqual(board.working.map(\.target.itemID), ["subagents", "parent"])
        XCTAssertTrue(board.working.allSatisfy(\.delegating))
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["asks"])
        XCTAssertFalse(board.needsYou[0].delegating)
        XCTAssertEqual(board.finished.map(\.target.itemID), ["done"])
    }

    func testASnoozedWaitLeavesNeedsYouAndTheFirstToWakeComesFirst() {
        let later = Date(timeIntervalSince1970: 2000)
        let sooner = Date(timeIntervalSince1970: 1000)
        let projects = [
            project(
                "app", name: "App", opened: 1,
                views: [view("a", kind: "chat"), view("b", kind: "chat"), view("c", kind: "terminal")])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(statuses: ["a": .needsYou, "b": .needsYou, "c": .needsYou]),
                snoozes: ["a": later, "b": sooner])
        ])
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["c"])
        XCTAssertEqual(board.snoozed.map(\.target.itemID), ["b", "a"])
        XCTAssertEqual(board.snoozed.first?.snoozedUntil, sooner)
    }

    private func question(_ id: String, at createdAt: Double) throws -> NowRequest {
        try XCTUnwrap(
            NowRequest(
                .object([
                    "requestId": .string(id), "itemId": .string("i"), "kind": .string("question"),
                    "createdAt": .number(createdAt),
                    "question": .object([
                        "questions": .array([
                            .object([
                                "id": .string("q"), "header": .string(""), "question": .string("Which?"),
                                "choices": .array([]), "multiSelect": .bool(false),
                            ])
                        ])
                    ]),
                ])))
    }

    func testACardCarriesItsChatsRequestsAndWhetherADenialTakesAMessage() throws {
        let request = try question("r1", at: 1)
        let projects = [
            project("app", name: "App", opened: 1, views: [view("a", kind: "chat"), view("b", kind: "chat")])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["a": .needsYou, "b": .needsYou], requests: ["a": [request]],
                    providers: ["a": "claude", "b": "codex"]),
                denyReason: ["claude"])
        ])
        XCTAssertEqual(board.needsYou.map(\.requests), [[request], []])
        XCTAssertEqual(board.needsYou.map(\.repliesWithMessage), [true, false])
    }

    private func secret(_ id: String, chat: String, at createdAt: Double) throws -> WaitingCard {
        try .secret(
            JSONValue.object([
                "requestId": .string(id), "nodeId": .string(chat), "projectId": .string("app"),
                "label": .string("Stripe test key"), "reason": .string("To try the checkout"),
                "replaces": .bool(false), "createdAt": .number(createdAt), "expiresAt": .number(createdAt + 600),
            ]).decoded(as: SecretRequest.self))
    }

    private func launch(_ id: String, at createdAt: Double) throws -> LaunchApproval {
        try JSONValue.object([
            "requestId": .string(id), "projectId": .string("app"), "launchId": .string("dev"),
            "name": .string("Dev server"), "held": .array([]), "restart": .bool(false), "changed": .bool(false),
            "createdAt": .number(createdAt), "expiresAt": .number(createdAt + 600),
        ]).decoded(as: LaunchApproval.self)
    }

    func testTheOldestOfARequestAndACardIsShownAndTheOtherWaitsBehindIt() throws {
        let request = try question("r", at: 5)
        let projects = [
            project("app", name: "App", opened: 1, views: [view("a", kind: "chat"), view("b", kind: "chat")])
        ]
        let entries = try NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["a": .needsYou, "b": .needsYou], requests: ["a": [request], "b": [request]],
                    cards: ["a": [secret("old", chat: "a", at: 2)], "b": [secret("new", chat: "b", at: 9)]]))
        ]).needsYou
        let byID = Dictionary(uniqueKeysWithValues: entries.map { ($0.target.itemID, $0) })
        let old = try secret("old", chat: "a", at: 2)
        XCTAssertEqual(byID["a"]?.asks, [.card(old), .request(request)])
        XCTAssertEqual(byID["a"]?.shownAsk(held: nil), .card(old))
        XCTAssertEqual(
            byID["a"]?.shownAsk(held: WaitingAsk.request(request).id), .request(request),
            "an older one that comes in later takes no place from what is on screen")
        XCTAssertEqual(byID["a"]?.shownAsk(held: "request:settled"), .card(old))
        XCTAssertEqual(byID["a"]?.waitingSince, 2)
        XCTAssertEqual(byID["b"]?.shownAsk(held: nil), .request(request))
    }

    @MainActor func testAParentsCardShowsTheCardOfItsHiddenChildUnlessItHasOneItself() throws {
        let projects = [project("app", name: "App", opened: 1, views: [view("lead", kind: "chat")])]
        func shown(_ cards: [String: [WaitingCard]], held: String? = nil) -> ProjectViewEntry? {
            NowBoard.build([
                NowMachineInput(
                    machineID: "mac", machineName: "MacBook Pro", projects: projects,
                    attention: NowAttention(
                        statuses: ["lead": .needsYou, "hidden": .needsYou], cards: cards, delegating: ["lead"],
                        waitingChildren: ["lead": WaitingChild(id: "hidden", title: "Install", reason: .person)]),
                    held: held.map { ["lead": $0] } ?? [:])
            ]).needsYou.first
        }
        let child = try secret("child", chat: "hidden", at: 1)
        let own = try secret("own", chat: "lead", at: 2)
        XCTAssertEqual(shown(["hidden": [child]])?.cards, [child])
        XCTAssertEqual(shown(["hidden": [child], "lead": [own]])?.cards, [own])
        let reading = shown(["hidden": [child], "lead": [own]], held: WaitingAsk.card(child).id)
        XCTAssertEqual(reading?.cards, [child], "what a person reads stays until it is settled")
        XCTAssertEqual(reading?.requestChatID, "hidden")
        XCTAssertEqual(reading.flatMap(NowCard.childLine), "Sub-agent: Install")
        XCTAssertEqual(shown(["lead": [own]], held: WaitingAsk.card(child).id)?.cards, [own])
    }

    func testALaunchWithoutAChatWaitsAsAnEntryOfItsOwn() throws {
        let board = try NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro",
                projects: [project("app", name: "Recept Maker", opened: 1, views: [view("a", kind: "chat")])],
                attention: NowAttention(statuses: ["a": .needsYou]),
                launches: [launch("later", at: 7), launch("first", at: 3)])
        ])
        XCTAssertEqual(board.needsYou.map(\.target.itemID), ["a", "launch:first", "launch:later"])
        let entry = try XCTUnwrap(board.needsYou.first { $0.target.isLaunch })
        XCTAssertEqual(entry.title, "Dev server")
        XCTAssertEqual(entry.projectName, "Recept Maker")
        let first = try launch("first", at: 3)
        XCTAssertEqual(entry.cards, [.proposal(.launch(first))])
        XCTAssertFalse(entry.canSnooze, "the machine has no node to snooze")
        XCTAssertTrue(
            ProjectOverview.moving(.init(machineID: "mac", projectID: "app"), board: board).allSatisfy {
                !$0.target.isLaunch
            }, "it is no view of its project")
    }

    func testTheWidgetsGetWhatNeedsYouWithWhatEachWaitsOnAndHowManyWork() throws {
        let edit = try XCTUnwrap(
            NowRequest(
                .object([
                    "requestId": .string("r"), "itemId": .string("i"), "kind": .string("approval"),
                    "createdAt": .number(1),
                    "approval": .object([
                        "toolName": .string("Edit"), "subject": .string("src/transport/pool.ts"), "description": .null,
                        "path": .string("src/transport/pool.ts"), "canAllowAlways": .bool(false),
                    ]),
                ])))
        let projects = [
            project(
                "app", name: "Recept Maker", opened: 1,
                views: [
                    view("a", kind: "chat", name: "Refactor"), view("b", kind: "chat", name: "Old"),
                    view("c", kind: "terminal", name: "Shell"), view("d", kind: "chat", name: "Busy"),
                    view("e", kind: "chat", name: "Checkout"),
                ])
        ]
        let board = try NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["a": .needsYou, "b": .needsYou, "c": .needsYou, "d": .running, "e": .needsYou],
                    requests: ["a": [edit]],
                    cards: ["e": [secret("s", chat: "e", at: 1), secret("t", chat: "e", at: 2)]]),
                launches: [launch("l", at: 1)])
        ])
        let snapshot = NeedsYouWidgetRecorder.snapshot(board, at: Date(timeIntervalSince1970: 1))
        XCTAssertEqual(
            snapshot.items.map(\.detail),
            [
                "Wants to edit a file", "Waiting for your answer", "Waiting in the terminal",
                "Asks for a secret, and 1 more", "Wants to start a launch",
            ])
        XCTAssertEqual(snapshot.items.map(\.target), ["chat", "chat", "terminal", "chat", "chat"])
        XCTAssertEqual(snapshot.working, 1)
        XCTAssertEqual(snapshot.workingProjects, 1)
        XCTAssertEqual(snapshot.items[0].url?.absoluteString, "ruimte://node?machine=mac&node=a&target=chat")
        XCTAssertTrue(snapshot.says(NeedsYouWidgetRecorder.snapshot(board, at: Date(timeIntervalSince1970: 2))))
    }

    func testACardSaysItsKindInTheWordsOfThePushAndNothingItHolds() throws {
        func merge(hooks: [String]) throws -> WaitingAsk {
            let proposal = try JSONValue.object([
                "proposalId": .string("m"), "chatId": .string("chat"), "branch": .string("ruimte/secret-branch"),
                "into": .string("main"),
                "strategy": .string("merge"), "target": .string("/Users/person/repo"),
                "hooks": .array(
                    hooks.map { .object(["name": .string($0), "events": .array([.string($0)])]) }),
                "stale": .bool(false),
                "createdAt": .number(1), "expiresAt": .number(601),
            ]).decoded(as: MergeProposal.self)
            return try .card(.proposal(XCTUnwrap(ChatProposal(merge: proposal))))
        }
        func tunnel(_ action: String) throws -> WaitingAsk {
            let proposal = try JSONValue.object([
                "proposalId": .string("t"), "chatId": .string("chat"), "action": .string(action),
                "kind": .string("dev"), "hostname": .string("app.example.com"), "port": .number(5173),
                "reason": .string("Try"), "stale": .bool(false), "createdAt": .number(1), "expiresAt": .number(601),
            ]).decoded(as: TunnelProposal.self)
            return try .card(.proposal(XCTUnwrap(ChatProposal(tunnel: proposal))))
        }
        // The lines of `apps/server/src/push/wait-text.ts`.
        XCTAssertEqual(try merge(hooks: []).line, "Wants to merge a branch")
        XCTAssertEqual(try merge(hooks: ["pre-merge-commit"]).line, "Wants to merge, runs 1 hook")
        XCTAssertEqual(try merge(hooks: ["pre-merge-commit", "post-merge"]).line, "Wants to merge, runs 2 hooks")
        XCTAssertEqual(try tunnel("add").line, "Wants to open a public address")
        XCTAssertEqual(try tunnel("off").line, "Wants to change a tunnel")
        XCTAssertEqual(try WaitingAsk.card(secret("s", chat: "chat", at: 1)).line, "Asks for a secret")
        XCTAssertEqual(
            try WaitingAsk.card(.proposal(.launch(launch("l", at: 1)))).line, "Wants to start a launch")
    }

    func testTheNeedsYouWidgetKeepsWhatWasKnownOfAMachineThatDidNotAnswerYet() {
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro",
                projects: [
                    project(
                        "app", name: "App", opened: 1,
                        views: [view("asks", kind: "chat"), view("busy", kind: "chat")])
                ], attention: NowAttention(statuses: ["asks": .needsYou, "busy": .running]))
        ])
        let before = NeedsYouWidgetSnapshot(
            items: ["mac", "away"].map {
                NeedsYouWidgetItem(
                    machineID: $0, projectID: "old", nodeID: "old", target: "chat", title: "Old", projectName: "Old",
                    detail: "")
            }, workingByMachine: ["mac": ["old": 4], "away": ["old": 2]], updatedAt: .distantPast)
        let snapshot = NeedsYouWidgetRecorder.snapshot(board, unheard: ["away"], before: before)
        XCTAssertEqual(snapshot.items.map(\.id), ["mac:asks", "away:old"])
        XCTAssertEqual(snapshot.working, 3)
        XCTAssertEqual(snapshot.workingProjects, 2)

        let answered = NeedsYouWidgetRecorder.snapshot(board, before: snapshot)
        XCTAssertEqual(answered.items.map(\.id), ["mac:asks"])
        XCTAssertEqual(answered.working, 1)
    }

    func testTheWidgetsKeepSinceWhenAnAgentWorksOnlyWhileItGoesOn() {
        let busy = NowMachineInput(
            machineID: "mac", machineName: "MacBook Pro",
            projects: [
                project("app", name: "App", opened: 1, views: [view("busy", kind: "chat"), view("done", kind: "chat")])
            ], attention: NowAttention(statuses: ["busy": .running, "done": .idle]))
        let since = Date(timeIntervalSince1970: 60)
        let before = NeedsYouWidgetSnapshot(
            items: [], workingByMachine: ["mac": ["app": 2]],
            workingSince: ["mac": ["busy": since, "done": .distantPast], "away": ["old": since]], told: ["mac": 7],
            updatedAt: .distantPast)
        let snapshot = NeedsYouWidgetRecorder.snapshot(NowBoard.build([busy]), unheard: ["away"], before: before)
        XCTAssertEqual(snapshot.workingSince, ["mac": ["busy": since], "away": ["old": since]])
        XCTAssertEqual(snapshot.told, ["mac": 7])

        let known = ProjectWidgetProject(
            machineID: "mac", projectID: "app", name: "App", machineName: "MacBook Pro",
            views: ["busy", "done"].map {
                ProjectWidgetView(id: $0, title: $0, icon: "message-square", state: .working, since: since)
            })
        let views = ProjectWidgetRecorder.snapshot(NowBoard.entries([busy]), before: [known]).projects[0].views
        XCTAssertEqual(views.map(\.since), [since, nil])
    }

    func testTheWidgetAnswersTheOneRequestAChatWaitsOnWhenItShowsItWhole() throws {
        func request(_ id: String, _ description: String) throws -> NowRequest {
            let value = JSONValue.object([
                "requestId": .string(id), "itemId": .string(id), "kind": .string("approval"), "createdAt": .number(1),
                "approval": .object([
                    "toolName": .string("Bash"), "subject": .string("bun test"), "description": .string(description),
                    "reason": .string("It leaves the folder"), "canAllowAlways": .bool(false),
                ]),
            ])
            return try XCTUnwrap(NowRequest(value.decoded(as: ChatInfoRequestsItem.self)))
        }
        func approval(_ requests: [NowRequest]) -> PushWidgetApproval? {
            NeedsYouWidgetRecorder.snapshot(
                NowBoard.build([
                    NowMachineInput(
                        machineID: "mac", machineName: "MacBook Pro",
                        projects: [project("app", name: "App", opened: 1, views: [view("a", kind: "chat")])],
                        attention: NowAttention(statuses: ["a": .needsYou], requests: ["a": requests]))
                ])
            ).items.first?.approval
        }
        let short = try request("r", "Run tests")
        XCTAssertEqual(
            approval([short]),
            PushWidgetApproval(nodeId: "a", requestId: "r", text: "Bash: Run tests\nIt leaves the folder"))
        XCTAssertNil(approval([short, try request("s", "Run tests")]))
        XCTAssertNil(approval([try request("r", String(repeating: "x", count: 120))]))
    }

    func testTheNeedsYouWidgetKeepsARunUntilTheRoutinesOfItsMachineAreRead() {
        func item(_ id: String) -> NeedsYouWidgetItem {
            NeedsYouWidgetItem(
                machineID: "mac", projectID: "app", nodeID: id, target: "chat", title: id, projectName: "App",
                detail: "")
        }
        let before = NeedsYouWidgetSnapshot(
            items: ["run", "answered", "launch:gone"].map(item), workingByMachine: [:], updatedAt: .distantPast)
        let unread = NeedsYouWidgetRecorder.snapshot(
            NowBoard(), unreadRoutines: ["mac"], listed: ["mac:answered"], before: before)
        XCTAssertEqual(unread.items.map(\.nodeID), ["run"])
        XCTAssertEqual(NeedsYouWidgetRecorder.snapshot(NowBoard(), before: before).items, [])
    }

    func testTheNeedsYouWidgetSaysNothingWaitsOnlyOnceEveryMachineWasRead() {
        XCTAssertFalse(NeedsYouWidgetRecorder.snapshot(NowBoard(), unreadRoutines: ["mac"]).nothingWaits)
        XCTAssertFalse(NeedsYouWidgetRecorder.snapshot(NowBoard(), unheard: ["mac"]).nothingWaits)
        XCTAssertTrue(NeedsYouWidgetRecorder.snapshot(NowBoard()).nothingWaits)
        XCTAssertTrue(
            NeedsYouWidgetRecorder.snapshot(NowBoard(), unheard: ["mac"], unreadRoutines: ["mac"], lost: ["mac"])
                .nothingWaits, "A machine that sleeps leaves the answer of the others standing")
        XCTAssertFalse(
            NeedsYouWidgetRecorder.snapshot(NowBoard(), unreadRoutines: ["mac"]).says(
                NeedsYouWidgetRecorder.snapshot(NowBoard())))
    }

    /// The routines of a machine may be read before its projects, and every change is written over the last one.
    func testTheNeedsYouWidgetHoldsWhatAMachineToldInPartOnlyOnce() {
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro",
                projects: [
                    project(
                        "app", name: "App", opened: 1,
                        views: [view("asks", kind: "chat"), view("busy", kind: "chat")])
                ], attention: NowAttention(statuses: ["asks": .needsYou, "busy": .running]))
        ])
        var snapshot = NeedsYouWidgetRecorder.snapshot(board)
        for _ in 0..<3 { snapshot = NeedsYouWidgetRecorder.snapshot(board, unheard: ["mac"], before: snapshot) }
        XCTAssertEqual(snapshot.items.map(\.id), ["mac:asks"])
        XCTAssertEqual(snapshot.working, 1)

        // One an earlier version wrote more than once.
        let twice = NeedsYouWidgetSnapshot(
            items: snapshot.items + snapshot.items, workingByMachine: [:], updatedAt: .distantPast)
        let kept = NeedsYouWidgetRecorder.snapshot(NowBoard(), unheard: ["mac"], before: twice)
        XCTAssertEqual(kept.items.map(\.id), ["mac:asks"])
    }

    func testAPushOfAMachineThatDidNotAnswerYetStillFindsItsProject() {
        let map = NotificationSounds.nodeProjects(
            [(machineID: "mac", nodeID: "chat", projectID: "app")], unheard: ["away"],
            before: ["mac:gone": "app", "away:chat": "site"])
        XCTAssertEqual(map, ["mac:chat": "app", "away:chat": "site"])
    }

    func testAWorkingRowSaysOnlyWhatTheMachineToldAndTimesOnlyWorkWithAStart() {
        let projects = [
            project(
                "app", name: "score-engine", opened: 1,
                views: [
                    view("tests", kind: "chat"), view("shells", kind: "chat"), view("delegates", kind: "chat"),
                    view("turn", kind: "chat"),
                ])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["tests": .idle, "shells": .running, "delegates": .idle, "turn": .running],
                    delegating: ["tests", "delegates"],
                    activity: [
                        "tests": ChatActivity(background: [.init(description: "Running sync tests", startedAt: 1_000)]),
                        "shells": ChatActivity(
                            queued: 1,
                            background: [
                                .init(description: "bun dev", startedAt: 5_000),
                                .init(description: "tail log", startedAt: 3_000),
                            ]),
                    ]))
        ])
        let lines = board.working.map(\.workingLine)
        XCTAssertEqual(
            lines,
            [
                "score-engine · Running sync tests", "score-engine · 2 in the background · 1 queued",
                "score-engine · Waiting on delegated work", "score-engine",
            ])
        XCTAssertEqual(board.working.map(\.workingSince), [1_000, 3_000, nil, nil])
    }

    func testACardSaysHowLongItsOldestRequestWaitsAndAFinishedRowWhenItEnded() throws {
        let projects = [
            project("app", name: "score-engine", opened: 1, views: [view("a", kind: "chat"), view("b", kind: "chat")])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["a": .needsYou, "b": .idle], unseen: ["b"],
                    requests: ["a": [try question("new", at: 300_000), try question("old", at: 120_000)]],
                    finishedAt: ["b": 60_000]))
        ])
        let card = try XCTUnwrap(board.needsYou.first)
        XCTAssertEqual(card.waitingSince, 120_000)
        // The card names its project; how long it waits stands apart, on the right of the title.
        XCTAssertEqual(NowCard.subtitle(card), "score-engine")
        XCTAssertEqual(MobileTime.since(Date(timeIntervalSince1970: 120), now: Date(timeIntervalSince1970: 240)), "2m")
        XCTAssertEqual(board.finished.first?.finishedAt, 60_000)
    }

    @MainActor func testADerivedValueIsBuiltOnceUntilWhatItReadChanges() {
        let feed = MemoFeed()
        var builds = 0
        let memo = ObservedMemo {
            builds += 1
            return feed.projects.count
        }
        XCTAssertEqual(memo.value, 0)
        XCTAssertEqual(memo.value, 0)
        XCTAssertEqual(builds, 1)

        let told = InvalidationFlag()
        withObservationTracking {
            _ = memo.value
        } onChange: {
            told.raised = true
        }
        feed.projects.append("app")
        XCTAssertTrue(told.raised, "A reader of the cached value hears the change")
        XCTAssertEqual(memo.value, 1)
        XCTAssertEqual(builds, 2)
        XCTAssertEqual(memo.value, 1)
        XCTAssertEqual(builds, 2)
    }
}

@MainActor @Observable private final class MemoFeed {
    var projects: [String] = []
}
