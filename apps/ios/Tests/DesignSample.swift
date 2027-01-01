import Foundation
import RuimtePulsar

@testable import Ruimte

/// The design's sample data, as MacBook Pro and Mac mini would answer it: Ruimte, ADE CORE and language-server-php on
/// the one, Observatory and Homey Flows on the other, the accounts Personal and Work with their limits, and the cards
/// Release notes and Retention job.
@MainActor enum DesignSample {
    private static let now = (Date.now.timeIntervalSince1970 * 1000).rounded()
    private static let minute = 60_000.0

    static let macBook: DesignAnswers = { request, payload in
        ruimte(request, payload) ?? macBookBase(request, payload)
    }

    private static let macBookBase = machine(
        label: "MacBook Pro",
        projects: [
            project(
                "ruimte", "Ruimte", color: "#7c3aed", icon: "rocket", branch: "main",
                views: [
                    chat("composer-queue", "iOS composer queue", status: "running"),
                    chat("release-notes", "Release notes", status: "needs-you"),
                    chat("queue-edit-fix", "Queue edit fix", status: "idle"),
                    canvas("release", "Release"),
                ]),
            project(
                "adecore", "ADE CORE", color: "#3a7bc4", icon: "boxes", branch: "main",
                views: [chat("bump-agents", "Bump agents package", status: "running")]),
            project("language-server-php", "language-server-php", color: "#d49a2a", icon: "braces", branch: "main"),
        ],
        closed: [("ruimte-plans", "ruimte-plans"), ("aftermotion", "aftermotion")],
        chats: [
            info("composer-queue", provider: "claude", account: "personal", status: "running", since: 46),
            info(
                "release-notes", provider: "claude", account: "personal", status: "needs-you", since: 2,
                requests: [approval("release-notes", command: "bun run check")]),
            info("queue-edit-fix", provider: "claude", account: "personal", status: "idle", since: 60),
            info("bump-agents", provider: "claude", account: "work", status: "running", since: 4),
        ],
        accounts: [
            ("personal", "claude", "Personal", "orange", "max"), ("work", "claude", "Work", "purple", "team"),
        ],
        limits: [
            limit("personal", kind: "claude", label: "Personal", plan: "max", session: 0.38, week: 0.74),
            limit("work", kind: "claude", label: "Work", plan: "team", session: 0.22, week: 0.31),
        ])

    static let macMini = machine(
        label: "Mac mini",
        projects: [
            project(
                "observatory", "Observatory", color: "#c45b9a", icon: "telescope", branch: "main",
                views: [chat("retention-job", "Retention job", status: "needs-you")]),
            project(
                "homey-flows", "Homey Flows", color: "#4f9d58", icon: "house", branch: "develop",
                views: [chat("flow-import", "Flow import", status: "running")]),
        ],
        chats: [
            info(
                "retention-job", provider: "codex", account: "codex-work", status: "needs-you", since: 6,
                requests: [question("retention-job", "Keep error events for 30 or 90 days?", ["30 days", "90 days"])]),
            info("flow-import", provider: "codex", account: "codex-work", status: "running", since: 9),
        ],
        accounts: [("codex-work", "codex", "Work", "cyan", "pro")],
        limits: [limit("codex-work", kind: "codex", label: "Work", plan: "pro", session: 0.12, week: 0.18)])

    /// The projects an offline machine was last seen with, as this phone keeps them.
    static let offlineProjects: [String: [(String, String)]] = [
        "Studio": [("website", "Website"), ("portfolio", "Portfolio")],
        "Old MacBook Air": [("language-server-sql", "language-server-sql")],
    ]

    // MARK: - One machine

    private struct Project {
        let summary: JSONValue
        let branch: String
        let views: [JSONValue]
    }

