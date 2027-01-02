import Foundation
import RuimtePulsar
import RuimteShared
import WidgetKit

/// Writes the views of every open project with their state into the app group for the project widget.
enum ProjectWidgetRecorder {
    /// Per project in the order Now reads them, its views in list order. A view needs you when it or a node on it
    /// waits unsnoozed, and works when either works. A machine that did not answer yet keeps what was known of it.
    static func snapshot(
        _ entries: [ProjectViewEntry], unheard: Set<String> = [], before: [ProjectWidgetProject] = [],
        at date: Date = .now
    ) -> ProjectWidgetSnapshot {
        let waiting = NowBoard.waiting(entries)
        let since = Dictionary(
            before.flatMap { project in project.views.map { ("\(project.id):\($0.id)", $0.since) } }
        ) { first, _ in first }
        var order: [String] = []
        var projects:
            [String: (entry: ProjectViewEntry, views: [ProjectViewEntry], nodes: [String: [ProjectViewEntry]])] =
                [:]
        for entry in entries {
            let key = "\(entry.target.machineID):\(entry.target.projectID)"
            if projects[key] == nil {
                order.append(key)
                projects[key] = (entry, [], [:])
            }
            if entry.target.itemID == entry.target.viewID {
                projects[key]?.views.append(entry)
            } else {
                projects[key]?.nodes[entry.target.viewID, default: []].append(entry)
            }
        }
        let heard: [ProjectWidgetProject] = order.compactMap { key in
            guard let project = projects[key] else { return nil }
            return ProjectWidgetProject(
                machineID: project.entry.target.machineID, projectID: project.entry.target.projectID,
                name: project.entry.projectName, machineName: project.entry.machineName,
                views: project.views.map { view in
                    let state = state([view] + (project.nodes[view.target.viewID] ?? []), waiting: waiting)
                    return ProjectWidgetView(
                        id: view.target.itemID, title: view.title, icon: view.iconName, state: state,
                        since: state == .working ? since["\(key):\(view.target.itemID)"] ?? nil : nil)
                })
        }
        return ProjectWidgetSnapshot(
            projects: heard + before.filter { unheard.contains($0.machineID) }, updatedAt: date)
    }

    /// Writes only what changed, since every write wakes the widget.
    @MainActor static func record(_ now: NowModel) {
        let current = ProjectWidgetStore.snapshot()
        let next = snapshot(now.entries, unheard: now.unheard, before: current?.projects ?? [])
        if let current, current.says(next) { return }
        ProjectWidgetStore.save(next)
        WidgetCenter.shared.reloadTimelines(ofKind: ProjectWidgetStore.kind)
    }

    private static func state(_ entries: [ProjectViewEntry], waiting: Set<String>) -> ProjectWidgetView.State {
        if entries.contains(where: { $0.waits(besides: waiting) && $0.snoozedUntil == nil }) { return .needsYou }
        if entries.contains(where: { $0.works && !$0.waits(besides: waiting) }) { return .working }
        return .idle
    }
}
