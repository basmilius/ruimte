import Foundation
import RuimtePulsar

@testable import Ruimte

/// What the pages behind a project's pills and menus read, as the design draws them: the folder of three repositories
/// with a merge waiting in ADE CORE, Ruimte's branches and worktrees, a file's diff and a commit.
@MainActor enum DesignPagesSample {
    static let ruimte = DesignSample.ruimteFolder
    static let workspace = "\(DesignSample.projectsFolder)/workspace"
    static let adecore = "\(workspace)/adecore"
    private static let now = Date.now.timeIntervalSince1970

    static func answer(_ request: WireRequest, _ payload: JSONValue) -> JSONValue? {
        switch request {
        case .gitRepos where payload.text("folder") == workspace:
            return .object([
                "repos": .array(
                    ["ruimte", "adecore", "language-server-php"].map { name in
                        .object([
                            "path": .string("\(workspace)/\(name)"), "label": .string(name),
                            "kind": .string("nested"),
                        ])
                    }),
                "truncated": .bool(false),
            ])
        case .gitStatus where payload.text("cwd").hasPrefix(workspace):
            return workspaceStatus(payload.text("cwd"))
        case .gitLog where payload.text("cwd").hasPrefix(workspace):
            return .object([
                "commits": .array([
                    commit("1111111", "chore: bump ADE CORE to 0.71.0", hoursAgo: 2, refs: ["main"])
                ]),
                "cursor": .null,
            ])
        case .gitConflicts where payload.text("cwd") == adecore:
            return .object([
                "operation": .string("merge"), "ours": .string("main"), "theirs": .string("feat/menu"),
                "files": .array(
                    conflictFiles.map { .object(["path": .string($0), "kind": .string("text")]) }),
            ])
        case .gitConflict where payload.text("cwd") == adecore:
            return conflict(payload.text("path"))
        case .gitRefs where payload.text("cwd") == ruimte:
            return .object([
                "refs": .array([
                    ref("main", current: true, isDefault: true, hoursAgo: 2),
                    ref("feat/composer-queue", worktree: "\(ruimte)-worktrees/composer-queue", hoursAgo: 5),
                    ref("chore/bump-adecore", hoursAgo: 30),
                ]),
                "current": .string("main"), "stashes": .array([]),
            ])
        case .gitWorktreeList where payload.text("repo") == ruimte:
            return .object([
                "worktrees": .array([
                    .object([
                        "path": .string("\(ruimte)-worktrees/composer-queue"), "branch": .string("feat/composer-queue"),
                        "nodeId": .string("composer-queue"),
                    ]),
                    .object([
                        "path": .string("\(ruimte)-worktrees/ipad-inspector"), "branch": .string("fix/ipad-inspector"),
                        "missing": .bool(true),
                    ]),
                ])
            ])
        case .gitDiff where payload.text("scope") == "commit" && payload["path"] == nil:
            return commitDiff
        case .gitDiff where payload["path"] != nil:
            return .object([
                "path": .string(payload.text("path")), "diff": .string(pillsDiff), "added": .number(12),
                "deleted": .number(4), "binary": .bool(false),
            ])
        case .sessionAttach where payload.text("sessionId") == "launch-dev":
            let blue = "\u{1b}[34m"
            let amber = "\u{1b}[33m"
            let reset = "\u{1b}[0m"
            let lines = [
                "\(blue)[server]\(reset) listening on localhost:4211", "\(blue)[client]\(reset) VITE ready in 412 ms",
                "\(blue)[server]\(reset) project.watch Ruimte",
                "\(amber)[server]\(reset) slow request chat.list 820 ms",
                "\(blue)[client]\(reset) hmr update /src/chat/composer.tsx",
            ]
            return .object([
                "screen": .string(lines.joined(separator: "\r\n")), "cols": .number(60), "rows": .number(24),
                "exited": .bool(false),
            ])
        case .sessionAttach where payload.text("sessionId") == "launch-ios-build":
            let lines = [
                "▸ Compiling ChatComposerPills.swift", "▸ Compiling ChatQueueSheet.swift",
                "\u{1b}[31merror:\u{1b}[0m ChatSendTests.swift:88: cannot find 'queuePill' in scope",
                "** BUILD FAILED **",
            ]
            return .object([
                "screen": .string(lines.joined(separator: "\r\n")), "cols": .number(60), "rows": .number(24),
                "exited": .bool(true),
            ])
        case .gitStatus where payload.text("cwd").hasPrefix(ruimte + "/"):
            // A folder inside Ruimte answers as the repository it sits in.
            return DesignSample.macBook(.gitStatus, .object(["cwd": .string(ruimte)]))
        case .fsSearch:
            return .object([
                "files": .array(
                    [
                        "apps/client/src/chat/Composer.tsx", "apps/client/src/chat/ComposerPills.tsx",
                        "apps/ios/App/Sessions/ChatComposerAccessory.swift",
                        "apps/ios/App/Sessions/ChatComposerMorph.swift",
                        "apps/ios/App/Sessions/ChatComposerPills.swift",
                        "apps/ios/App/Sessions/ChatComposerView.swift",
                    ].map { .string($0) }),
                "truncated": .bool(false),
            ])
        case .fsGrep:
            let hits: [(String, Int, String)] = [
                (
                    "apps/ios/App/Sessions/ChatComposerPills.swift", 29,
                    "            if !model.queue.isEmpty { queuePill }"
                ),
                ("apps/ios/App/Sessions/ChatComposerPills.swift", 74, "    private var queuePill: some View {"),
                ("apps/ios/App/Sessions/ChatComposerPills.swift", 88, "        .accessibilityLabel(queuePillLabel)"),
                ("apps/ios/App/Sessions/ChatQueueSheet.swift", 12, "/// Opened from the queuePill under the composer."),
                ("apps/ios/Tests/ChatSendTests.swift", 140, "        XCTAssertTrue(view.queuePill.exists)"),
            ]
            return .object([
                "matches": .array(
                    hits.map { path, line, text in
                        let column = (text as NSString).range(of: "queuePill").location
                        return .object([
                            "path": .string(path), "line": .number(Double(line)), "column": .number(Double(column)),
                            "length": .number(9), "text": .string(text), "before": .array([]), "after": .array([]),
                        ])
                    }),
                "files": .number(3), "truncated": .bool(false),
            ])
        case .fsRead where payload.text("path").hasSuffix("README.md"):
            return .object([
                "kind": .string("text"), "encoding": .string("utf-8"), "size": .number(1_024),
                "mtime": .number(now * 1000), "language": .string("markdown"),
                "text": .string(
                    "# Ruimte for iPhone and iPad\n\nA native remote client for Ruimte machines. It opens projects, "
                        + "chats, terminals, files, drawings, diagrams and devices on a machine.\n\n"
                        + "## Navigation on an iPhone\n\nThree tabs (Inbox, Projects, Machines) and Search are the "
                        + "root of one stack.\n"),
            ])
        case .usageSummary:
            return usageSummary
        case .processesSubscribe:
            return .object([
                "supported": .bool(true), "fineIntervalMs": .number(2_000), "coarseIntervalMs": .number(300_000),
                "fine": .array([processPoint]), "coarse": .array([]), "sample": processSample,
            ])
        case .processesListAlerts:
            return .object([
                "alerts": .array([
                    .object([
                        "id": .string("silent-xcodebuild"), "kind": .string("silent"),
                        "nodeId": .string("composer-queue"), "pid": .number(4_812), "startTime": .number(1),
                        "name": .string("xcodebuild test"), "since": .number((now - 12 * 60) * 1000),
                        "value": .null,
                    ])
                ])
            ])
        case .processesUnsubscribe, .usageSubscribe, .usageUnsubscribe, .artifactWatch, .artifactUnwatch:
            return .object([:])
        case .artifactList:
            return .object(["artifacts": .array(artifacts)])
        case .artifactGet:
            let summary = artifacts.first { $0.text("artifactId") == payload.text("artifactId") } ?? artifacts[0]
            var artifact = summary.objectValue ?? [:]
            let latest = artifact["latest"] ?? .null
            for key in ["latest", "versionCount", "totalBytes"] { artifact.removeValue(forKey: key) }
            return .object([
                "artifact": .object(artifact),
                "versions": .array([
                    latest, version("v2", number: 2, hoursAgo: 26, maker: "routine"),
                    version("v1", number: 1, hoursAgo: 50, maker: "routine"),
                ]),
                "chatPresent": .bool(false),
            ])
        case .deviceList:
            return .object(["devices": .array(devices)])
        case .deviceWatch, .deviceUnwatch, .clientWatch, .clientUnwatch:
            return .object([:])
        case .clientList:
            return .object(["clients": .array(clients)])
        case .authSessions:
            return .object(["sessions": .array(sessions)])
        case .artifactStorage:
            return storage
        case .artifactCleanup:
            return .object(["proposals": .array([cleanup])])
        default:
            return nil
        }
    }