    /// The changes of Ruimte as the design lists them: six in Sessions, two in Resources, the README and a new file.
    private static let changes: [JSONValue] = {
        let files: [(path: String, state: String, status: String, added: Double, deleted: Double)] = [
            ("apps/ios/App/Sessions/ChatComposerPills.swift", "staged", "M", 12, 4),
            ("apps/ios/App/Sessions/ChatComposerView.swift", "staged", "M", 3, 1),
            ("apps/ios/App/Sessions/ChatQueueSheet.swift", "unstaged", "M", 28, 9),
            ("apps/ios/App/Sessions/ChatModel.swift", "unstaged", "M", 6, 2),
            ("apps/ios/App/Sessions/ChatSlashCommands.swift", "unstaged", "A", 84, 0),
            ("apps/ios/App/Sessions/ChatDraft.swift", "unstaged", "M", 4, 4),
            ("apps/ios/App/Resources/Localizable.strings", "unstaged", "M", 10, 2),
            ("apps/ios/App/Resources/Info.plist", "unstaged", "M", 1, 1),
            ("apps/ios/README.md", "unstaged", "M", 2, 1),
            ("notes.md", "untracked", "?", 0, 0),
        ]
        return files.map { file -> JSONValue in
            .object([
                "path": .string(file.path), "state": .string(file.state),
                "status": .string(file.status), "added": .number(file.added), "deleted": .number(file.deleted),
                "binary": .bool(false),
            ])
        }
    }()

    // MARK: - The project Ruimte, opened

    static let projectsFolder = "/Users/bas/Development/Projects"
    static let ruimteFolder = "\(projectsFolder)/ruimte"

    private static func entry(name: String, path: String, kind: String) -> JSONValue {
        .object([
            "name": .string(name), "path": .string(path), "kind": .string(kind),
            "size": kind == "file" ? .number(1_024) : .null, "mtime": .number(now),
            "hidden": .bool(name.hasPrefix(".")), "ignored": .bool(false),
        ])
    }

    /// Ruimte's list as the design sections it: chats, design, canvases and terminals.
    private static let ruimteViews: [JSONValue] = {
        let rows: [(id: String, kind: String, name: String)] = [
            ("chats", "subheader", "Chats"), ("composer-queue", "chat", "iOS composer queue"),
            ("release-notes", "chat", "Release notes"), ("queue-edit-fix", "chat", "Queue edit fix"),
            ("push-sheet-copy", "chat", "Push sheet copy"), ("design", "subheader", "Design"),
            ("mobile-design", "design", "Mobile design"), ("sketches", "drawing", "Sketches"),
            ("sync-diagram", "diagram", "Sync diagram"), ("canvases", "subheader", "Canvases"),
            ("main", "canvas", "Main"), ("terminals", "subheader", "Terminals"), ("dev", "terminal", "dev"),
            ("ios-build", "terminal", "ios build"),
        ]
        return rows.map { row in
            var fields: [String: JSONValue] = [
                "id": .string(row.id), "kind": .string(row.kind), "name": .string(row.name),
            ]
            if row.kind == "canvas" {
                fields["nodes"] = .array(mainNodes)
                fields["edges"] = .array(mainEdges)
            }
            if row.kind == "chat" { fields["node"] = .object(["provider": .string("claude")]) }
            if row.id == "dev" { fields["node"] = .object(["command": .string("bun dev")]) }
            return ProjectWire.view(.object(fields))
        }
    }()

    /// The canvas Main as the design draws it: Release notes and release-check in the group Release, the queue chat
    /// beside them reading Ideas and working on Preview. The two chats are the project's own, so they answer with
    /// their threads and states.
    private static let mainNodes: [JSONValue] = {
        let rows: [(id: String, kind: String, title: String, frame: [Double], extra: [String: JSONValue])] = [
            (
                "release", "group", "Release", [0, 0, 300, 470],
                [
                    "memberIds": .array([.string("release-notes"), .string("release-check")]),
                    "membersListed": .bool(true),
                ]
            ),
            ("release-notes", "chat", "Release notes", [20, 56, 260, 180], ["provider": .string("claude")]),
            ("release-check", "terminal", "release-check", [20, 260, 260, 190], ["command": .string("bun run check")]),
            ("composer-queue", "chat", "iOS composer queue", [340, 90, 240, 280], ["provider": .string("claude")]),
            (
                "ideas", "note", "Ideas", [352, 450, 216, 150],
                ["body": .string("Queue pill stays with an empty draft. Count inside.")]
            ),
            ("preview", "browser", "Preview", [24, 540, 280, 230], ["url": .string("http://localhost:5173")]),
        ]
        return rows.map { row in
            var fields = row.extra
            fields["id"] = .string(row.id)
            fields["kind"] = .string(row.kind)
            fields["title"] = .string(row.title)
            for (key, value) in zip(["x", "y", "w", "h"], row.frame) { fields[key] = .number(value) }
            return .object(fields)
        }
    }()

