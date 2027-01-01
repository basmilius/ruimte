import Foundation
import RuimtePulsar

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
    /// What no push tells of, since it stands in no project's list: a launch, the run of a routine or a chat of Home.
    /// Nil in an item written before it was kept.
    public let outsideProjects: Bool?
    /// The one request it waits on, when the widget can show it whole and answer it.
    public var approval: PushWidgetApproval?

    public var id: String { "\(machineID):\(nodeID)" }

    public init(
        machineID: String, projectID: String, nodeID: String, target: String, title: String, projectName: String,
        detail: String, outsideProjects: Bool? = nil, approval: PushWidgetApproval? = nil
    ) {
        self.machineID = machineID
        self.projectID = projectID
        self.nodeID = nodeID
        self.target = target
        self.title = title
        self.projectName = projectName
        self.detail = detail
        self.outsideProjects = outsideProjects
        self.approval = approval
    }

    /// Where it waits and on what. A push may name a project this phone never read the name of.
    public var place: String { [projectName, detail].filter { !$0.isEmpty }.joined(separator: " · ") }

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
    /// Since when an agent works in each view of each machine, as far as a push told.
    public private(set) var workingSince: [String: [String: Date]]?
    /// When the state was taken that each machine last told in a push, in epoch milliseconds.
    public private(set) var told: [String: Double]?
    /// When the app last wrote this itself, in epoch milliseconds.
    public private(set) var recordedAt: Double?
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
        workingSince: [String: [String: Date]] = [:], told: [String: Double] = [:], recordedAt: Double? = nil,
        updatedAt: Date
    ) {
        let counts = workingByMachine.values.flatMap(\.values)
        self.init(items: items, working: counts.reduce(0, +), workingProjects: counts.count, updatedAt: updatedAt)
        self.workingByMachine = workingByMachine
        self.unread = unread
        self.workingSince = workingSince
        self.told = told
        self.recordedAt = recordedAt
    }

    /// Since when the agent works that is at it longest, nil when no push told.
    public var longestSince: Date? { working > 0 ? workingSince?.values.flatMap(\.values).min() : nil }

    /// Whether every machine was read and none has anything for the person.
    public var nothingWaits: Bool { items.isEmpty && (unread ?? []).isEmpty }

    /// Whether two snapshots say the same, whenever each was taken.
    public func says(_ other: NeedsYouWidgetSnapshot) -> Bool {
        items == other.items && working == other.working && workingProjects == other.workingProjects
            && workingByMachine == other.workingByMachine && (unread ?? []) == (other.unread ?? [])
            && (workingSince ?? [:]) == (other.workingSince ?? [:])
    }

    /// This with one machine as it told in a push, or nil when something newer of it is already here. Where it stands on
    /// the phone counts for what no push tells: `outsideProjects`, and whether its routines were read.
    public func applying(
        _ state: PushWidgetState, machineID: String, projectNames: [String: String]
    ) -> NeedsYouWidgetSnapshot? {
        let at = Double(state.at)
        guard at > max(told?[machineID] ?? 0, recordedAt ?? 0) else { return nil }
        let known = Dictionary(items.map { ($0.id, $0) }) { first, _ in first }
        var waiting: [String: NeedsYouWidgetItem] = [:]
        var order: [String] = []
        for project in state.projects {
            for entry in project.waiting {
                let item = NeedsYouWidgetItem(
                    machineID: machineID, projectID: project.id, nodeID: entry.nodeId, target: entry.target.rawValue,
                    title: entry.title,
                    projectName: projectNames[project.id] ?? known["\(machineID):\(entry.nodeId)"]?.projectName ?? "",
                    detail: WidgetAskLine.text(entry.ask, target: entry.target), approval: entry.approval)
                if waiting.updateValue(item, forKey: item.id) == nil { order.append(item.id) }
            }
        }
        // One that still waits keeps its row, so a push does not shuffle the list under a finger.
        let kept = items.compactMap { item -> NeedsYouWidgetItem? in
            if item.machineID != machineID || item.outsideProjects == true { return item }
            return waiting[item.id]
        }
        let shown = Set(kept.map(\.id))
        var working = workingByMachine ?? [:]
        working[machineID] = Dictionary(
            state.projects.map { ($0.id, $0.working.reduce(0) { $0 + Int($1.count) }) }.filter { $0.1 > 0 }
        ) { $0 + $1 }
        var since = workingSince ?? [:]
        since[machineID] = state.since
        var told = told ?? [:]
        told[machineID] = at
        return NeedsYouWidgetSnapshot(
            items: kept + order.filter { !shown.contains($0) }.compactMap { waiting[$0] }, workingByMachine: working,
            unread: unread ?? [], workingSince: since, told: told, recordedAt: recordedAt,
            updatedAt: max(updatedAt, Date(timeIntervalSince1970: at / 1000)))
    }

    public static let nowURL = URL(string: "ruimte://now")!
}