    // MARK: - A machine's devices, access and storage

    /// What Ruimte answers for the views of other kinds: a browser on the dev server, the simulator iPhone 17 and the
    /// release notes as a document, each a view of the project.
    static func views(_ request: WireRequest, _ payload: JSONValue) -> JSONValue? {
        switch request {
        case .projectOpen where payload.text("projectId") == "ruimte":
            guard let opened = DesignSample.macBook(request, payload) else { return nil }
            let extra: [JSONValue] = [
                .object([
                    "id": .string("preview-view"), "kind": .string("browser"), "name": .string("Preview"),
                    "url": .string("http://localhost:5173"),
                ]),
                .object([
                    "id": .string("iphone-17-view"), "kind": .string("device"), "name": .string("iPhone 17"),
                    "device": .object([
                        "platform": .string("ios"), "kind": .string("simulator"), "name": .string("iPhone 17"),
                        "runtime": .string("iOS 27"),
                    ]),
                ]),
                .object([
                    "id": .string("release-doc"), "kind": .string("file"), "name": .string("RELEASE.md"),
                    "path": .string("docs/RELEASE.md"),
                ]),
            ]
            let views = (opened["document"]?.list("views") ?? []) + extra.map(ProjectWire.view)
            return opened.setting("document", opened["document"]?.setting("views", .array(views)))
        case .deviceOpen:
            return devices.first { $0.text("deviceId") == payload.text("deviceId") }?
                .setting("streamId", .string("design-stream"))
        case .deviceDetach:
            return .object([:])
        case .deviceDetail:
            return .object([
                "deviceId": .string(payload.text("deviceId")), "backendId": .string(payload.text("backendId")),
                "platform": .string("ios"), "settings": .object(["appearance": .string("dark")]),
            ])
        case .fsRead where payload.text("path").hasSuffix("RELEASE.md"):
            return .object([
                "kind": .string("text"), "encoding": .string("utf-8"), "size": .number(512),
                "mtime": .number(now * 1000), "language": .string("markdown"),
                "text": .string(
                    "# Releasing Ruimte\n\nA release runs to the end without asking. Name a version, tag with the "
                        + "notes, and CI publishes.\n\n## Steps\n\n1. Check that main is green.\n2. Write the notes.\n"
                        + "3. Tag with the notes on the tag.\n"),
            ])
        default:
            return nil
        }
    }