    private static let mainEdges: [JSONValue] = [
        .object([
            "id": .string("ideas-composer"), "from": .string("ideas"), "to": .string("composer-queue"),
            "label": .string("context"),
        ]),
        .object([
            "id": .string("composer-preview"), "from": .string("composer-queue"), "to": .string("preview"),
            "role": .string("target"),
        ]),
    ]

    /// The shells of dev and of release-check on Main still run; the one of ios build ended.
    private static let ruimteSessions: [JSONValue] = [("dev", false), ("ios-build", true), ("release-check", false)].map
    {
        id, exited in
        .object([
            "sessionId": .string(id), "cwd": .string(ruimteFolder), "pid": .number(100), "cols": .number(80),
            "rows": .number(24), "createdAt": .number(now - 90 * minute), "attached": .number(1),
            "exited": .bool(exited),
        ])
    }

    /// What the screens of dev and of release-check on Main hold, as `session.attach` serializes them.
    private static let terminalScreens: [String: [String]] = {
        let green = "\u{1b}[32m"
        let blue = "\u{1b}[34m"
        let amber = "\u{1b}[33m"
        let faint = "\u{1b}[90m"
        let reset = "\u{1b}[0m"
        return [
            "dev": [
                "\(green)~/ruimte\(reset) $ bun dev", "\(blue)[server]\(reset) listening on localhost:4211",
                "\(blue)[client]\(reset) VITE ready in 412 ms", "\(faint)  ➜  Local:   http://localhost:5173/\(reset)",
                "\(blue)[server]\(reset) project.watch Ruimte",
                "\(blue)[client]\(reset) hmr update /src/chat/composer.tsx",
                "\(amber)[server]\(reset) slow request chat.list 820 ms", "",
            ],
            "release-check": ["$ bun run check", "✓ types", "… lint"],
        ]
    }()

    // MARK: - Ruimte's launches

    /// The launches of the design: two services, three tasks of which one waits on approval, and a group.
    private static let launches: [JSONValue] = {
        let rows: [(id: String, name: String, kind: String, command: String?, url: String?)] = [
            ("dev", "dev", "service", "bun dev", "http://localhost:5173"),
            ("release-check", "release-check", "task", "bun run check", nil),
            ("docs", "docs", "service", "bun run docs", nil), ("migrate", "migrate", "task", "bun run migrate", nil),
            (
                "ios-build", "ios build", "task",
                "xcodebuild build -scheme Ruimte -destination 'platform=iOS Simulator,name=iPhone 17'", nil
            ),
            ("everything", "everything", "group", nil, nil),
        ]
        return rows.map { row in
            var fields: [String: JSONValue] = [
                "id": .string(row.id), "name": .string(row.name), "kind": .string(row.kind), "shared": .bool(true),
            ]
            if let command = row.command { fields["command"] = .string(command) }
            if let url = row.url { fields["url"] = .string(url) }
            if row.kind == "group" { fields["launches"] = .array(["dev", "docs", "migrate"].map { .string($0) }) }
            return .object(fields)
        }
    }()

    /// What runs: dev and docs up, migrate passed, ios build failed.
    private static let launchStatuses: [JSONValue] = {
        let rows: [(id: String, kind: String, state: String, exit: Double?, minutes: Double)] = [
            ("dev", "service", "running", nil, 120), ("docs", "service", "running", nil, 3),
            ("migrate", "task", "exited", 0, 14), ("ios-build", "task", "exited", 65, 2),
        ]
        return rows.map { row in
            .object([
                "projectId": .string("ruimte"), "launchId": .string(row.id), "sessionId": .string("launch-\(row.id)"),
                "kind": .string(row.kind), "state": .string(row.state),
                "exitCode": row.exit.map { .number($0) } ?? .null,
                "startedAt": .number(now - row.minutes * minute),
                "endedAt": row.state == "exited" ? .number(now - row.minutes * minute + 10_000) : .null,
                "port": row.id == "dev" ? .number(5173) : .null,
                "url": row.id == "dev" ? .string("http://localhost:5173") : .null, "stopped": .bool(false),
            ])
        }
    }()

    // MARK: - Two chats of Ruimte

