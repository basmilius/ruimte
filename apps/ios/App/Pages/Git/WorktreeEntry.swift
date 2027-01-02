import Foundation
import RuimtePulsar
import RuimteShared
import SwiftUI

/// One row of the worktree list, after `worktree-entries.ts` of the desktop: whose work it is and how it stands.
struct WorktreeEntry: Identifiable, Equatable {
    /// In the order the list shows them, what waits on a person first.
    enum Group: CaseIterable {
        case needsYou, failed, finished, working, noAgent

        var label: String {
            switch self {
            case .needsYou: String(localized: "Needs you")
            case .failed: String(localized: "Failed")
            case .finished: String(localized: "Finished")
            case .working: String(localized: "Working")
            case .noAgent: String(localized: "No agent")
            }
        }
    }

    let worktree: GitWorktree
    /// The agents in it, the one the row stands for first: the one that waits, else the one at work, else the one the
    /// worktree was made for.
    let agents: [ProjectAgent]
    let group: Group
    /// When the group began, in epoch milliseconds, where the machine says so.
    let since: Double?

    var id: String { worktree.path }
    var agent: ProjectAgent? { agents.first }
    var wait: ProjectAgent.Wait? { agents.lazy.compactMap(\.wait).first }
    var isWorking: Bool { agents.contains { $0.wait == nil && $0.working } }
    /// The agents in it, or the branch while there are none.
    var title: String { agents.isEmpty ? worktree.branch : Self.names(agents) }

    init(_ worktree: GitWorktree, agents: [ProjectAgent]) {
        self.worktree = worktree
        var inside = agents.filter { $0.isIn(worktree) }
        let ids = Set(inside.map(\.id))
        // A child elsewhere that waits on a person is said by the agent that opened it.
        for index in inside.indices where inside[index].wait == nil {
            if let child = inside[index].waitingChild, !ids.contains(child) { inside[index].wait = .other }
        }
        let working = inside.filter { $0.wait == nil && $0.working }
        let chosen =
            inside.first { $0.wait != nil } ?? working.first ?? inside.first { $0.id == worktree.nodeId }
            ?? inside.first
        self.agents = inside.filter { $0.id == chosen?.id } + inside.filter { $0.id != chosen?.id }

        // A merge or a rebase that stopped waits on a person too, unless an agent is at it.
        if chosen?.wait != nil || worktree.work?.operation != nil && working.isEmpty {
            group = .needsYou
            since = nil
        } else if let result = worktree.tests?.result, worktree.testsFailed {
            group = .failed
            since = result.endedAt
        } else if !working.isEmpty {
            group = .working
            since = nil
        } else if let chosen, chosen.kind == .terminal || chosen.turns > 0 {
            group = .finished
            since = chosen.settledAt
        } else {
            // A chat that never took a turn finished nothing.
            group = .noAgent
            since = nil
        }
    }

    static func names(_ agents: [ProjectAgent]) -> String { agents.map(\.title).joined(separator: ", ") }

    /// The entries by group, each group in the order the machine lists its worktrees.
    static func grouped(_ worktrees: [GitWorktree], agents: [ProjectAgent]) -> [(
        group: Group, entries: [WorktreeEntry]
    )] {
        let entries = worktrees.map { WorktreeEntry($0, agents: agents) }
        return Group.allCases.compactMap { group in
            let own = entries.filter { $0.group == group }
            return own.isEmpty ? nil : (group, own)
        }
    }
}

extension Worktree {
    /// Whether the last run in it failed, on whichever files; a run going on now has not said otherwise yet.
    var testsFailed: Bool { tests?.result.map { $0.exitCode != 0 } ?? false }

    /// "12 files in 5 commits, 2 not committed"; nil for a machine that does not measure it.
    var sizeSentence: String? {
        guard let size else { return nil }
        let files = String(localized: "\(Int(size.files)) files", comment: "How many files a worktree changed")
        let ahead = work?.ahead ?? 0
        let done =
            ahead == 0
            ? files
            : String(
                localized: "\(files) in \(String(localized: "\(ahead) commits"))",
                comment: "%1$@ is a count of files, %2$@ a count of commits")
        let loose = (work?.changed ?? 0) + (work?.untracked ?? 0)
        guard loose > 0 else { return done }
        return "\(done), " + String(localized: "\(Int(loose)) not committed", comment: "A count of files")
    }
}

/// How the tests in a worktree stand, after `readTests` of the desktop: a line, and what the line leaves out. A run
/// still to come goes before the result it replaces.
struct WorktreeTestsReading: Equatable {
    /// `old` is a pass on files that changed since; a failure stays one until a run says otherwise.
    enum Tone: CaseIterable { case passed, failed, old, running, waiting, approval, none }