    private static func device(
        _ id: String, _ name: String, platform: String, kind: String, runtime: String, booted: Bool
    ) -> JSONValue {
        .object([
            "deviceId": .string(id), "backendId": .string(platform == "ios" ? "simctl" : "adb"),
            "platform": .string(platform), "kind": .string(kind), "name": .string(name), "runtime": .string(runtime),
            "state": .string(booted ? "booted" : "shutdown"),
            "capabilities": .object([
                "boot": .bool(kind == "simulator"), "shutdown": .bool(kind == "simulator"), "stream": .bool(true),
                "input": .bool(true), "screenshot": .bool(true), "tools": .array(simulatorTools.map { .string($0) }),
            ]),
        ])
    }

    static let simulatorTools = [
        "openUrl", "launchApp", "terminateApp", "appearance", "textSize", "liquidGlass", "colorFilter", "reduceMotion",
        "increaseContrast", "reduceTransparency", "showBorders", "voiceOver", "location", "clearLocation",
        "permissions", "push", "capture", "clipboard",
    ]

    static let devices: [JSONValue] = [
        device("iphone-17", "iPhone 17", platform: "ios", kind: "simulator", runtime: "iOS 27", booted: true),
        device("ipad-air", "iPad Air 11\"", platform: "ios", kind: "simulator", runtime: "iPadOS 27", booted: false),
        device("iphone-bas", "iPhone van Bas", platform: "ios", kind: "physical", runtime: "iOS 27", booted: true),
        device(
            "pixel-10", "Pixel 10 emulator", platform: "android", kind: "simulator", runtime: "Android 16",
            booted: false),
    ]

