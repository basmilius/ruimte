import Foundation
import Testing

@testable import RuimtePulsar

private func list(_ json: String) throws -> ProviderAccountList {
    ProviderAccountList(try accountsSnapshot(JSONValue.decode(Data(json.utf8))))
}

private let twoClaudes = """
    {
        "accounts": {
            "work": { "kind": "claude", "label": "Work", "color": "pink" },
            "claude": { "kind": "claude" },
            "codex": { "kind": "codex" },
            "old": { "kind": "claude", "label": "Old", "enabled": false }
        },
        "statuses": [
            { "id": "claude", "kind": "claude", "state": "ready" },
            { "id": "old", "kind": "claude", "state": "ready" },
            { "id": "work", "kind": "claude", "state": "signed-out" },
            { "id": "codex", "kind": "codex", "state": "ready" }
        ]
    }
    """

@Test func accountsNobodyPlacedPutTheDefaultFirstAndTheRestById() throws {
    var value = try #require(JSONValue.decode(Data(twoClaudes.utf8)).objectValue)
    let statuses = try #require(value["statuses"]?.arrayValue)
    value["statuses"] = .array([statuses[3], statuses[2], statuses[1], statuses[0]])
    let accounts = ProviderAccountList(try accountsSnapshot(.object(value)))
    #expect(accounts.entries.map(\.id) == ["codex", "claude", "old", "work"])
    #expect(accounts.accounts(of: "claude").map(\.id) == ["claude", "old", "work"])
    #expect(accounts.accounts(of: "codex").map(\.id) == ["codex"])
    #expect(accounts.entries.first { $0.id == "work" }?.state == "signed-out")
}

@Test func accountsFollowTheirPlaces() {
    let accounts = ProviderAccountList(entries: [
        ProviderAccountEntry(id: "claude", kind: "claude", order: 2),
        ProviderAccountEntry(id: "work", kind: "claude", order: 0),
        ProviderAccountEntry(id: "home", kind: "claude", order: 1),
    ])
    #expect(accounts.accounts(of: "claude").map(\.id) == ["work", "home", "claude"])
}

@Test func aPlacedAccountGoesAboveTheDefaultAndTheUnplacedFollowIt() throws {
    let accounts = try list(
        """
        {
            "accounts": {
                "claude": { "kind": "claude" },
                "b": { "kind": "claude" },
                "a": { "kind": "claude" },
                "work": { "kind": "claude", "order": 0, "enabled": false },
                "home": { "kind": "claude", "order": 1 }
            },
            "statuses": []
        }
        """)
    #expect(accounts.accounts(of: "claude").map(\.id) == ["work", "home", "claude", "a", "b"])
}

@Test func aDefaultAccountNobodyNamedGoesByItsCLIsName() throws {
    let accounts = try list(twoClaudes)
    #expect(accounts.accounts(of: "claude").map { $0.name(provider: "Claude") } == ["Claude", "Old", "Work"])
    #expect(ProviderAccountEntry(id: "claude_x", kind: "claude").name(provider: "Claude") == "claude_x")
}

@Test func aChoiceTakesTwoAccountsThatAreOn() throws {
    let accounts = try list(twoClaudes)
    #expect(accounts.hasChoice("claude"))
    #expect(!accounts.hasChoice("codex"))
    let one = ProviderAccountList(entries: [
        ProviderAccountEntry(id: "claude", kind: "claude"),
        ProviderAccountEntry(id: "off", kind: "claude", enabled: false),
    ])
    #expect(!one.hasChoice("claude"))
}

@Test func aPickerOffersTheAccountsThatAreOnAndTheOneInUse() throws {
    let accounts = try list(twoClaudes)
    #expect(accounts.offered("claude", current: nil).map(\.id) == ["claude", "work"])
    #expect(accounts.offered("claude", current: "old").map(\.id) == ["claude", "old", "work"])
}

@Test func aChatHasStartedWhileItHoldsASessionOrATurn() {
    func info(session: String?, turn: String? = nil, turns: Int64 = 0) -> ChatInfo {
        ChatInfo(
            chatId: "chat", provider: "claude", cwd: "/work", agentSessionId: session, model: nil,
            selection: ChatInfoSelection(model: "opus", options: [:]), runtimeMode: "supervised", status: "idle",
            running: false, activeTurnId: turn, slashCommands: [],
            usage: ChatInfoUsage(contextTokens: 0, contextWindow: nil, costUsd: 0, turns: turns), createdAt: 0)
    }
    #expect(!ProviderAccountList.chatStarted(info(session: nil)))
    #expect(ProviderAccountList.chatStarted(info(session: "abc")))
    #expect(ProviderAccountList.chatStarted(info(session: nil, turn: "turn-1")))
    // A cleared chat keeps counting its turns but holds no conversation.
    #expect(!ProviderAccountList.chatStarted(info(session: nil, turns: 1364)))
}
