import Foundation
import RuimtePulsar
import RuimteShared
import WidgetKit

/// Writes what Now shows into the app group for the needs-you widgets, which never connect themselves.
enum NeedsYouWidgetRecorder {
    /// A machine that did not answer yet keeps what was known of it.
    static func snapshot(
        _ board: NowBoard, unheard: Set<String> = [], before: NeedsYouWidgetSnapshot? = nil, at date: Date = .now
    ) -> NeedsYouWidgetSnapshot {
        let heard = board.needsYou.map { entry in
            NeedsYouWidgetItem(
                machineID: entry.target.machineID, projectID: entry.target.projectID,
                nodeID: entry.target.itemID, target: entry.kind == "terminal" ? "terminal" : "chat",
                title: entry.title, projectName: entry.projectName, detail: detail(entry))
        }
        let known = (before?.items ?? []).filter { unheard.contains($0.machineID) }
        var working = (before?.workingByMachine ?? [:]).filter { unheard.contains($0.key) }
        for entry in board.working {
            working[entry.target.machineID, default: [:]][entry.target.projectID, default: 0] += 1
        }
        return NeedsYouWidgetSnapshot(items: heard + known, workingByMachine: working, updatedAt: date)
    }

    /// Writes only what changed, since every write wakes the widgets, and what stayed the same once it aged, so a widget
    /// does not call it old while the app still hears the machines.
    @MainActor static func record(_ now: NowModel) {
        let current = NeedsYouWidgetStore.snapshot()
        let next = snapshot(now.board, unheard: now.unheard, before: current)
        if let current, current.says(next),
            next.updatedAt.timeIntervalSince(current.updatedAt) < WidgetAge.old / 4
        {
            return
        }
        NeedsYouWidgetStore.save(next)
        WidgetCenter.shared.reloadTimelines(ofKind: NeedsYouWidgetStore.countKind)
        WidgetCenter.shared.reloadTimelines(ofKind: NeedsYouWidgetStore.listKind)
    }

    private static func detail(_ entry: ProjectViewEntry) -> String {
        guard entry.kind == "chat" else { return String(localized: "Waiting in the terminal") }
        return entry.requests.first?.summary ?? String(localized: "Waiting for your answer")
    }
}