    private static let clients: [JSONValue] = [
        .object([
            "id": .string("this"), "access": .string("account"), "label": .string("iPhone van Bas"),
            "client": .string("ios"), "version": .string("0.94.0"), "os": .string("ios"), "osVersion": .string("27"),
            "device": .string("phone"), "reachability": .string("lan"), "connectedAt": .number(now * 1000 - 600_000),
            "current": .bool(true),
        ]),
        .object([
            "id": .string("mac"), "access": .string("local"), "client": .string("desktop"),
            "version": .string("0.94.0"),
            "os": .string("macos"), "osVersion": .string("27"), "device": .string("desktop"),
            "reachability": .string("loopback"), "connectedAt": .number(now * 1000 - 7_200_000),
            "current": .bool(false),
        ]),
        .object([
            "id": .string("station"), "access": .string("account"), "label": .string("Safari"),
            "client": .string("station"), "version": .string("0.94.0"), "os": .string("macos"),
            "reachability": .string("public"), "connectedAt": .number(now * 1000 - 1_800_000),
            "current": .bool(false),
        ]),
    ]

    private static let sessions: [JSONValue] = [
        .object([
            "id": .string("laptop"), "label": .string("Work laptop"), "origin": .string("statement"),
            "createdAt": .number(now * 1000 - 30 * 86_400_000), "lastSeenAt": .number(now * 1000 - 3_600_000),
            "current": .bool(false),
        ])
    ]

    private static let storage: JSONValue = {
        let projects: [(String, String, Double, Double)] = [
            ("ruimte", "Ruimte", 124, 12.1), ("adecore", "ADE CORE", 38, 6.3), ("observatory", "Observatory", 9, 0.12),
        ]
        return .object([
            "projects": .array(
                projects.map { id, name, artifacts, size in
                    .object([
                        "projectId": .string(id), "projectName": .string(name), "artifacts": .number(artifacts),
                        "versions": .number(artifacts * 3), "bytes": .number((size * gigabyte).rounded()),
                    ])
                }),
            "total": .object([
                "artifacts": .number(171), "versions": .number(513), "bytes": .number((18.52 * gigabyte).rounded()),
            ]),
            "disk": .object([
                "free": .number((18.4 * gigabyte).rounded()), "size": .number((512 * gigabyte).rounded()),
            ]),
        ])
    }()

    private static let cleanup: JSONValue = .object([
        "id": .string("builds"), "artifactId": .string("ios-build"), "title": .string("iOS build"),
        "versions": .array(
            (1...12).map { number in
                .object([
                    "versionId": .string("build-\(number)"), "number": .number(Double(number)),
                    "createdAt": .number(((now - Double(40 + number) * 86_400) * 1000).rounded()),
                    "bytes": .number((0.76 * gigabyte).rounded()),
                ])
            }),
        "bytes": .number((9.1 * gigabyte).rounded()),
    ])

    // MARK: - Usage, processes and Output