    /// The thread of a chat as `chat.attach` answers it: the queue one works with two messages waiting and three
    /// sub-agents, the release one waits on a command.
    private static func thread(_ id: String) -> JSONValue? {
        let items: [JSONValue]
        var info: JSONValue
        var subagents: [JSONValue] = []
        switch id {
        case "composer-queue":
            info = Self.info("composer-queue", provider: "claude", account: "personal", status: "running", since: 0)
                .setting("activeTurnId", .string("turn-1"))
            info = info.setting(
                "queue",
                .array(
                    ["Also keep it when a draft has an image", "Then run the composer tests"].enumerated().map {
                        .object([
                            "id": .string("queued-\($0.offset)"), "text": .string($0.element),
                            "createdAt": .number(now),
                        ])
                    }))
            items = [
                // The turn a fork goes on from.
                ChatWire.item(["id": .string("turn-0"), "kind": .string("turn"), "turnId": .string("turn-0")]),
                ChatWire.item([
                    "id": .string("u1"), "kind": .string("user"), "turnId": .string("turn-0"),
                    "text": .string("Keep the queue pill when the draft is empty, and show the count inside it."),
                ]),
                ChatWire.item([
                    "id": .string("t1"), "kind": .string("tool"), "name": .string("Read"),
                    "input": .object(["file_path": .string("apps/ios/App/Sessions/ChatComposerPills.swift")]),
                ]),
                ChatWire.item([
                    "id": .string("t2"), "kind": .string("tool"), "name": .string("Edit"),
                    "input": .object([
                        "file_path": .string("apps/ios/App/Sessions/ChatComposerPills.swift"),
                        "old_string": .string((1...4).map { "old \($0)" }.joined(separator: "\n")),
                        "new_string": .string((1...12).map { "new \($0)" }.joined(separator: "\n")),
                    ]),
                ]),
                ChatWire.item([
                    "id": .string("a1"), "kind": .string("assistant"),
                    "text": .string(
                        "The pill now stays while the queue holds a message, also with an empty draft. The count sits inside the pill, so it reads `2 In queue`."
                    ),
                ]),
                ChatWire.item([
                    "id": .string("t3"), "kind": .string("tool"), "name": .string("Bash"),
                    "input": .object(["command": .string("swift test --filter ChatSendTests")]),
                    "output": .string("Executed 18 tests, with 0 failures"),
                ]),
                ChatWire.item([
                    "id": .string("a2"), "kind": .string("assistant"),
                    "text": .string("Want me to move the queue sheet's Edit button to the row as well?"),
                ]),
            ]
            subagents = ["Read the composer tests", "Check the queue sheet", "Look for other pills"].enumerated().map {
                ChatWire.item([
                    "id": .string("s\($0.offset)"), "kind": .string("subagent"), "description": .string($0.element),
                    "startedAt": .number(now - 60_000),
                    "subagentType": .string($0.offset == 0 ? "Explore" : "general-purpose"),
                ])
            }
        case "release-notes":
            info = Self.info(
                "release-notes", provider: "claude", account: "personal", status: "needs-you", since: 2,
                requests: [approval("release-notes", command: "bun run check")])
            items = [
                ChatWire.item([
                    "id": .string("u1"), "kind": .string("user"),
                    "text": .string("Write the release notes for 0.95 and run the checks."),
                ]),
                ChatWire.item([
                    "id": .string("t1"), "kind": .string("tool"), "name": .string("Edit"),
                    "input": .object([
                        "file_path": .string("docs/RELEASE.md"), "old_string": .string(""),
                        "new_string": .string((1...48).map { "line \($0)" }.joined(separator: "\n")),
                    ]),
                ]),
                ChatWire.item([
                    "id": .string("a1"), "kind": .string("assistant"),
                    "text": .string("The notes are in. I want to run the checks before you tag."),
                ]),
                ChatWire.item([
                    "id": .string("release-notes-item"), "kind": .string("approval"),
                    "requestId": .string("release-notes-request"),
                    "input": .object(["command": .string("bun run check")]), "canAllowAlways": .bool(true),
                ]),
            ]
        default:
            return nil
        }
        // A sub-agent stands in the thread too; the composer's chip reads them from there.
        return .object([
            "info": info, "items": .array(items + subagents), "subagents": .array(subagents), "seq": .number(1),
        ])
    }

