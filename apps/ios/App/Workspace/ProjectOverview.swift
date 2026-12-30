import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

enum MachineLinkState: Equatable {
    case connected(relayed: Bool)
    /// Not answered yet, and no try to reach it failed.
    case connecting
    case offline

    init(connected: Bool, route: LinkRoute?, failedAttempts: Int, problem: String?) {
        if connected {
            self = .connected(relayed: route == .relayed)
        } else if failedAttempts > 0 || problem != nil {
            self = .offline
        } else {
            self = .connecting
        }
    }
}

/// What the desktop counts beside a project's heading, read from its `project.sidebar` entry and the attention of
/// its machine.
struct ProjectActivity: Equatable {
    /// The views that stand in the list, dividers left out.
    var views = 0
    var chats = 0
    /// Nodes waiting on a person that nobody snoozed.
    var needsYou = 0
    /// Nodes that run, or wait on work they started.
    var working = 0

    /// The state in words, as in "2 waiting · 1 working"; nil while nothing waits or works.
    var words: String? {
        let parts = [
            needsYou > 0
                ? String(localized: "\(needsYou) waiting", comment: "Views of a project that wait on you") : nil,
            working > 0 ? String(localized: "\(working) working", comment: "Views of a project that work") : nil,
        ]
        let line = parts.compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }
}

struct ProjectGitLine: Equatable {
    /// Nil on a detached head.
    let branch: String?
    let changed: Int
    var added = 0
    var deleted = 0

    var branchName: String { branch ?? String(localized: "Detached", comment: "Git, a checkout that is on no branch") }

    var diff: String? {
        guard added + deleted > 0 else { return nil }
        return "+\(Format.number(Double(added))) \u{2212}\(Format.number(Double(deleted)))"
    }
}

extension ProjectGitLine {
    /// Nil for a folder outside any repository, which has nothing to say about a branch.
    init?(status: GitStatus) {
        guard status.repo else { return nil }
        self.init(
            branch: status.branch, changed: status.files.count, added: Int(status.files.reduce(0) { $0 + $1.added }),
            deleted: Int(status.files.reduce(0) { $0 + $1.deleted }))
    }
}

struct ProjectOverviewRow: Identifiable {
    let row: UnifiedProjectRow
    var activity: ProjectActivity?
    var git: ProjectGitLine?
    var id: UnifiedProjectRow.ID { row.id }
    var isChats: Bool { row.summary.isChats }

    var title: String {
        isChats ? String(localized: "Chats") : row.summary.name
    }

    var accessibilityID: String {
        isChats ? "projects.chats.\(row.machine.id)" : "projects.project.\(id.projectID)"
    }

    /// The second line: the branch, then what waits and works, or what changed while nothing does. Without either it
    /// counts the views; for Chats it says how many chats it holds.
    var detail: String? {
        if isChats {
            guard let activity else { return String(localized: "Earlier chats") }
            return activity.chats == 0
                ? String(localized: "No chats yet") : String(localized: "\(activity.chats) chats")
        }
        let state = activity?.words ?? git?.diff
        if git?.branch == nil && state == nil {
            return activity.map { String(localized: "\($0.views) views") }
        }
        let line = [git?.branch, state].compactMap { $0 }.joined(separator: " · ")
        return line.isEmpty ? nil : line
    }
}

struct ProjectMachineGroup: Identifiable {
    let machine: Machine
    let reach: MachineLinkState
    var rows: [ProjectOverviewRow]
    var id: String { machine.id }
}

enum ProjectOverview {
    /// The views of a project that move, as they stand under it in a list of projects: what waits, failed, stands still,
    /// works or just finished, the latest first, as the design orders them: what started working now above what waits since a while.
    static func moving(_ id: UnifiedProjectRow.ID, board: NowBoard) -> [ProjectViewEntry] {
        (board.needsYou + board.failed + board.paused + board.atWork + board.finished).filter {
            $0.target.machineID == id.machineID && $0.target.projectID == id.projectID && !$0.target.isLaunch
        }
        .sorted { sorting($0) > sorting($1) }
    }

    private static func sorting(_ entry: ProjectViewEntry) -> Date {
        // A paused row shows when it goes on, and sorts by when it stopped.
        let stopped = entry.finishedAt.map { Date(timeIntervalSince1970: $0 / 1000) }
        return moment(entry) ?? stopped ?? .distantFuture
    }

    static func tone(_ entry: ProjectViewEntry) -> MobileTone {
        if entry.status == .needsYou { return .waiting }
        if entry.stop?.hasFailed == true { return .failed }
        let works = entry.works || entry.onlyBackground
        if works && entry.silentSince != nil { return .silent }
        if entry.stop != nil { return .paused }
        return works ? .working : .done
    }