    private static let usageSummary: JSONValue = {
        let calendar = Calendar.current
        let days = (0..<7).map { calendar.date(byAdding: .day, value: -$0, to: .now) ?? .now }.reversed()
        let spend: [(String, String, [Double])] = [
            ("claude", "claude-opus-5-5", [4.1, 6.2, 3.8, 5.9, 6.4, 3.2, 2.5]),
            ("codex", "gpt-sol", [0.8, 1.6, 0.9, 0.0, 0.0, 1.4, 1.2]),
            ("grok", "grok-5", [0.0, 0.3, 0.0, 0.0, 0.0, 0.4, 0.0]),
        ]
        var buckets: [JSONValue] = []
        for (provider, model, amounts) in spend {
            for (day, amount) in zip(days, amounts) where amount > 0 {
                buckets.append(
                    .object([
                        "slot": .string(UsageReport.day(day)), "provider": .string(provider), "model": .string(model),
                        "totals": totals(calls: amount * 60, tokens: amount * 300_000), "costUsd": .number(amount),
                        "cacheSavingsUsd": .number(amount * 2.2), "sessions": .number((amount * 4).rounded()),
                    ]))
            }
        }
        let models: [(String, String, Double, Double?)] = [
            ("claude", "claude-opus-5-5", 412, 30.9), ("codex", "gpt-sol", 208, 9.1),
            ("claude", "claude-sonnet-5-5", 96, 4.0), ("grok", "grok-5", 31, nil),
        ]
        return .object([
            "from": .string(UsageReport.day(days.first ?? .now)), "to": .string(UsageReport.day(.now)),
            "resolution": .string("day"), "timeZone": .string(TimeZone.current.identifier),
            "buckets": .array(buckets),
            "models": .array(
                models.map { provider, model, calls, cost in
                    .object([
                        "provider": .string(provider), "model": .string(model),
                        "totals": totals(calls: calls, tokens: calls * 3_000),
                        "costUsd": cost.map { .number($0) } ?? .null,
                        "priceBasis": .string(cost == nil ? "unknown" : "exact"), "pricedAs": .null,
                    ])
                }),
            "projects": .array([]), "sessions": .number(182),
            "scan": .object([
                "at": .number((now - 60) * 1000), "files": .number(1_204), "changedFiles": .number(12),
                "durationMs": .number(800), "running": .bool(false), "failed": .bool(false),
            ]),
            "pricing": .object([
                "source": .string("snapshot"), "fetchedAt": .number((now - 8 * 86_400) * 1000), "models": .number(240),
            ]),
            "rate": .null, "roots": .array([]),
        ])
    }()

    private static func totals(calls: Double, tokens: Double) -> JSONValue {
        .object([
            "calls": .number(calls.rounded()), "input": .number((tokens * 0.08).rounded()),
            "cacheRead": .number((tokens * 0.84).rounded()), "cacheWrite": .number((tokens * 0.058).rounded()),
            "cacheWrite1h": .number(0), "output": .number((tokens * 0.027).rounded()), "reasoning": .number(0),
        ])
    }

    private nonisolated static let gigabyte = 1_073_741_824.0

    private static let processPoint: JSONValue = .object([
        "at": .number(now * 1000), "cpu": .number(38), "cpuRuimte": .number(22), "memory": .number(21.4 * gigabyte),
        "memoryRuimte": .number(12.1 * gigabyte), "disk": .number(84_000_000), "diskRuimte": .number(52_000_000),
    ])

    private static let processSample: JSONValue = {
        func process(_ pid: Double, _ name: String, cpu: Double, memory: Double, depth: Double = 0) -> JSONValue {
            .object([
                "pid": .number(pid), "startTime": .number(1), "ppid": .number(1), "name": .string(name),
                "path": .null, "readable": .bool(true), "cpu": .number(cpu), "memory": .number(memory * gigabyte),
                "diskRead": .number(0), "diskWrite": .number(0), "family": .null, "depth": .number(depth),
            ])
        }
        func group(
            _ id: String, _ kind: String, node: String?, project: String?, label: String? = nil, cpu: Double,
            memory: Double, processes: [JSONValue]
        ) -> JSONValue {
            var fields: [String: JSONValue] = [
                "id": .string(id), "kind": .string(kind), "nodeId": node.map { .string($0) } ?? .null,
                "cpu": .number(cpu), "memory": .number(memory * gigabyte), "diskRead": .number(20_000_000),
                "diskWrite": .number(10_000_000), "processes": .array(processes), "hidden": .number(0),
            ]
            if let project { fields["projectId"] = .string(project) }
            if let label { fields["label"] = .string(label) }
            return .object(fields)
        }
        return .object([
            "at": .number(now * 1000), "scope": .string("ruimte"),
            "machine": .object([
                "cores": .number(12), "cpu": .number(38), "memoryUsed": .number(21.4 * gigabyte),
                "memoryTotal": .number(36 * gigabyte), "diskRead": .number(60_000_000),
                "diskWrite": .number(24_000_000), "diskFree": .null, "diskTotal": .null,
            ]),
            "groups": .array([
                group(
                    "dev", "terminal", node: "dev", project: "ruimte", cpu: 14, memory: 2.1,
                    processes: [process(4_101, "bun dev", cpu: 14, memory: 2.1)]),
                group(
                    "composer-queue", "chat", node: "composer-queue", project: "ruimte", cpu: 69, memory: 3.6,
                    processes: [process(4_812, "xcodebuild test", cpu: 61, memory: 3.4)]),
                group(
                    "bump-agents", "chat", node: "bump-agents", project: "adecore", cpu: 6, memory: 1.4,
                    processes: [process(5_020, "claude", cpu: 6, memory: 1.4)]),
                group(
                    "app", "app", node: nil, project: nil, label: "Ruimte app", cpu: 3, memory: 2.2,
                    processes: [process(301, "Ruimte", cpu: 3, memory: 2.2)]),
            ]),
            "fine": processPoint, "coarse": .null, "reset": .bool(false),
        ])
    }()