    let tone: Tone
    let text: String
    var detail: String?

    init(_ tests: WorktreeTests, now: Date, locale: FormatLocale = .current) {
        let last = tests.result.map { Self.reading($0, now: now, locale: locale) }
        guard let pending = tests.pending else {
            tone = last?.tone ?? .none
            text = last?.text ?? String(localized: "Not tested")
            detail = last?.detail ?? String(localized: "No task ran here after a chat.")
            return
        }
        switch pending.state {
        case .running:
            tone = .running
            text = String(localized: "Running \(pending.name)", comment: "%@ is the name of a launch")
        case .waiting:
            tone = .waiting
            text = String(localized: "Waiting to run \(pending.name)", comment: "%@ is the name of a launch")
        case .approval:
            tone = .approval
            text = String(localized: "\(pending.name) waits for your approval", comment: "%@ is the name of a launch")
        }
        detail = last.map {
            String(localized: "Before that: \($0.text)", comment: "%@ is how the tests went the time before")
        }
    }

    private static func reading(_ result: WorktreeTestsResult, now: Date, locale: FormatLocale) -> (
        tone: Tone, text: String, detail: String
    ) {
        let passed = result.exitCode == 0
        let name = result.name
        let ago = Format.ago(milliseconds: now.timeIntervalSince1970 * 1000 - result.endedAt, in: locale)
        let ran =
            passed
            ? String(localized: "Ran \(ago).", comment: "%@ is how long ago")
            : String(localized: "Exit code \(Int(result.exitCode)), \(ago).", comment: "%@ is how long ago")
        guard result.changed else {
            let commit = String(result.commit.prefix(7))
            return (
                passed ? .passed : .failed,
                passed
                    ? String(localized: "\(name) passed on \(commit)", comment: "A launch and a commit")
                    : String(localized: "\(name) failed on \(commit)", comment: "A launch and a commit"),
                "\(ran) " + String(localized: "Nothing changed since.")
            )
        }
        let text: String
        if let count = result.commitsSince {
            text =
                passed
                ? String(localized: "\(name) passed \(Int(count)) commits ago", comment: "%@ is the name of a launch")
                : String(localized: "\(name) failed \(Int(count)) commits ago", comment: "%@ is the name of a launch")
        } else {
            text =
                passed
                ? String(localized: "Files changed since \(name) passed", comment: "%@ is the name of a launch")
                : String(localized: "Files changed since \(name) failed", comment: "%@ is the name of a launch")
        }
        return (passed ? .old : .failed, text, "\(ran) " + String(localized: "The newest work is not tested."))
    }
}

extension WorktreeTestsReading.Tone {
    var icon: String {
        switch self {
        case .passed: "circle-check"
        case .failed: "circle-x"
        case .old: "rotate-ccw-clock"
        case .running: "circle-play"
        case .waiting: "clock"
        case .approval: "shield-question-mark"
        case .none: "circle-dashed"
        }
    }

    var color: Color {
        switch self {
        case .passed: MobileStyle.statusIdle
        case .failed: MobileStyle.statusError
        case .old, .approval: MobileStyle.statusNeedsYou
        case .running: MobileStyle.statusRunning
        case .waiting, .none: MobileStyle.muted
        }
    }
}

/// How the tests in a worktree went: one line in a list, and with what it leaves out for who decides about a merge.
struct WorktreeTestsLine: View {
    let tests: WorktreeTests
    var detailed = false

    var body: some View {
        TimelineView(.everyMinute) { timeline in
            let reading = WorktreeTestsReading(tests, now: timeline.date)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(lucide: reading.tone.icon, size: 14).foregroundStyle(reading.tone.color)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: reading.text).foregroundStyle(reading.tone.color).lineLimit(detailed ? nil : 1)
                    if detailed, let detail = reading.detail {
                        Text(verbatim: detail).foregroundStyle(MobileStyle.muted)
                    }
                }
            }
            .font(detailed ? .footnote : .caption)
            .accessibilityElement(children: .combine)
        }
    }
}

/// The lines a worktree added and deleted over the branch it was made from.
struct WorktreeLineCounts: View {
    let size: WorktreeSize

    var body: some View {
        HStack(spacing: 6) {
            Text(verbatim: "+\(Format.number(Double(size.added)))").foregroundStyle(MobileStyle.statusIdle)
            Text(verbatim: "\u{2212}\(Format.number(Double(size.deleted)))").foregroundStyle(MobileStyle.statusError)
        }
        .font(.caption.monospacedDigit())
        .accessibilityElement()
        .accessibilityLabel(
            [String(localized: "\(size.added) lines added"), String(localized: "\(size.deleted) lines removed")]
                .joined(separator: ", "))
    }
}
