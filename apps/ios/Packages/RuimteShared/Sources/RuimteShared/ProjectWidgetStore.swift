import Foundation
import RuimtePulsar

/// A view of a project as the project widget lists it, with the state of the view and the nodes on it.
public struct ProjectWidgetView: Codable, Sendable, Equatable, Identifiable {
    public enum State: String, Codable, Sendable {
        case needsYou, working, idle
    }

    public let id: String
    public let title: String
    /// The Lucide name of the view's mark.
    public let icon: String
    public let state: State
    /// Since when an agent works in it, as far as a push told.
    public let since: Date?

    public init(id: String, title: String, icon: String, state: State, since: Date? = nil) {
        self.id = id
        self.title = title
        self.icon = icon
        self.state = state
        self.since = since
    }
}

public struct ProjectWidgetProject: Codable, Sendable, Equatable, Identifiable {
    public let machineID: String
    public let projectID: String
    public let name: String
    public let machineName: String
    public let views: [ProjectWidgetView]

    public var id: String { "\(machineID):\(projectID)" }

    public init(machineID: String, projectID: String, name: String, machineName: String, views: [ProjectWidgetView]) {
        self.machineID = machineID
        self.projectID = projectID
        self.name = name
        self.machineName = machineName
        self.views = views
    }

    /// The address the app opens a view of this project at, the same door the needs-you widgets use.
    public func url(for view: ProjectWidgetView) -> URL? {
        WidgetDefaults.nodeURL(machineID: machineID, nodeID: view.id, target: "view")
    }
}

public struct ProjectWidgetSnapshot: Codable, Sendable, Equatable {
    public var projects: [ProjectWidgetProject]
    public var updatedAt: Date

    public init(projects: [ProjectWidgetProject] = [], updatedAt: Date = .now) {
        self.projects = projects
        self.updatedAt = updatedAt
    }

    /// Whether two snapshots say the same, whenever each was taken.
    public func says(_ other: ProjectWidgetSnapshot) -> Bool { projects == other.projects }

    /// This with the views of one machine as it told in a push. A project it does not name rests.
    public func applying(_ state: PushWidgetState, machineID: String) -> ProjectWidgetSnapshot {
        let waiting = Set(state.projects.flatMap(\.waiting).map { $0.viewId ?? $0.nodeId })
        let working = Set(state.projects.flatMap(\.working).map(\.viewId))
        let since = state.since
        return ProjectWidgetSnapshot(
            projects: projects.map { project in
                guard project.machineID == machineID else { return project }
                return ProjectWidgetProject(
                    machineID: machineID, projectID: project.projectID, name: project.name,
                    machineName: project.machineName,
                    views: project.views.map { view in
                        let works = working.contains(view.id)
                        return ProjectWidgetView(
                            id: view.id, title: view.title, icon: view.icon,
                            state: waiting.contains(view.id) ? .needsYou : works ? .working : .idle,
                            since: works ? since[view.id] : nil)
                    })
            }, updatedAt: max(updatedAt, Date(timeIntervalSince1970: Double(state.at) / 1000)))
    }
}

public enum ProjectWidgetStore {
    public static let kind = "app.ruimte.project"
    private static let snapshotKey = "project-widget.snapshot"

    public static func snapshot() -> ProjectWidgetSnapshot? { WidgetDefaults.read(snapshotKey) }

    public static func save(_ snapshot: ProjectWidgetSnapshot) { WidgetDefaults.write(snapshot, snapshotKey) }

    /// Has a chat that is a view of its own go on after its answer. A canvas may hold another that waits, so that one
    /// keeps what it says until the machine tells.
    public static func answered(_ item: NeedsYouWidgetItem) {
        guard var current = snapshot() else { return }
        current.projects = current.projects.map { project in
            guard project.machineID == item.machineID, project.projectID == item.projectID else { return project }
            return ProjectWidgetProject(
                machineID: project.machineID, projectID: project.projectID, name: project.name,
                machineName: project.machineName,
                views: project.views.map { view in
                    guard view.id == item.nodeID, view.state == .needsYou else { return view }
                    return ProjectWidgetView(id: view.id, title: view.title, icon: view.icon, state: .working)
                })
        }
        save(current)
    }

    /// Leaves out the machines that are gone, so a removed machine or a sign-out leaves nothing behind.
    public static func keep(machineIDs: Set<String>) {
        guard var current = snapshot() else { return }
        let projects = current.projects.filter { machineIDs.contains($0.machineID) }
        guard projects != current.projects else { return }
        current.projects = projects
        save(current)
    }
}
