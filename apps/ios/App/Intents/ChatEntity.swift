import AppIntents
import RuimteShared

/// A chat of an open project, from what the app left in the app group. A terminal is never one.
struct ChatEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
    static let defaultQuery = ChatEntityQuery()

    let id: String
    let machineID: String
    let chatID: String
    let title: String
    let projectName: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(title)", subtitle: "\(projectName)")
    }

    static func all(in list: [ChatTargetProject]) -> [ChatEntity] {
        list.flatMap { project in
            project.chats.map {
                ChatEntity(
                    id: "\(project.machineID)/\($0.id)", machineID: project.machineID, chatID: $0.id, title: $0.title,
                    projectName: project.name)
            }
        }
    }
}

struct ChatEntityQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [ChatEntity] {
        all.filter { identifiers.contains($0.id) }
    }

    func entities(matching string: String) async throws -> [ChatEntity] {
        all.filter { $0.title.localizedStandardContains(string) || $0.projectName.localizedStandardContains(string) }
    }

    func suggestedEntities() async throws -> [ChatEntity] { all }

    private var all: [ChatEntity] { ChatEntity.all(in: ChatTargetStore.projects()) }
}
