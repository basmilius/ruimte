import Foundation
import RuimtePulsar
@preconcurrency import UserNotifications

/// Which sound a push plays: the pack of the project the node is in, or this phone's pack, and the motif of what
/// happened, as the desktop plays them. Choices live in the app group, so the notification extension reads them; a
/// pack of a person's own keeps its files in the group's `Library/Sounds`, where the system finds a sound by name.
enum NotificationSounds {
    static let defaultPack = "marimba-low"
    static let noSound = "none"

    enum Event: String, CaseIterable {
        case question, alert, limit, error, finished

        var motif: String { NotificationSoundTable.motifs[rawValue] ?? "chime" }
    }

    private static let packKey = "ruimte.sounds.pack"
    private static let projectPacksKey = "ruimte.sounds.projects"
    private static let nodeProjectsKey = "ruimte.sounds.nodes"
    private static let customPacksKey = "ruimte.sounds.custom"

    private static var defaults: UserDefaults? { UserDefaults(suiteName: SharedPushStore.group) }

    /// This phone's pack, for every project without one of its own.
    static var pack: String {
        get { defaults?.string(forKey: packKey) ?? defaultPack }
        set { defaults?.set(newValue, forKey: packKey) }
    }

    /// A project's own pack, nil where it sounds as this phone does. Kept on this phone, not in the project.
    static func pack(machineID: String, projectID: String) -> String? {
        projectPacks["\(machineID):\(projectID)"]
    }

    static func setPack(_ pack: String?, machineID: String, projectID: String) {
        var packs = projectPacks
        packs["\(machineID):\(projectID)"] = pack
        defaults?.set(packs, forKey: projectPacksKey)
    }

    private static var projectPacks: [String: String] {
        defaults?.dictionary(forKey: projectPacksKey) as? [String: String] ?? [:]
    }

    /// Which project each node the app knows stands in, since a push names only its node.
    static func recordNodes(
        _ nodes: [(machineID: String, nodeID: String, projectID: String)], unheard: Set<String>
    ) {
        let before = defaults?.dictionary(forKey: nodeProjectsKey) as? [String: String]
        let map = nodeProjects(nodes, unheard: unheard, before: before ?? [:])
        guard map != before else { return }
        defaults?.set(map, forKey: nodeProjectsKey)
    }

    /// The project of each node as `machineID:nodeID`. A machine that did not answer yet keeps what was known of it.
    static func nodeProjects(
        _ nodes: [(machineID: String, nodeID: String, projectID: String)], unheard: Set<String>,
        before: [String: String]
    ) -> [String: String] {
        var map = before.filter { known in unheard.contains { known.key.hasPrefix("\($0):") } }
        for node in nodes { map["\(node.machineID):\(node.nodeID)"] = node.projectID }
        return map
    }

    /// The pack a node of a machine sounds in.
    static func pack(machineID: String, nodeID: String) -> String {
        let nodes = defaults?.dictionary(forKey: nodeProjectsKey) as? [String: String] ?? [:]
        if let projectID = nodes["\(machineID):\(nodeID)"], let own = pack(machineID: machineID, projectID: projectID) {
            return own
        }
        return pack
    }

    /// A machine from before the push named its event leaves only the kind to go by.
    static func event(_ alert: PushAlertContent) -> Event {
        if let event = alert.event.flatMap({ Event(rawValue: $0.rawValue) }) { return event }
        if alert.resetsAt != nil { return .limit }
        switch alert.kind {
        case .approval: return .question
        case .turn: return .finished
        case .attention: return .alert
        }
    }

    /// The name of the file a pack plays for an event, nil for no sound. A pack of one's own without a file for the
    /// event sounds as the built-in pack it falls back to.
    static func fileName(pack: String, event: Event) -> String? {
        if pack == noSound { return nil }
        if NotificationSoundTable.packs.contains(pack) { return "ruimte-\(pack)-\(event.motif).wav" }
        guard let custom = customPacks.first(where: { $0.id == pack }) else {
            return "ruimte-\(defaultPack)-\(event.motif).wav"
        }
        if custom.muted.contains(event.rawValue) { return nil }
        if let file = custom.files[event.rawValue], soundsFolder.map({ fileExists($0.appending(path: file)) }) == true {
            return file
        }
        return fileName(pack: custom.fallback, event: event)
    }

    static func sound(_ alert: PushAlertContent, machineID: String) -> UNNotificationSound? {
        guard let name = fileName(pack: pack(machineID: machineID, nodeID: alert.nodeId), event: event(alert)) else {
            return nil
        }
        return UNNotificationSound(named: UNNotificationSoundName(name))
    }

    // MARK: Packs of one's own

    struct CustomPack: Codable, Equatable, Identifiable {
        var id: String
        var name: String
        /// The built-in pack an event without a file of its own sounds in.
        var fallback = defaultPack
        /// Per event, a file name in the group's `Library/Sounds`.
        var files: [String: String] = [:]
        /// The events this pack keeps quiet.
        var muted: Set<String> = []
    }

    static var customPacks: [CustomPack] {
        get {
            guard let data = defaults?.data(forKey: customPacksKey) else { return [] }
            return (try? JSONDecoder().decode([CustomPack].self, from: data)) ?? []
        }
        set { defaults?.set(try? JSONEncoder().encode(newValue), forKey: customPacksKey) }
    }

    /// Deletes a pack with its files. Where it was the choice, this phone goes back to the default pack and a project
    /// to sounding as this phone does.
    static func delete(_ pack: CustomPack) {
        if let folder = soundsFolder {
            for file in pack.files.values { try? FileManager.default.removeItem(at: folder.appending(path: file)) }
        }
        if self.pack == pack.id { self.pack = defaultPack }
        defaults?.set(projectPacks.filter { $0.value != pack.id }, forKey: projectPacksKey)
        customPacks.removeAll { $0.id == pack.id }
    }

    /// The folder the system looks in for a sound of the app group.
    static var soundsFolder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SharedPushStore.group)?
            .appending(path: "Library/Sounds", directoryHint: .isDirectory)
    }

    private static func fileExists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
}
