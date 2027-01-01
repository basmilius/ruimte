import Foundation

public struct NeedsYouWidgetItem: Codable, Sendable, Equatable, Identifiable {
    public let machineID: String
    public let projectID: String
    public let nodeID: String
    /// `chat` or `terminal`, which is what the app opens.
    public let target: String
    public let title: String
    public let projectName: String
    /// What it waits on, in a few words.
    public let detail: String

    public var id: String { "\(machineID):\(nodeID)" }

    public init(
        machineID: String, projectID: String, nodeID: String, target: String, title: String, projectName: String,
        detail: String
    ) {
        self.machineID = machineID
        self.projectID = projectID
        self.nodeID = nodeID
        self.target = target
        self.title = title
        self.projectName = projectName
        self.detail = detail
    }

    public var url: URL? { WidgetDefaults.nodeURL(machineID: machineID, nodeID: nodeID, target: target) }
}

/// What Now last knew of every machine, for the widgets that never reach a machine themselves.
public struct NeedsYouWidgetSnapshot: Codable, Sendable, Equatable {
    public var items: [NeedsYouWidgetItem]
    public var working: Int
    /// The projects the working ones are in; nil in a snapshot written before it was kept.
    public var workingProjects: Int?
    /// How many work in each project of each machine; nil in a snapshot written before it was kept.
    public private(set) var workingByMachine: [String: [String: Int]]?
    /// The machines that were not read whole yet, so something of theirs may wait unseen; nil in a snapshot written
    /// before it was kept.
    public private(set) var unread: Set<String>?
    public var updatedAt: Date

    public init(
        items: [NeedsYouWidgetItem] = [], working: Int = 0, workingProjects: Int? = nil, updatedAt: Date = .now
    ) {
        self.items = items
        self.working = working
        self.workingProjects = workingProjects
        self.updatedAt = updatedAt
    }

    public init(
        items: [NeedsYouWidgetItem], workingByMachine: [String: [String: Int]], unread: Set<String> = [],
        updatedAt: Date
    ) {
        let counts = workingByMachine.values.flatMap(\.values)
        self.init(items: items, working: counts.reduce(0, +), workingProjects: counts.count, updatedAt: updatedAt)
        self.workingByMachine = workingByMachine
        self.unread = unread
    }

    /// Whether every machine was read and none has anything for the person.
    public var nothingWaits: Bool { items.isEmpty && (unread ?? []).isEmpty }

    /// Whether two snapshots say the same, whenever each was taken.
    public func says(_ other: NeedsYouWidgetSnapshot) -> Bool {
        items == other.items && working == other.working && workingProjects == other.workingProjects
            && workingByMachine == other.workingByMachine && (unread ?? []) == (other.unread ?? [])
    }

    public static let nowURL = URL(string: "ruimte://now")!
}

public enum NeedsYouWidgetStore {
    public static let countKind = "app.ruimte.needs-you.count"
    public static let listKind = "app.ruimte.needs-you.list"
    private static let snapshotKey = "needs-you-widget.snapshot"

    public static func snapshot() -> NeedsYouWidgetSnapshot? { WidgetDefaults.read(snapshotKey) }

    public static func save(_ snapshot: NeedsYouWidgetSnapshot) { WidgetDefaults.write(snapshot, snapshotKey) }

    /// Leaves out the machines that are gone, so a removed machine or a sign-out leaves nothing behind.
    public static func keep(machineIDs: Set<String>) {
        guard let current = snapshot() else { return }
        let next = NeedsYouWidgetSnapshot(
            items: current.items.filter { machineIDs.contains($0.machineID) },
            workingByMachine: (current.workingByMachine ?? [:]).filter { machineIDs.contains($0.key) },
            unread: (current.unread ?? []).intersection(machineIDs), updatedAt: current.updatedAt)
        guard !current.says(next) else { return }
        save(next)
    }
}