    /// What Ruimte answers once it is open: its views, its terminals, its changes, its history and its folders.
    private static func ruimte(_ request: WireRequest, _ payload: JSONValue) -> JSONValue? {
        switch request {
        case .chatAttach:
            return thread(payload.text("chatId"))
        case .launchesRead where payload.text("projectId") == "ruimte":
            return .object([
                "rev": .number(1), "launches": .array(launches),
                "approved": .array(
                    ["dev", "docs", "migrate", "ios-build", "everything"].map { .string($0) }),
            ])
        case .launchList:
            return .object(["launches": .array(launchStatuses)])
        case .gitCapabilities:
            return .object(["gh": .bool(false), "messageProvider": .string("claude"), "amend": .bool(true)])
        case .planList:
            // The queue chat's second plan as the design has it: three sections, the agent on an iPad step, a step
            // only it checks and one that failed; the first plan, all done, under it.
            func step(_ id: String, _ title: String, _ state: String, checks: String? = nil) -> JSONValue {
                var fields: [String: JSONValue] = [
                    "type": .string("step"), "id": .string(id), "title": .string(title), "state": .string(state),
                ]
                if let checks { fields["checks"] = .string(checks) }
                return .object(fields)
            }
            func section(_ id: String, _ title: String, _ items: [JSONValue]) -> JSONValue {
                .object([
                    "type": .string("section"), "id": .string(id), "title": .string(title), "items": .array(items),
                ])
            }
            func plan(_ id: String, _ title: String, created: String, _ items: [JSONValue]) -> JSONValue {
                .object([
                    "chatId": .string("composer-queue"),
                    "plan": .object([
                        "id": .string(id), "rev": .number(1), "createdAt": .string(created),
                        "meta": .object([
                            "title": .string(title), "kind": .string("steps"), "checks": .string("anyone"),
                        ]),
                        "items": .array(items),
                    ]),
                ])
            }
            let pill = plan(
                "plan-pill", "Queue pill", created: "2026-12-08T10:00:00Z",
                [
                    section(
                        "composer", "Composer",
                        [
                            step("pill-draft", "Keep the queue pill with an empty draft", "done"),
                            step("pill-count", "Move the count into the pill", "done"),
                            step("pill-tests", "Update ChatSendTests", "done"),
                        ]),
                    section(
                        "ipad", "iPad",
                        [
                            step("ipad-read", "Read the iPad composer", "done"),
                            step("ipad-layout", "Check the iPad layout", "active"),
                            step("ipad-shots", "Screenshot both sizes", "open", checks: "agent"),
                        ]),
                    section(
                        "wrap-up", "Wrap up",
                        [
                            step("wrap-suite", "Run the full suite", "failed"),
                            step("wrap-note", "Write the release note", "open"),
                            step("wrap-tag", "Tag the release", "open"),
                        ]),
                ])
            let edit = plan(
                "plan-edit", "Queue edit", created: "2026-12-07T10:00:00Z",
                [step("edit-row", "Edit a queued message where it stands", "done")])
            return .object(["plans": .array([pill, edit])])
        case .chatForkInfo:
            return .object([
                "repository": .bool(true), "branch": .string("fork/ios-composer-queue"),
                "branches": .array([.string("main")]), "filesAfterTurn": .bool(true),
            ])
        case .chatCreate:
            return thread(payload.text("chatId"))?["info"]
        case .sessionList:
            return .object(["sessions": .array(ruimteSessions)])
        case .sessionCreate:
            return ruimteSessions.first { $0.text("sessionId") == payload.text("sessionId") }
        case .sessionAttach:
            return terminalScreens[payload.text("sessionId")].map { lines in
                .object([
                    "screen": .string(lines.joined(separator: "\r\n")), "cols": .number(60), "rows": .number(30),
                    "exited": .bool(false),
                ])
            }
        case .pushAttention:
            // Queue edit fix ended its turn an hour ago and nobody read it yet.
            return .object([
                "entries": .array([
                    .object([
                        "nodeId": .string("queue-edit-fix"), "issuedAt": .number((now - 60 * minute).rounded()),
                        "readThrough": .number(0),
                    ])
                ]),
                "marksFrom": .number(0),
            ])
        case .projectOpen where payload.text("projectId") == "ruimte":
            return .object([
                "summary": project("ruimte", "Ruimte", color: "#7c3aed", icon: "rocket", branch: "main").summary,
                "document": .object([
                    "version": .number(3), "rev": .number(1), "shared": .array([]), "name": .string("Ruimte"),
                    "color": .string("#7c3aed"),
                    "views": .array(ruimteViews),
                ]),
                "local": .object(["activeViewId": .null, "views": .object([:])]),
            ])
        case .gitRepos where payload.text("folder") == ruimteFolder:
            return .object([
                "repos": .array([
                    .object(["path": .string(ruimteFolder), "label": .string("ruimte"), "kind": .string("root")])
                ]),
                "truncated": .bool(false),
            ])
        case .gitStatus where payload.text("cwd") == ruimteFolder:
            return .object([
                "repo": .bool(true), "root": .string(ruimteFolder), "branch": .string("main"), "detached": .bool(false),
                "upstream": .string("origin/main"), "ahead": .number(2), "behind": .number(3), "base": .null,
                "mergeBase": .null, "truncated": .bool(false), "live": .bool(true),
                "files": .array(changes),
            ])
        case .gitLog where payload.text("cwd") == ruimteFolder:
            let commits: [(String, Double, [String])] = [
                ("chore: bump ADE CORE to 0.71.0", 2, ["main"]), ("feat: edit a queued message where it stands", 5, []),
                ("fix(desktop): keep the inspector out of the way", 26, []),
            ]
            return .object([
                "commits": .array(
                    commits.enumerated().map { index, commit in
                        .object([
                            "hash": .string(String(repeating: "\(index + 1)", count: 40)),
                            "shortHash": .string(String(repeating: "\(index + 1)", count: 7)),
                            "subject": .string(commit.0),
                            "author": .string("Bas"), "at": .number(((now - commit.1 * 60 * minute) / 1000).rounded()),
                            "refs": .array(commit.2.map { .string($0) }),
                        ])
                    }),
                "cursor": .null,
            ])
        case .fsSearch:
            return .object([
                "files": .array(
                    [
                        "apps/ios/App/Sessions/ChatComposerView.swift", "apps/ios/App/Sessions/ChatComposerPills.swift",
                        "apps/client/src/chat/composer.tsx",
                    ].map { .string($0) }),
                "truncated": .bool(false),
            ])
        case .fsList where payload.text("path") == projectsFolder:
            // The folder Open a project walks into: five repositories and a plain folder.
            let repositories = ["adecore", "aftermotion", "language-server-php", "ruimte", "ruimte-plans"]
            let folders = (repositories + ["scratch"]).map { name in
                entry(name: name, path: "\(projectsFolder)/\(name)", kind: "directory")
            }
            let gits = repositories.map { name in
                entry(name: ".git", path: "\(projectsFolder)/\(name)/.git", kind: "directory")
            }
            return .object([
                "path": .string(projectsFolder), "entries": .array(folders + gits), "truncated": .bool(false),
            ])
        case .fsList:
            let path = payload.text("path")
            let listing: [(String, String)]
            if path == ruimteFolder || path == "." || path.isEmpty {
                listing = [
                    ("apps", "directory"), ("docs", "directory"), ("extensions", "directory"),
                    ("packages", "directory"),
                    ("scripts", "directory"), ("sql-fixtures", "directory"), ("notes.md", "file"),
                    ("package.json", "file"), ("README.md", "file"), ("tsconfig.base.json", "file"),
                ]
            } else if path.hasSuffix("apps/ios") {
                listing = [
                    ("App", "directory"), ("Packages", "directory"), ("Scripts", "directory"), ("Tests", "directory"),
                    ("project.yml", "file"), ("README.md", "file"), ("Ruimte.xcodeproj", "directory"),
                ]
            } else {
                listing = []
            }
            return .object([
                "path": .string(path),
                "entries": .array(listing.map { entry(name: $0, path: "\(path)/\($0)", kind: $1) }),
                "truncated": .bool(false),
            ])
        default:
            return nil
        }
    }

