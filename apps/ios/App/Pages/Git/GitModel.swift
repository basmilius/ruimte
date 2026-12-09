import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// One checkout the git page draws, with what was last read of it. A project folder is one or more of
/// these: the repository the folder is in, its initialized submodules, and the repositories sitting
/// beside it.
struct GitCheckout: Identifiable, Equatable {
    let path: String
    /// What a person reads: the path under the project folder, or the folder's own name for the
    /// repository the folder itself is in.
    let label: String
    let kind: GitRepoKind
    var status: GitStatus?
    var failure: String?

    var id: String { path }
    var branch: String? { status?.branch }
    var files: [GitStatusFile] { status?.files ?? [] }
    var isRepository: Bool { status?.repo == true }
    var ahead: Int { Int(status?.ahead ?? 0) }
    var behind: Int { Int(status?.behind ?? 0) }
    /// The merge, rebase, cherry-pick or revert that stopped halfway in this checkout.
    var operation: String? { status?.operation?.rawValue }
    var conflictCount: Int { files(state: "conflicted").count }
    var halted: Bool { operation != nil || conflictCount > 0 }

    func files(state: String) -> [GitStatusFile] { files.filter { $0.state.rawValue == state } }
    var hasStaged: Bool { files.contains { $0.state == .staged } }
}

/// One value per checkout path, kept while a person walks between the pages of a git sheet.
@MainActor final class GitCheckoutCache<Value> {
    private var values: [String: Value] = [:]
    private let make: @MainActor (String) -> Value

    init(_ make: @escaping @MainActor (String) -> Value) {
        self.make = make
    }

    subscript(path path: String) -> Value {
        if let known = values[path] { return known }
        let made = make(path)
        values[path] = made
        return made
    }
}

let gitFileGroups = ["conflicted", "staged", "unstaged", "untracked"]

enum GitPanel {
    static func watch(cwd: String) -> LiveWatch {
        .area(.gitWatch, payload: .object(["cwd": .string(cwd)]))
    }

    /// One checkout's status without the repositories standing inside it. A repository git does not
    /// track shows up in the one above it as a single untracked folder (`inner/`), and the page already
    /// draws that repository as a section of its own. A submodule is tracked and stays: its gitlink is a
    /// change the repository above it has to commit.
    static func withoutNestedRepos(_ status: GitStatus?, root: String, others: [String]) -> GitStatus? {
        guard let status else { return nil }
        let inside = Set(others.filter { $0.hasPrefix(root + "/") }.map { String($0.dropFirst(root.count + 1)) + "/" })
        if inside.isEmpty { return status }
        let files = status.files.filter { $0.state != .untracked || !inside.contains($0.path) }
        guard files.count != status.files.count else { return status }
        return GitStatus(
            repo: status.repo, operation: status.operation, root: status.root, branch: status.branch,
            detached: status.detached, upstream: status.upstream, ahead: status.ahead, behind: status.behind,
            base: status.base, mergeBase: status.mergeBase, files: files, truncated: status.truncated,
            live: status.live)
    }

    /// Where a commit would land. Every repository with something staged takes it, which is how a person
    /// says with the files themselves what belongs in one commit. Nothing staged anywhere and exactly one
    /// repository with changes is the commit that stages that repository first; with more than one,
    /// staging is what has to say which of them is meant, so there is nothing to commit yet.
    static func commitTargets(_ checkouts: [GitCheckout]) -> (targets: [GitCheckout], stageAll: Bool) {
        let staged = checkouts.filter(\.hasStaged)
        if !staged.isEmpty { return (staged, false) }
        let changed = checkouts.filter { !$0.files.isEmpty }
        return changed.count == 1 ? (changed, true) : ([], false)
    }

    /// The one repository whose last commit an amend rewrites, as `amendTarget` on the desktop: the one with something
    /// staged, otherwise the only repository there is.
    static func amendTarget(_ checkouts: [GitCheckout]) -> GitCheckout? {
        let staged = checkouts.filter(\.hasStaged)
        if !staged.isEmpty { return staged.count == 1 ? staged[0] : nil }
        guard checkouts.count == 1, checkouts[0].status != nil else { return nil }
        return checkouts[0]
    }

    static func pushable(_ checkouts: [GitCheckout]) -> [(checkout: GitCheckout, kind: String)] {
        checkouts.compactMap { checkout in
            guard checkout.isRepository, checkout.branch != nil, checkout.status?.upstream == nil || checkout.ahead > 0
            else { return nil }
            return (checkout, pushKind(checkout))
        }
    }
}

struct GitLoadedLog {
    let cwd: String
    let repo: String
    var commits: [GitCommit]
    /// Nil when this checkout has no further page.
    var cursor: String?
}

struct GitLogRow: Identifiable {
    let cwd: String
    let repo: String
    let commit: GitCommit

    var id: String { cwd + "\u{0}" + commit.hash }
    var at: Double { Double(commit.at) }
}

