import Foundation

/// One row of Search, whichever group it stands in.
enum PaletteItem: Identifiable {
    case view(ProjectViewEntry, detail: String, tone: MobileTone?)
    case project(UnifiedProjectRow)
    case file(PaletteFile)
    case command(PaletteCommand)
    case message(SearchMessages.Hit)
    case recent(SearchRecent)

    /// Names its kind, since a project and a command may hold the same id.
    var id: String {
        switch self {
        case .view(let entry, _, _): "view:\(entry.id)"
        case .project(let row): "project:\(row.id.machineID):\(row.id.projectID)"
        case .file(let file): "file:\(file.id)"
        case .command(let command): "command:\(command.id)"
        case .message(let hit): "message:\(hit.id)"
        case .recent(let recent): "recent:\(recent.id)"
        }
    }
}

struct PaletteItemGroup: Identifiable {
    let title: String
    let items: [PaletteItem]
    var id: String { title }
}