/// The request whose Allow was tapped once, until the second tap or `until`.
private struct WaitingConfirmation: Codable {
    let requestID: String
    let until: Date
}

public enum NeedsYouWidgetStore {
    public static let countKind = "app.ruimte.needs-you.count"
    public static let listKind = "app.ruimte.needs-you.list"
    private static let snapshotKey = "needs-you-widget.snapshot"
    private static let confirmationKey = "needs-you-widget.confirmation"
    private static let confirmationLife: TimeInterval = 20

    public static func snapshot() -> NeedsYouWidgetSnapshot? { WidgetDefaults.read(snapshotKey) }

    public static func save(_ snapshot: NeedsYouWidgetSnapshot) { WidgetDefaults.write(snapshot, snapshotKey) }

    /// Nil takes the question back.
    public static func confirm(_ requestID: String?, at date: Date = .now) {
        WidgetDefaults.write(
            WaitingConfirmation(requestID: requestID ?? "", until: date.addingTimeInterval(confirmationLife)),
            confirmationKey)
    }

    /// The request a widget asks a second tap for, and until when.
    public static func confirming(at date: Date = .now) -> (requestID: String, until: Date)? {
        guard let value: WaitingConfirmation = WidgetDefaults.read(confirmationKey), !value.requestID.isEmpty,
            value.until > date
        else { return nil }
        return (value.requestID, value.until)
    }

    /// Takes the buttons off a request while its answer is on the way. Hands back the row as it was.
    public static func answering(_ requestID: String) -> NeedsYouWidgetItem? {
        guard var next = snapshot(), let index = next.items.firstIndex(where: { $0.approval?.requestId == requestID })
        else { return nil }
        let item = next.items[index]
        next.items[index].approval = nil
        save(next)
        return item
    }

    /// Takes the row off once the machine took the answer, unless it waits on something else by then.
    public static func answered(_ requestID: String, item: NeedsYouWidgetItem) {
        guard var next = snapshot() else { return }
        next.items.removeAll {
            $0.id == item.id && ($0.approval == nil || $0.approval?.requestId == requestID)
        }
        save(next)
    }

    /// Leaves out the machines that are gone, so a removed machine or a sign-out leaves nothing behind.
    public static func keep(machineIDs: Set<String>) {
        guard let current = snapshot() else { return }
        let next = NeedsYouWidgetSnapshot(
            items: current.items.filter { machineIDs.contains($0.machineID) },
            workingByMachine: (current.workingByMachine ?? [:]).filter { machineIDs.contains($0.key) },
            unread: (current.unread ?? []).intersection(machineIDs),
            workingSince: (current.workingSince ?? [:]).filter { machineIDs.contains($0.key) },
            told: (current.told ?? [:]).filter { machineIDs.contains($0.key) }, recordedAt: current.recordedAt,
            updatedAt: current.updatedAt)
        guard !current.says(next) else { return }
        save(next)
    }
}