    private static func version(_ id: String, number: Double, hoursAgo: Double, maker: String) -> JSONValue {
        .object([
            "versionId": .string(id), "number": .number(number),
            "createdAt": .number(((now - hoursAgo * 3_600) * 1000).rounded()),
            "files": .array([
                .object([
                    "name": .string("report.md"), "mime": .string("text/markdown"), "size": .number(4_096),
                    "sha256": .string("design"),
                ])
            ]),
            "bytes": .number(4_096),
            "provenance": .object(["maker": .string(maker), "machineId": .string("MacBook Pro")]),
            "copiedTo": .array([]),
        ])
    }

    private static let artifacts: [JSONValue] = {
        let rows: [(String, String, String, Double, Double, String)] = [
            ("release-report", "Release report", "report", 0.6, 3, "routine"),
            ("composer-shots", "Composer screenshots", "image", 1.1, 1, "agent"),
            ("queue-recording", "Queue edit, recording", "recording", 1.6, 1, "person"),
            ("ruimte-dmg", "Ruimte-0.94.dmg", "build", 50, 1, "agent"),
            ("usage-overview", "Usage overview", "page", 52, 7, "routine"),
        ]
        return rows.map { id, title, kind, hoursAgo, count, maker in
            .object([
                "artifactId": .string(id), "projectId": .string("ruimte"), "projectName": .string("Ruimte"),
                "title": .string(title), "kind": .string(kind),
                "createdAt": .number(((now - hoursAgo * 3_600) * 1000).rounded()),
                "latest": version("\(id)-latest", number: count, hoursAgo: hoursAgo, maker: maker),
                "versionCount": .number(count), "totalBytes": .number(count * 40_000_000),
            ])
        }
    }()

    // MARK: - Git

    private static func workspaceStatus(_ cwd: String) -> JSONValue {
        let name = (cwd as NSString).lastPathComponent
        var files: [JSONValue] = []
        var ahead = 0
        var behind = 0
        var operation: JSONValue?
        switch name {
        case "ruimte":
            ahead = 2
            files = [
                ("apps/ios/App/Sessions/ChatComposerPills.swift", "staged", 12, 4),
                ("apps/ios/App/Sessions/ChatQueueSheet.swift", "unstaged", 28, 9),
                ("apps/ios/App/Sessions/ChatModel.swift", "unstaged", 6, 2),
                ("apps/ios/App/Sessions/ChatDraft.swift", "unstaged", 4, 4),
                ("apps/ios/README.md", "unstaged", 2, 1),
                ("docs/EXTENSIONS.md", "unstaged", 3, 0),
            ].map { change($0.0, $0.1, $0.2, $0.3) }
        case "adecore":
            ahead = 1
            behind = 1
            operation = .string("merge")
            files =
                conflictFiles.map { path in
                    .object([
                        "path": .string(path), "state": .string("conflicted"), "status": .string("UU"),
                        "added": .number(0), "deleted": .number(0), "binary": .bool(false),
                    ])
                } + [change("packages/ui/package.json", "staged", 1, 1)]
        default:
            break
        }
        var fields: [String: JSONValue] = [
            "repo": .bool(true), "root": .string(cwd), "branch": .string("main"), "detached": .bool(false),
            "upstream": .string("origin/main"), "ahead": .number(Double(ahead)), "behind": .number(Double(behind)),
            "base": .null, "mergeBase": .null, "truncated": .bool(false), "live": .bool(true),
            "files": .array(files),
        ]
        if let operation { fields["operation"] = operation }
        return .object(fields)
    }

    private static func change(_ path: String, _ state: String, _ added: Double, _ deleted: Double) -> JSONValue {
        .object([
            "path": .string(path), "state": .string(state), "status": .string("M"), "added": .number(added),
            "deleted": .number(deleted), "binary": .bool(false),
        ])
    }