    private static func machine(
        label: String, projects: [Project], closed: [(id: String, name: String)] = [], chats: [JSONValue],
        accounts: [(id: String, kind: String, label: String, color: String, plan: String)], limits: [JSONValue]
    ) -> DesignAnswers {
        // What closed lately stands under Recent, the latest first.
        let recent = closed.enumerated().map { index, project in
            JSONValue.object([
                "projectId": .string(project.id), "name": .string(project.name), "color": .string("#6f6f78"),
                "folder": .string("\(projectsFolder)/\(project.id)"), "lastOpenedAt": .number(now - 900 * minute),
                "closedAt": .number(now - Double(60 + index * 60) * minute), "available": .bool(true),
                "icon": .object(["kind": .string("initial"), "value": .string(String(project.name.prefix(1)))]),
                "nameSource": .string("folder"),
            ])
        }
        let summaries = projects.map(\.summary) + recent
        let branches = Dictionary(
            uniqueKeysWithValues: projects.map { ($0.summary.text("folder"), $0.branch) })
        let sidebar = JSONValue.object([
            "projects": .array(projects.map { .object(["summary": $0.summary, "views": .array($0.views)]) })
        ])
        let accountMap = JSONValue.object(
            Dictionary(
                uniqueKeysWithValues: accounts.map { account in
                    (
                        account.id,
                        JSONValue.object([
                            "kind": .string(account.kind), "label": .string(account.label),
                            "color": .string(account.color), "enabled": .bool(true),
                        ])
                    )
                }))
        let statuses = JSONValue.array(
            accounts.map { account in
                .object([
                    "id": .string(account.id), "kind": .string(account.kind), "state": .string("ready"),
                    "email": .null, "plan": .string(account.plan), "organization": .null, "home": .string("/home"),
                    "message": .null, "checkedAt": .number(now - 2 * minute),
                ])
            })
        return { request, payload in
            switch request {
            case .endpointInfo:
                .object([
                    "id": .string(label), "label": .string(label), "platform": .string("darwin"),
                    "version": .string("0.94.0"), "reachability": .string("lan"), "authenticated": .bool(true),
                ])
            case .projectList: .object(["projects": .array(summaries)])
            case .projectSidebar: sidebar
            case .projectWatch, .routineWatch, .chatSetPreferences: .object([:])
            case .chatList: .object(["chats": .array(chats)])
            case .sessionList: .object(["sessions": .array([])])
            case .pushAttention: .object(["entries": .array([])])
            case .accountsList: .object(["accounts": accountMap, "statuses": statuses])
            case .usageLimits: .object(["providers": .array(limits)])
            case .providerList:
                ProviderWire.list([
                    ProviderWire.provider("claude", name: "Claude Code", version: "2.4.1"),
                    ProviderWire.provider("codex", name: "Codex", version: "0.61.0"),
                ])
            case .routineList:
                .object([
                    "routines": .array([]), "revs": .object([:]), "timeZone": .string(TimeZone.current.identifier),
                ])
            case .snoozeList: .object(["snoozes": .array([])])
            case .planList: .object(["plans": .array([])])
            case .serverPing: .object(["time": .number(now)])
            case .taskList: .object(["tasks": .array([])])
            case .gitWatch, .gitUnwatch, .fsWatch, .projectRelease, .sessionDetach: .object([:])
            case .gitWorktreeList: .object(["worktrees": .array([])])
            case .gitStatus:
                .object([
                    "repo": .bool(true), "root": payload["cwd"] ?? .string("/work"),
                    "branch": .string(branches[payload.text("cwd")] ?? "main"), "detached": .bool(false),
                    "upstream": .null, "ahead": .number(0), "behind": .number(0), "base": .null, "mergeBase": .null,
                    "files": .array([]), "truncated": .bool(false), "live": .bool(true),
                ])
            case .skillList: .object(["skills": .array([])])
            case .chatProposals, .gitMergeProposals, .tunnelProposals, .secretRequests, .launchApprovals:
                .object(["proposals": .array([]), "requests": .array([]), "approvals": .array([])])
            default: nil
            }
        }
    }

