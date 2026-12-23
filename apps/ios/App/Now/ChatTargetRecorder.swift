import AppIntents
import RuimteShared

/// Writes the open projects and their chats into the app group, for the share extension and for Shortcuts.
enum ChatTargetRecorder {
    static let chatsPerProject = 50

    /// Projects by when they were opened last, chats by when they last ran. A machine that did not answer yet keeps
    /// what was known of it.
    static func projects(
        _ machines: [NowMachineInput], entries: [ProjectViewEntry], unheard: Set<String> = [],
        before: [ChatTargetProject] = []
    ) -> [ChatTargetProject] {
        let chats = Dictionary(grouping: entries.filter { $0.kind == "chat" }) {
            "\($0.target.machineID)/\($0.target.projectID)"
        }
        let heard = machines.filter { !unheard.contains($0.machineID) }
            .flatMap { machine in machine.projects.map { (machine, $0.summary) } }
            .sorted { $0.1.lastOpenedAt > $1.1.lastOpenedAt }
            .map { machine, summary in
                ChatTargetProject(
                    machineID: machine.machineID, projectID: summary.projectId, name: summary.name,
                    machineName: machine.machineName, isChats: summary.isChats,
                    chats: (chats["\(machine.machineID)/\(summary.projectId)"] ?? [])
                        .sorted { lastRan($0) > lastRan($1) }.prefix(chatsPerProject)
                        .map { ChatTarget(id: $0.target.itemID, title: $0.title) })
            }
        return heard + before.filter { unheard.contains($0.machineID) }
    }

    @MainActor static func record(_ now: NowModel) {
        let before = ChatTargetStore.projects()
        let unheard = Set(now.feeds.filter { !$0.value.loaded }.keys)
        let next = projects(now.inputs, entries: now.entries, unheard: unheard, before: before)
        guard next != before else { return }
        ChatTargetStore.save(next)
        RuimteShortcuts.updateAppShortcutParameters()
    }

    private static func lastRan(_ entry: ProjectViewEntry) -> Double {
        entry.status == .running || entry.status == .needsYou ? .infinity : entry.finishedAt ?? 0
    }
}
