import Foundation
import RuimtePulsar
import RuimteShared
import WidgetKit

/// Writes what Now shows into the app group for the needs-you widgets, which never connect themselves.
enum NeedsYouWidgetRecorder {
    /// A machine that did not answer yet keeps what was known of it. One whose routines were not read yet keeps what was
    /// known beside the chats and terminals in `listed`, since that may be a run that still waits. One that is `lost`
    /// counts as it was last known, or a laptop that sleeps would leave the widget without an answer for good.
    static func snapshot(
        _ board: NowBoard, unheard: Set<String> = [], unreadRoutines: Set<String> = [], lost: Set<String> = [],
        listed: Set<String> = [], before: NeedsYouWidgetSnapshot? = nil, at date: Date = .now
    ) -> NeedsYouWidgetSnapshot {
        let heard = board.needsYou.map { entry in
            NeedsYouWidgetItem(
                machineID: entry.target.machineID, projectID: entry.target.projectID,
                nodeID: entry.target.itemID, target: entry.kind == "terminal" ? "terminal" : "chat",
                title: entry.title, projectName: entry.projectName, detail: detail(entry),
                outsideProjects: entry.target.isLaunch || entry.run != nil || entry.ofHome ? true : nil,
                approval: approval(entry))
        }
        // A machine may tell of its routines or its Home before its projects, so what was known may be in `heard` too.
        var shown = Set(heard.map(\.id))
        let known = (before?.items ?? []).filter { item in
            guard shown.insert(item.id).inserted else { return false }
            if unheard.contains(item.machineID) { return true }
            return unreadRoutines.contains(item.machineID) && !listed.contains(item.id)
                && !ProjectViewTarget.namesLaunch(item.nodeID)
        }
        var working: [String: [String: Int]] = [:]
        for entry in board.atWork {
            working[entry.target.machineID, default: [:]][entry.target.projectID, default: 0] += 1
        }
        for (machineID, projects) in before?.workingByMachine ?? [:] where unheard.contains(machineID) {
            working[machineID, default: [:]].merge(projects) { max($0, $1) }
        }
        // The app knows that an agent works and not since when, so the time a push told holds while it goes on.
        let views = Set(board.atWork.map { "\($0.target.machineID):\($0.target.viewID)" })
        let since = (before?.workingSince ?? [:]).reduce(into: [String: [String: Date]]()) { result, machine in
            result[machine.key] = machine.value.filter {
                unheard.contains(machine.key) || views.contains("\(machine.key):\($0.key)")
            }
        }
        return NeedsYouWidgetSnapshot(
            items: heard + known, workingByMachine: working,
            unread: unheard.union(unreadRoutines).subtracting(lost), workingSince: since, told: before?.told ?? [:],
            recordedAt: date.timeIntervalSince1970 * 1000, updatedAt: date)
    }

    /// Writes only what changed, since every write wakes the widgets, and what stayed the same once it aged, so a widget
    /// does not call it old while the app still hears the machines.
    @MainActor static func record(_ now: NowModel, scheduled: ScheduledModel, home: HomeStanding?) {
        let current = NeedsYouWidgetStore.snapshot()
        let next = snapshot(
            now.board(with: scheduled.board(now: .now), of: home), unheard: now.unheard,
            unreadRoutines: now.unreadRoutines(scheduled), lost: now.lost,
            listed: Set(now.entries.map { "\($0.target.machineID):\($0.target.itemID)" }), before: current)
        if let current, current.says(next),
            next.updatedAt.timeIntervalSince(current.updatedAt) < WidgetAge.old / 4
        {
            return
        }
        NeedsYouWidgetStore.save(next)
        WidgetCenter.shared.reloadTimelines(ofKind: NeedsYouWidgetStore.countKind)
        WidgetCenter.shared.reloadTimelines(ofKind: NeedsYouWidgetStore.listKind)
    }

    /// The same request in the same words as the machine puts in a push (`widgetApproval` in
    /// `apps/server/src/push/service.ts`), so a push that follows changes nothing.
    private static func approval(_ entry: ProjectViewEntry) -> PushWidgetApproval? {
        guard entry.isChat, entry.asks.count == 1, case .request(let request)? = entry.asks.first,
            case .approval(let approval) = request.kind
        else { return nil }
        let what = [approval.toolName, approval.description == approval.toolName ? nil : approval.description]
            .compactMap { $0 }.joined(separator: ": ")
        let text = [what, approval.reason].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n")
        guard !text.isEmpty, Double(text.utf16.count) <= WireConstants.pushWidgetApprovalMax else { return nil }
        return PushWidgetApproval(nodeId: entry.requestChatID, requestId: request.requestID, text: text)
    }

    private static func detail(_ entry: ProjectViewEntry) -> String {
        entry.askLine
            ?? (entry.kind == "terminal"
                ? String(localized: "Waiting in the terminal") : String(localized: "Waiting for your answer"))
    }
}
