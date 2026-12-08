import Foundation
import RuimtePulsar

@testable import Ruimte

/// The design's sample data, as MacBook Pro and Mac mini would answer it: Ruimte, ADE CORE and language-server-php on
/// the one, Observatory and Homey Flows on the other, the accounts Personal and Work with their limits, and the cards
/// Release notes and Retention job.
@MainActor enum DesignSample {
    private static let now = Date.now.timeIntervalSince1970 * 1000
    private static let minute = 60_000.0

    static let macBook = machine(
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
        chats: [
            info("composer-queue", provider: "claude", account: "personal", status: "running", since: 0),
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

    private static func machine(
        label: String, projects: [Project], chats: [JSONValue],
        accounts: [(id: String, kind: String, label: String, color: String, plan: String)], limits: [JSONValue]
    ) -> DesignAnswers {
        let summaries = projects.map(\.summary)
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
            case .gitStatus:
                .object([
                    "repo": .bool(true), "root": payload["cwd"] ?? .string("/work"),
                    "branch": .string(branches[payload.text("cwd")] ?? "main"), "detached": .bool(false),
                    "upstream": .null, "ahead": .number(0), "behind": .number(0), "base": .null, "mergeBase": .null,
                    "files": .array([]), "truncated": .bool(false), "live": .bool(true),
                ])
            case .skillList: .object(["skills": .array([])])
            case .chatProposals, .gitMergeProposals, .tunnelProposals, .secretRequests:
                .object(["proposals": .array([]), "requests": .array([])])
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
                "folder": .string("/Users/bas/Development/Projects/\(id)"),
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
