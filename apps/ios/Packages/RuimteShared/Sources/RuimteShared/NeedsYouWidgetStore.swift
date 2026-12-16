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
    public var updatedAt: Date

    public init(
        items: [NeedsYouWidgetItem] = [], working: Int = 0, workingProjects: Int? = nil, updatedAt: Date = .now
    ) {
        self.items = items
        self.working = working
        self.workingProjects = workingProjects
        self.updatedAt = updatedAt
    }

    public var projects: Int { Set(items.map { "\($0.machineID):\($0.projectID)" }).count }

    /// Whether two snapshots say the same, whenever each was taken.
    public func says(_ other: NeedsYouWidgetSnapshot) -> Bool {
        items == other.items && working == other.working && workingProjects == other.workingProjects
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
        guard var current = snapshot() else { return }
        let items = current.items.filter { machineIDs.contains($0.machineID) }
        guard items != current.items || machineIDs.isEmpty else { return }
        current.items = items
        if machineIDs.isEmpty { current.working = 0 }
        save(current)
    }
}