    private static func project(
        _ id: String, _ name: String, color: String, icon: String, branch: String, views: [JSONValue] = []
    ) -> Project {
        opened += 1
        return Project(
            summary: .object([
                "projectId": .string(id), "name": .string(name), "color": .string(color),
                "folder": .string("\(projectsFolder)/\(id)"),
                "lastOpenedAt": .number(now - opened * minute),
                "available": .bool(true), "icon": .object(["kind": .string("lucide"), "value": .string(icon)]),
                "nameSource": .string("chosen"),
            ]),
            branch: branch, views: views)
    }

    /// The design's order of the projects is the order they were opened in, the first the latest.
    private static var opened = 0.0

    private static func chat(_ id: String, _ name: String, status: String) -> JSONValue {
        .object([
            "id": .string(id), "name": .string(name), "kind": .string("chat"), "icon": .null,
            "provider": .string("claude"), "path": .null, "shared": .bool(false), "nodes": .array([]),
            "self": .object([
                "id": .string(id), "title": .string(name), "kind": .string("chat"), "provider": .string("claude"),
                "status": .string(status),
            ]),
        ])
    }

    private static func canvas(_ id: String, _ name: String) -> JSONValue {
        .object([
            "id": .string(id), "name": .string(name), "kind": .string("canvas"), "icon": .null, "provider": .null,
            "path": .null, "shared": .bool(false), "nodes": .array([]), "self": .null,
        ])
    }

