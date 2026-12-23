import Foundation

public struct ChatTarget: Codable, Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String

    public init(id: String, title: String) {
        self.id = id
        self.title = title
    }
}

/// An open project with its chats, the latest first. Titles only, since this lies outside the app.
public struct ChatTargetProject: Codable, Sendable, Equatable, Identifiable {
    public let machineID: String
    public let projectID: String
    public let name: String
    public let machineName: String
    /// The project of a machine's chats that belong to no project.
    public let isChats: Bool
    public let chats: [ChatTarget]

    public var id: String { "\(machineID)/\(projectID)" }

    public init(
        machineID: String, projectID: String, name: String, machineName: String, isChats: Bool, chats: [ChatTarget]
    ) {
        self.machineID = machineID
        self.projectID = projectID
        self.name = name
        self.machineName = machineName
        self.isChats = isChats
        self.chats = chats
    }
}

/// The projects and chats the app last knew, for the share extension and for Shortcuts, which never reach a machine.
public enum ChatTargetStore {
    private static let key = "chat-targets"

    public static func projects() -> [ChatTargetProject] { WidgetDefaults.read(key) ?? [] }

    public static func save(_ projects: [ChatTargetProject]) { WidgetDefaults.write(projects, key) }

    /// Leaves out the machines that are gone, so a removed machine or a sign-out leaves nothing behind.
    public static func keep(machineIDs: Set<String>) {
        let current = projects()
        let kept = current.filter { machineIDs.contains($0.machineID) }
        if kept != current { save(kept) }
    }
}
