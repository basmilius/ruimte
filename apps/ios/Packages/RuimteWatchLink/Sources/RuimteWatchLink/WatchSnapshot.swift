import Foundation

/// What the Inbox and the work of every machine look like to the watch, as the iPhone last read it.
public struct WatchSnapshot: Codable, Equatable, Sendable {
    public enum Account: String, WatchWord {
        case signedIn = "signed-in"
        case signedOut = "signed-out"
        case unknown
    }

    public var version: Int
    public var account: Account
    public var updatedAt: Date
    public var machines: [WatchMachine]
    public var requests: [WatchRequest]
    public var working: [WatchAgent]
    public var finished: [WatchAgent]
    /// Set when the lists were cut to fit one message.
    public var shortened: Bool

    public init(
        account: Account = .signedIn, updatedAt: Date, machines: [WatchMachine] = [], requests: [WatchRequest] = [],
        working: [WatchAgent] = [], finished: [WatchAgent] = [], shortened: Bool = false
    ) {
        version = WatchLink.version
        self.account = account
        self.updatedAt = updatedAt
        self.machines = machines
        self.requests = requests
        self.working = working
        self.finished = finished
        self.shortened = shortened
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        version = try container.decodeIfPresent(Int.self, forKey: .version) ?? 1
        account = try container.decode(Account.self, forKey: .account)
        updatedAt = try container.decode(Date.self, forKey: .updatedAt)
        machines = try container.entries(WatchMachine.self, forKey: .machines)
        requests = try container.entries(WatchRequest.self, forKey: .requests)
        working = try container.entries(WatchAgent.self, forKey: .working)
        finished = try container.entries(WatchAgent.self, forKey: .finished)
        shortened = try container.decodeIfPresent(Bool.self, forKey: .shortened) ?? false
    }

    /// What the watch gets on sign-out, which clears what it kept.
    public static func signedOut(at date: Date) -> WatchSnapshot {
        WatchSnapshot(account: .signedOut, updatedAt: date)
    }

    public func machine(_ id: String) -> WatchMachine? { machines.first { $0.id == id } }

    /// Whether both show a person the same thing, apart from when they were read.
    public func says(_ other: WatchSnapshot) -> Bool {
        func timeless(_ snapshot: WatchSnapshot) -> WatchSnapshot {
            var copy = snapshot
            copy.updatedAt = .distantPast
            for index in copy.machines.indices { copy.machines[index].readAt = nil }
            return copy
        }
        return timeless(self) == timeless(other)
    }

    /// Leaves out the least urgent rows until the state fits one message: what finished, then what works, then the
    /// requests that wait the shortest.
    public func fitted(to limit: Int = WatchLink.messageLimit) throws -> WatchSnapshot {
        var copy = self
        while try WatchLink.encode(copy).count > limit {
            copy.shortened = true
            if !copy.finished.isEmpty {
                copy.finished.removeLast()
            } else if !copy.working.isEmpty {
                copy.working.removeLast()
            } else if copy.requests.count > 1 {
                copy.requests.removeFirst()
            } else {
                copy.requests = copy.requests.map(\.withoutContent)
                break
            }
        }
        return copy
    }
}

public struct WatchMachine: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    /// Whether the iPhone reached it at the last read.
    public var online: Bool
    /// When the iPhone last read it; nil when it never has.
    public var readAt: Date?
    /// Whether it runs Voice for the watch; nil from an iPhone that does not say.
    public var voice: Bool?

    public init(id: String, name: String, online: Bool, readAt: Date?, voice: Bool? = nil) {
        self.id = id
        self.name = name
        self.online = online
        self.readAt = readAt
        self.voice = voice
    }
}

/// An agent that works or finished.
public struct WatchAgent: Codable, Hashable, Identifiable, Sendable {
    public let machineID: String
    public let nodeID: String
    public let title: String
    public let project: String
    /// The CLI a chat runs, such as `claude`; nil for a terminal.
    public var provider: String?
    /// The chat a reply goes to; nil for a terminal, which is typed into only on its machine.
    public var chatID: String?
    /// When its work began or when it stopped, where the machine says.
    public var since: Date?
    public var unseen: Bool?
    public var failed: Bool?
    /// Stands still on a limit.
    public var paused: Bool?
    /// When a paused agent goes on by itself.
    public var resumesAt: Date?
    public var id: String { "\(machineID):\(nodeID)" }

    public init(
        machineID: String, nodeID: String, title: String, project: String, provider: String? = nil,
        chatID: String? = nil, since: Date? = nil, unseen: Bool? = nil, failed: Bool? = nil
    ) {
        self.machineID = machineID
        self.nodeID = nodeID
        self.title = title
        self.project = project
        self.provider = provider
        self.chatID = chatID
        self.since = since
        self.unseen = unseen
        self.failed = failed
    }
}
