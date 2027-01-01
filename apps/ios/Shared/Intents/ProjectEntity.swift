import AppIntents
import RuimteShared

/// An open project, from what the app left in the app group.
struct ProjectEntity: AppEntity, Equatable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Project"
    static let defaultQuery = ProjectEntityQuery()

    let id: String
    let machineID: String
    let projectID: String
    let name: String
    let machineName: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(machineName)")
    }

    /// The projects of `list`, without the one that holds a machine's loose chats.
    static func all(in list: [ChatTargetProject]) -> [ProjectEntity] {
        list.filter { !$0.isChats }.map {
            ProjectEntity(
                id: $0.id, machineID: $0.machineID, projectID: $0.projectID, name: $0.name, machineName: $0.machineName)
        }
    }
}

struct ProjectEntityQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [ProjectEntity] {
        all.filter { identifiers.contains($0.id) }
    }

    func entities(matching string: String) async throws -> [ProjectEntity] {
        all.filter { $0.name.localizedStandardContains(string) }
    }

    func suggestedEntities() async throws -> [ProjectEntity] { all }

    private var all: [ProjectEntity] { ProjectEntity.all(in: ChatTargetStore.projects()) }
}