    static func moment(_ entry: ProjectViewEntry) -> Date? {
        if case .failed(let at) = entry.stop, entry.status != .needsYou {
            return Date(timeIntervalSince1970: at / 1000)
        }
        let tone = tone(entry)
        if tone == .paused { return nil }
        // A working row's last turn says nothing about the one that runs.
        let ended = tone == .working ? nil : entry.finishedAt
        let silent = tone == .silent ? entry.silentSince : nil
        if let milliseconds = entry.waitingSince ?? silent ?? entry.workingSince ?? ended {
            return Date(timeIntervalSince1970: milliseconds / 1000)
        }
        // A turn tells no client when it started, so a working row reads as now, as on the project's page.
        return tone == .working ? .now : nil
    }

    static func activity(views: [ProjectSidebarView], attention: NowAttention, snoozed: Set<String>) -> ProjectActivity
    {
        var activity = ProjectActivity()
        for view in views where !view.isDivider {
            activity.views += 1
            if view.kind == .chat { activity.chats += 1 }
            let ids = ([view.row] + view.nodes.map(\.row)).flatMap { [$0.id] + $0.chats }
            for id in ids where !id.isEmpty {
                let status = attention.statuses[id]
                // A child that waits by its own status is counted as itself, so its parent is not counted again.
                // A child paused on a limit waits on no answer, so it counts no wait, as on the desktop.
                let childWaits =
                    attention.waitingChildren[id].map { $0.reason == .person && attention.statuses[$0.id] != .needsYou }
                    ?? false
                if (status == .needsYou || childWaits) && !snoozed.contains(id) { activity.needsYou += 1 }
                if status == .running || attention.delegating.contains(id) { activity.working += 1 }
            }
        }
        return activity
    }

    /// Per machine, the projects in the order they were opened and the machine's Chats after them. A machine goes
    /// first when one of its projects was opened last; a machine without any of these has no group.
    static func groups(
        open: [UnifiedProjectRow], chats: [UnifiedProjectRow], reach: (Machine) -> MachineLinkState,
        activity: (UnifiedProjectRow.ID) -> ProjectActivity?, git: (UnifiedProjectRow.ID) -> ProjectGitLine?
    ) -> [ProjectMachineGroup] {
        var order: [String] = []
        var groups: [String: ProjectMachineGroup] = [:]
        for row in open + chats {
            let overview = ProjectOverviewRow(row: row, activity: activity(row.id), git: git(row.id))
            if groups[row.machine.id] == nil {
                order.append(row.machine.id)
                groups[row.machine.id] = ProjectMachineGroup(machine: row.machine, reach: reach(row.machine), rows: [])
            }
            groups[row.machine.id]?.rows.append(overview)
        }
        return order.compactMap { groups[$0] }.onlineFirst { $0.reach == .offline }
    }
}

extension Array {
    /// Machines that are there first, in their own order, then the ones that are offline, so one that goes away sinks
    /// and one that comes back takes its place again.
    func onlineFirst(offline: (Element) -> Bool) -> [Element] {
        filter { !offline($0) } + filter(offline)
    }
}

extension SharedMachineSession {
    var linkState: MachineLinkState {
        MachineLinkState(connected: connected, route: route, failedAttempts: failedAttempts, problem: problem)
    }
}

/// The branch line of each open project, asked with `git.status` of its folder. Nothing watches the folders: the list
/// asks again when it shows and on a pull, and a project's page when it opens.
@MainActor @Observable
final class ProjectGitLines {
    private(set) var lines: [UnifiedProjectRow.ID: ProjectGitLine] = [:]
    @ObservationIgnored private var asking = Set<UnifiedProjectRow.ID>()

    func line(_ id: UnifiedProjectRow.ID) -> ProjectGitLine? { lines[id] }

    func refresh(_ rows: [UnifiedProjectRow], session: (Machine) -> SharedMachineSession) async {
        let asked = rows.filter { $0.connected && !$0.summary.isChats }
        let tasks = asked.map { row in
            let client = session(row.machine).rpc
            let folder = row.summary.folder
            return Task { await refresh(row.id, folder: folder, client: client) }
        }
        for task in tasks { await task.value }
    }

    func refresh(_ id: UnifiedProjectRow.ID, folder: String, client: any MachineRequesting) async {
        guard !folder.isEmpty, !asking.contains(id) else { return }
        asking.insert(id)
        defer { asking.remove(id) }
        guard let answer = try? await client.request(.gitStatus, payload: .object(["cwd": .string(folder)])),
            let status = try? answer.decoded(as: GitStatus.self)
        else { return }
        lines[id] = ProjectGitLine(status: status)
    }
}

extension Color {
    /// A project's color as its file holds it, `#rrggbb`; nil for anything else.
    init?(projectHex hex: String) {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
        self.init(
            red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255,
            blue: Double(value & 0xff) / 255)
    }
}
