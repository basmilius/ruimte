import Foundation

/// One row of Search, whichever group it stands in, so the palette's selection runs over all of them.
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

/// The one row Return opens. Until an arrow moved it, and whenever its row left, that is the first.
enum PaletteSelection {
    static func current(_ picked: String?, in ids: [String]) -> String? {
        picked.flatMap { ids.contains($0) ? $0 : nil } ?? ids.first
    }

    /// The row `offset` further, which stops at the first and the last.
    static func step(_ picked: String?, by offset: Int, in ids: [String]) -> String? {
        guard let current = current(picked, in: ids), let index = ids.firstIndex(of: current) else { return nil }
        return ids[min(max(index + offset, 0), ids.count - 1)]
    }
}
