import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import SwiftUI

/// Where a routine's run opens from a row of the Inbox.
struct RoutineRunPlace: Hashable {
    let routine: RoutineTarget
    let runID: String
    /// The chat of an agent's run; a command or a launch has none, and its routine says how it went.
    let chatID: String?
    let title: String
    let due: Date

    var route: ScheduledRoute {
        chatID.map {
            .run(RoutineRunTarget(machineID: routine.machineID, chatID: $0, title: title, due: due))
        } ?? .routine(routine)
    }
}

extension RoutineEntry {
    /// The run it failed at, nil once a later one succeeded. A run that still goes on says nothing yet.
    var lastFailure: RoutineRun? {
        let finished = runs.first { $0.state == .done || $0.state == .failed }
        return finished?.state == .failed ? finished : nil
    }
}

extension ProjectViewEntry {
    /// A run of a routine as an entry beside a project's views, by the desktop's `sidebar/routine-runs.ts`. Its chat
    /// stands in no view, so the entry names the routine's project and the chat, or the run where it has none.
    init(run: RoutineRun, of item: ScheduledItem) {
        let id = run.chatId ?? run.runId
        self.init(
            target: ProjectViewTarget(
                machineID: item.machineID, projectID: item.entry.projectId, viewID: id, itemID: id),
            machineName: item.machineName, projectName: item.entry.projectName, title: item.entry.title,
            kind: run.chatId == nil ? "routine" : "chat", iconName: "workflow")
        switch run.state {
        case .starting, .running: status = .running
        case .needsYou: status = .needsYou
        case .failed: stop = .failed(at: Double(run.endedAt ?? run.at))
        // The machine calls a run limited only while it takes the run up again by itself.
        case .limit:
            let until = run.limitUntil.map(Double.init)
            stop = .paused(overload: false, resetsAt: until, resumeAt: until)
        case .skipped, .done: break
        }
        self.run = RoutineRunPlace(
            routine: item.target, runID: run.runId, chatID: run.chatId, title: item.entry.title, due: run.dueDate)
    }
}

/// The failed run of each routine this person looked at, by machine and routine, kept on this device. Everything that
/// failed before a machine's first list counts as seen, so old failures do not all show up at once.
@MainActor @Observable
final class RoutineFailures {
    static let shared = RoutineFailures()
    static let key = "ruimte.ios.routineFailuresSeen"

    private var seen: [String: [String: String]]
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        seen = defaults.dictionary(forKey: Self.key) as? [String: [String: String]] ?? [:]
    }

    /// Told every list a machine answers; only the first one counts.
    func start(machineID: String, entries: [RoutineEntry]) {
        guard seen[machineID] == nil else { return }
        let failed = entries.compactMap { entry in entry.lastFailure.map { (Self.name(entry), $0.runId) } }
        write(machineID, Dictionary(failed) { first, _ in first })
    }

    func markSeen(machineID: String, entry: RoutineEntry) {
        guard let run = entry.lastFailure, seen[machineID]?[Self.name(entry)] != run.runId else { return }
        var machine = seen[machineID] ?? [:]
        machine[Self.name(entry)] = run.runId
        write(machineID, machine)
    }

    /// The run of a routine a person still has something to do with: the one that goes on, else its last failure while
    /// nobody looked at it.
    func openRun(machineID: String, entry: RoutineEntry) -> RoutineRun? {
        if let live = entry.runs.first(where: \.active) { return live }
        guard let failure = entry.lastFailure, let machine = seen[machineID], machine[Self.name(entry)] != failure.runId
        else { return nil }
        return failure
    }

    private func write(_ machineID: String, _ runs: [String: String]) {
        seen[machineID] = runs
        defaults.set(seen, forKey: Self.key)
    }

    private static func name(_ entry: RoutineEntry) -> String { "\(entry.projectId)/\(entry.id)" }
}

/// Counts a routine's failure as seen while its page, or the run that failed, is in front of the person.
struct SeesRoutineFailure: ViewModifier {
    let machineID: String
    let entry: RoutineEntry?
    /// The run on screen, by its chat; nil on the routine's own page.
    var chatID: String?
    @Environment(\.scenePhase) private var scenePhase

    private var seen: String? {
        guard scenePhase == .active, let failure = entry?.lastFailure, chatID == nil || chatID == failure.chatId
        else { return nil }
        return failure.runId
    }

    func body(content: Content) -> some View {
        content.onChange(of: seen, initial: true) { _, run in
            if run != nil, let entry { RoutineFailures.shared.markSeen(machineID: machineID, entry: entry) }
        }
    }
}
