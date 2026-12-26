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
        XCTAssertFalse(board.namesMachines)
        XCTAssertEqual(board.working.first?.target.viewID, "canvas")
        XCTAssertEqual(board.working.first?.title, "bun dev")
        XCTAssertEqual(board.needsYou.first?.projectName, "Recept Maker")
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

    func testRecentlyFinishedListsTheLastTenThatStoppedReadOrNotTheLatestFirst() {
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
        XCTAssertEqual(board.recentlyFinished.map(\.target.itemID), (3...12).reversed().map { "done-\($0)" })
        XCTAssertEqual(board.recentlyFinished.map(\.unseen).filter { $0 }.count, 1)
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

    /// A child stopped on a usage limit asks nothing, and when no resume is owed it stays paused long after the limit
    /// lifted. Its parent stood in Needs you with "Waiting for your answer" and no question to answer; on the desktop it
    /// works on with a paused mark, and so it does here.
    @MainActor func testAParentWhoseChildIsPausedOnALimitWorksOnAndNeedsNoAnswer() {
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

    func testProjectsOpenedLastComeFirstAndMachinesAreNamedOnlyWhenSeveral() {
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
        XCTAssertTrue(board.namesMachines)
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
                image: ViewImage(light: .init(digest: digest, ext: "png"))))
        XCTAssertNil(entries["agent"]?.artwork)
        XCTAssertNil(entries["plain"]?.artwork)
        XCTAssertEqual(entries["canvas"].map(SidebarShownView.init)?.artwork, entries["canvas"]?.artwork)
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

    func testACardCarriesItsChatsRequestsAndWhetherADenialTakesAMessage() throws {
        let request = try XCTUnwrap(
            NowRequest(
                .object([
                    "requestId": .string("r1"), "itemId": .string("i1"), "kind": .string("question"),
                    "createdAt": .number(1),
                    "question": .object([
                        "questions": .array([
                            .object([
                                "id": .string("q"), "header": .string(""), "question": .string("Which?"),
                                "choices": .array([]), "multiSelect": .bool(false),
                            ])
                        ])
                    ]),
                ])))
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
                ])
        ]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(
                    statuses: ["a": .needsYou, "b": .needsYou, "c": .needsYou, "d": .running],
                    requests: ["a": [edit]]))
        ])
        let snapshot = NeedsYouWidgetRecorder.snapshot(board, at: Date(timeIntervalSince1970: 1))
        XCTAssertEqual(
            snapshot.items.map(\.detail), ["Edit pool.ts", "Waiting for your answer", "Waiting in the terminal"])
        XCTAssertEqual(snapshot.items.map(\.target), ["chat", "chat", "terminal"])
        XCTAssertEqual(snapshot.working, 1)
        XCTAssertEqual(snapshot.workingProjects, 1)
        XCTAssertEqual(snapshot.projects, 1)
        XCTAssertEqual(snapshot.items[0].url?.absoluteString, "ruimte://node?machine=mac&node=a&target=chat")
        XCTAssertTrue(snapshot.says(NeedsYouWidgetRecorder.snapshot(board, at: Date(timeIntervalSince1970: 2))))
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
        func question(_ id: String, at createdAt: Double) throws -> NowRequest {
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

    func testComingUpMergesSnoozesWithTheNextRoutinesByTime() throws {
        let start = Date(timeIntervalSince1970: 1_793_000_000)
        let projects = [project("app", name: "App", opened: 1, views: [view("a", kind: "chat")])]
        let board = NowBoard.build([
            NowMachineInput(
                machineID: "mac", machineName: "MacBook Pro", projects: projects,
                attention: NowAttention(statuses: ["a": .needsYou]),
                snoozes: ["a": start.addingTimeInterval(2 * 3_600)])
        ])
        func routine(_ id: String, in hours: Double) -> ScheduledItem {
            let next = start.addingTimeInterval(hours * 3_600).timeIntervalSince1970 * 1000
            return ScheduledItem(
                machineID: "mac", machineName: "MacBook Pro",
                entry: RoutineWire.entry(id, project: "p", next: next).routineEntry)
        }
        var scheduled = ScheduledBoard()
        scheduled.today = [routine("render", in: 1), routine("changelog", in: 3)]
        scheduled.overnight = [routine("nightly", in: 14)]
        scheduled.later = [routine("weekly", in: 60)]
        let items = NowComingUp.build(snoozed: board.snoozed, scheduled: scheduled, routines: 2)
        XCTAssertEqual(items.map(\.id), ["routine:mac:p:render", "snoozed:mac:app:a", "routine:mac:p:changelog"])
        XCTAssertEqual(items.map(\.at), [1, 2, 3].map { start.addingTimeInterval($0 * 3_600) })
    }

    func testTheCardGridHasOneColumnPerCountWithAGapOnlyBetweenThem() {
        XCTAssertEqual(NowSections.grid(columns: 1).map(\.spacing), [nil])
        XCTAssertEqual(NowSections.grid(columns: 2).map(\.spacing), [MobileSpacing.medium, nil])
        XCTAssertEqual(NowSections.grid(columns: 3).map(\.spacing), [MobileSpacing.medium, MobileSpacing.medium, nil])
        XCTAssertEqual(NowSections.grid(columns: 0).count, 1, "A count under one is the phone's single column")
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