    private static func info(
        _ id: String, provider: String, account: String, status: String, since minutes: Double,
        requests: [JSONValue] = []
    ) -> JSONValue {
        .object([
            "chatId": .string(id), "provider": .string(provider), "account": .string(account),
            "cwd": .string("/work"), "agentSessionId": .null, "model": .null,
            "selection": .object(["model": .string("opus"), "options": .object([:])]),
            "runtimeMode": .string("supervised"), "status": .string(status), "running": .bool(status == "running"),
            "activeTurnId": .null, "slashCommands": .array([]),
            "usage": .object([
                "contextTokens": .number(0), "contextWindow": .null, "costUsd": .number(0), "turns": .number(1),
            ]),
            "requests": .array(requests), "createdAt": .number(now - minutes * minute),
            // A turn has no start on the wire, only what runs beside it.
            "background": status == "running"
                ? .array([
                    .object([
                        "id": .string("\(id)-tests"), "kind": .string("shell"), "description": .string("bun run test"),
                        "command": .string("bun run test"), "startedAt": .number(now - minutes * minute),
                    ])
                ]) : .array([]),
        ])
    }

    private static func approval(_ chat: String, command: String) -> JSONValue {
        .object([
            "requestId": .string("\(chat)-request"), "itemId": .string("\(chat)-item"), "kind": .string("approval"),
            "createdAt": .number(now - 2 * minute),
            "approval": .object([
                "toolName": .string("Bash"), "subject": .string(command), "description": .null,
                "command": .string(command),
                "canAllowAlways": .bool(true),
            ]),
        ])
    }

    private static func question(_ chat: String, _ text: String, _ choices: [String]) -> JSONValue {
        .object([
            "requestId": .string("\(chat)-request"), "itemId": .string("\(chat)-item"), "kind": .string("question"),
            "createdAt": .number(now - 6 * minute),
            "question": .object([
                "questions": .array([
                    .object([
                        "id": .string("q1"), "header": .string("Retention"), "question": .string(text),
                        "choices": .array(
                            choices.map { .object(["label": .string($0), "description": .string("")]) }),
                        "multiSelect": .bool(false),
                    ])
                ])
            ]),
        ])
    }

    private static func limit(
        _ id: String, kind: String, label: String, plan: String, session: Double, week: Double
    ) -> JSONValue {
        let today = Calendar.current.date(bySettingHour: 14, minute: 0, second: 0, of: .now) ?? .now
        let thursday =
            Calendar.current.nextDate(
                after: .now, matching: DateComponents(hour: 14, weekday: 5), matchingPolicy: .nextTime) ?? .now
        func window(_ windowKind: String, _ windowLabel: String, _ used: Double, _ resets: Date) -> JSONValue {
            .object([
                "id": .string("\(id)-\(windowKind)"), "kind": .string(windowKind), "label": .string(windowLabel),
                "used": .number(used), "resetsAt": .number((resets.timeIntervalSince1970 * 1000).rounded()),
                "durationMs": .null,
            ])
        }
        return .object([
            "kind": .string(kind),
            "account": .object(["id": .string(id), "label": .string(label)]),
            "plan": .string(plan), "checkedAt": .number(now.rounded()), "source": .string("probe"),
            "windows": .array([
                window("session", "Session", session, today), window("weekly", "Weekly", week, thursday),
            ]),
            "cost": .null, "unavailable": .null,
        ])
    }
}