    private static let conflictFiles = ["packages/ui/src/menu/Menu.tsx", "packages/ui/src/menu/MenuItem.tsx"]

    private static func conflict(_ path: String) -> JSONValue {
        let base =
            "export function Menu({ item }) {\n    return (\n        <List>\n"
            + "            <Item onClick={edit}>Edit</Item>\n            <Item>Copy</Item>\n        </List>\n    );\n}\n"
        let ours = base.replacingOccurrences(of: "onClick={edit}", with: "onClick={() => edit(item)}")
            .replacingOccurrences(of: "<Item>Copy</Item>", with: "<Item onClick={copy}>Copy</Item>")
        let theirs = base.replacingOccurrences(of: "onClick={edit}", with: "action={model.edit}")
            .replacingOccurrences(of: "<Item>Copy</Item>", with: "<Item action={model.copy}>Copy</Item>")
        return .object([
            "path": .string(path), "kind": .string("text"), "base": .string(base), "ours": .string(ours),
            "theirs": .string(theirs), "hash": .string("design"),
        ])
    }

    private static func ref(
        _ name: String, current: Bool = false, isDefault: Bool = false, worktree: String? = nil, hoursAgo: Double
    ) -> JSONValue {
        var fields: [String: JSONValue] = [
            "name": .string(name), "kind": .string("local"), "current": .bool(current),
            "isDefault": .bool(isDefault), "at": .number((now - hoursAgo * 3_600).rounded()),
        ]
        if let worktree { fields["worktree"] = .string(worktree) }
        return .object(fields)
    }

    private static func commit(_ hash: String, _ subject: String, hoursAgo: Double, refs: [String] = []) -> JSONValue {
        .object([
            "hash": .string(String(repeating: hash, count: 6).prefix(40).description),
            "shortHash": .string(hash), "subject": .string(subject), "author": .string("Bas"),
            "at": .number((now - hoursAgo * 3_600).rounded()), "refs": .array(refs.map { .string($0) }),
        ])
    }

    private static let commitDiff: JSONValue = {
        let files: [(String, Double, Double, String)] = [
            ("apps/ios/App/Sessions/ChatQueueSheet.swift", 28, 9, "update"),
            ("apps/ios/App/Sessions/ChatModel.swift", 6, 2, "update"),
            ("apps/ios/App/Sessions/ChatComposerPills.swift", 12, 4, "update"),
            ("apps/ios/App/Sessions/ChatQueueEdit.swift", 41, 0, "add"),
            ("packages/contracts/src/chat.ts", 8, 1, "update"),
            ("packages/contracts/src/queue.ts", 14, 0, "add"),
            ("apps/ios/README.md", 4, 0, "update"),
        ]
        return .object([
            "path": .string(""), "diff": .string(""), "added": .number(113), "deleted": .number(16),
            "binary": .bool(false),
            "commit": commit("df309c1", "feat: edit a queued message where it stands", hoursAgo: 5),
            "files": .array(
                files.map { file in
                    .object([
                        "path": .string(file.0), "diff": .string(""), "added": .number(file.1),
                        "deleted": .number(file.2), "binary": .bool(false), "kind": .string(file.3),
                    ])
                }),
        ])
    }()

    private static let pillsDiff = """
        diff --git a/apps/ios/App/Sessions/ChatComposerPills.swift b/apps/ios/App/Sessions/ChatComposerPills.swift
        --- a/apps/ios/App/Sessions/ChatComposerPills.swift
        +++ b/apps/ios/App/Sessions/ChatComposerPills.swift
        @@ -25,7 +25,7 @@ struct ChatComposerPills: View {
             var body: some View {
                 ScrollView(.horizontal) {
                     HStack(spacing: 8) {
                         addMenu
        -                if model.hasDraft, !model.queue.isEmpty {
        +                if !model.queue.isEmpty {
                             queuePill
                         }
                     }
        @@ -80,5 +80,8 @@ struct ChatComposerPills: View {
                 } label: {
        -            Text("In queue")
        +            HStack(spacing: 6) {
        +                Text("\\(model.queue.count)")
        +                Text("In queue")
        +            }
                 }
        """
}