extension GitPanel {
    /// The logs of several checkouts as one history, newest first. Every page covers a different stretch
    /// of time, so the merge reaches no further down than the newest of the pages that have more to give:
    /// under that line a repository could still hold a commit older than the rows around it, and putting
    /// those rows in now would mean moving them later. They come with the next page instead.
    static func mergeLogs(_ logs: [GitLoadedLog]) -> (rows: [GitLogRow], more: Bool) {
        let floor =
            logs.filter { $0.cursor != nil }.compactMap { $0.commits.last.map { Double($0.at) } }.max() ?? -.infinity
        let rows =
            logs
            .flatMap { log in log.commits.map { GitLogRow(cwd: log.cwd, repo: log.repo, commit: $0) } }
            .filter { $0.at >= floor }
            .sorted { $0.at > $1.at }
        return (rows, logs.contains { $0.cursor != nil })
    }

    /// A history a day at a time, in the order the rows come.
    static func historyDays(_ rows: [GitLogRow], now: Date = .now, calendar: Calendar = .current) -> [GitHistoryDay] {
        let today = calendar.startOfDay(for: now)
        var days: [GitHistoryDay] = []
        for row in rows {
            let day = calendar.startOfDay(for: Date(timeIntervalSince1970: row.at))
            if days.last?.id == day {
                days[days.count - 1].rows.append(row)
                continue
            }
            let back = calendar.dateComponents([.day], from: day, to: today).day ?? 0
            let title =
                switch back {
                case 0: String(localized: "Today")
                case 1: String(localized: "Yesterday")
                default:
                    calendar.isDate(day, equalTo: today, toGranularity: .year)
                        ? Format.weekdayDay(day) : Format.dayWithYear(day)
                }
            days.append(GitHistoryDay(id: day, title: title, rows: [row]))
        }
        return days
    }

    /// How long ago a commit of today was made, and at what time one of an earlier day, whose day heads its rows.
    static func historyTime(_ at: Double, now: Date = .now, calendar: Calendar = .current) -> String {
        let date = Date(timeIntervalSince1970: at)
        return calendar.isDate(date, inSameDayAs: now) ? MobileTime.since(date, now: now) : Format.clock(date)
    }
}

struct GitHistoryDay: Identifiable {
    let id: Date
    let title: String
    var rows: [GitLogRow]
}

enum GitSegment: String, CaseIterable, Identifiable {
    case changes, history, branches

    var id: String { rawValue }
    var title: String {
        switch self {
        case .changes: String(localized: "Changes")
        case .history: String(localized: "History")
        case .branches: String(localized: "Branches")
        }
    }
}

extension GitPanel {
    /// A branch that moved on both sides, which a pull does not bring together until a person says how.
    static func diverged(_ checkout: GitCheckout) -> Bool {
        checkout.isRepository && checkout.ahead > 0 && checkout.behind > 0
    }

    static func pillTitle(_ checkouts: [GitCheckout]) -> String {
        if checkouts.count > 1 { return String(localized: "\(checkouts.count) repositories") }
        guard let only = checkouts.first else { return "Git" }
        if let branch = only.branch { return branch }
        return only.status?.detached == true ? String(localized: "Detached HEAD") : String(localized: "No commits")
    }

    static func commitTitle(_ checkouts: [GitCheckout]) -> String {
        let plan = commitTargets(checkouts)
        guard !plan.targets.isEmpty else { return String(localized: "Commit", comment: "Git commit button") }
        let count = plan.targets.reduce(0) { total, checkout in
            total + (plan.stageAll ? checkout.files.count : checkout.files(state: "staged").count)
        }
        return String(localized: "Commit \(count) files")
    }

    static func repositoryState(_ checkout: GitCheckout) -> String {
        if let failure = checkout.failure { return failure }
        guard checkout.isRepository else { return String(localized: "Not a repository") }
        if diverged(checkout) { return String(localized: "diverged", comment: "State of a git branch") }
        let changed = checkout.files.count
        return changed == 0
            ? String(localized: "clean", comment: "State of a git repository")
            : String(localized: "\(changed) changed", comment: "Number of changed files in a git repository")
    }
}

struct GitBusyRow: View {
    let text: String
    var cancel: (() -> Void)?

    var body: some View {
        HStack(spacing: 10) {
            Spinner(size: 14, label: String(localized: "Working")).foregroundStyle(MobileStyle.statusRunning)
            Text(text).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
            if let cancel {
                Spacer(minLength: 8)
                Button("Cancel", action: cancel).buttonStyle(.mobileCapsuleSmall)
            }
        }
    }
}

struct GitBarButton: View {
    let title: String
    var prominent = true
    var role: ButtonRole?
    let action: () -> Void

    var body: some View {
        Button(role: role, action: action) {
            Text(title).frame(maxWidth: .infinity)
        }
        .buttonStyle(prominent ? .mobileGlassProminent : .mobileGlass)
    }
}

struct GitBottomBar<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 10) { content }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 12)
    }
}
