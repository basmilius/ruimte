import Foundation
import RuimtePulsar

struct WorkspaceViewSection: Identifiable {
    enum ID: Hashable {
        case leading
        case divider(String)
    }
    let id: ID
    let title: String?
    var items: [ProjectItem]
}

/// A row of the list: a view, or what parts the section under it from the one above.
enum WorkspaceViewRow: Identifiable {
    case divider(id: String, title: String?, isFirst: Bool)
    case view(ProjectItem)

    var id: String {
        switch self {
        case .divider(let id, _, _): id
        case .view(let item): item.id
        }
    }
}

enum WorkspaceViewSections {
    /// The rows that divide the list rather than stand in it: a line, and a heading over what follows. A phone has no
    /// room for a rule between rows, so both open a section here and the one that carries a name titles it.
    static func isDivider(_ view: ProjectItem) -> Bool { view.isDivider }

    /// A section without views stays only under a name, so a view dragged out of it can be dragged back.
    static func split(_ views: [ProjectItem]) -> [WorkspaceViewSection] {
        var sections = [WorkspaceViewSection(id: .leading, title: nil, items: [])]
        for item in views {
            if isDivider(item) {
                let title = item.name.trimmingCharacters(in: .whitespacesAndNewlines)
                sections.append(
                    WorkspaceViewSection(id: .divider(item.id), title: title.isEmpty ? nil : title, items: []))
            } else {
                sections[sections.count - 1].items.append(item)
            }
        }
        return sections.filter { !$0.items.isEmpty || $0.title != nil }
    }

    static func rows(_ views: [ProjectItem]) -> [WorkspaceViewRow] {
        split(views).enumerated().flatMap { index, section in
            let items = section.items.map(WorkspaceViewRow.view)
            guard case .divider(let id) = section.id, index > 0 || section.title != nil else { return items }
            return [.divider(id: id, title: section.title, isFirst: index == 0)] + items
        }
    }

    /// Whether a view stands in the list. A chat of the Chats project nobody wrote in yet stays out, as the desktop's
    /// sidebar leaves it out, unless it is the one open. A hidden view (the canvas another machine draws its nodes on,
    /// or an inline chat) and a chat an extension draws are never listed, open or not.
    static func isListed(_ view: ProjectItem, selectedID: String?) -> Bool {
        !ProjectListLogic.isUnlisted(view, emptyChatStays: view.id == selectedID)
    }

    /// Moves rows to where they were dropped between the rows on screen, a divider like any view. They land right under
    /// the row above them, so what the list leaves out never decides the section. Nil when the list no longer holds the
    /// rows the person dragged between, or would show no row for what they dragged: a line at the end is one nobody
    /// could drag back.
    static func moving(
        _ views: [JSONValue], expectedIDs: [String], from offsets: IndexSet, to destination: Int,
        listed: (ProjectItem) -> Bool = { _ in true }
    ) -> [JSONValue]? {
        func rowIDs(_ views: [JSONValue]) -> [String] {
            rows(views.compactMap(\.projectItem).filter(listed)).map(\.id)
        }
        guard rowIDs(views) == expectedIDs, Set(expectedIDs).count == expectedIDs.count,
            (0...expectedIDs.count).contains(destination), !offsets.isEmpty,
            offsets.allSatisfy(expectedIDs.indices.contains)
        else { return nil }
        let ids = Set(offsets.map { expectedIDs[$0] })
        let moved = offsets.compactMap { offset in views.first { $0.stableID == expectedIDs[offset] } }
        var remaining = views.filter { !ids.contains($0.stableID) }
        guard moved.count == ids.count, remaining.count == views.count - ids.count else { return nil }
        let above = expectedIDs[..<destination].last { !ids.contains($0) }
        let below = expectedIDs[destination...].first { !ids.contains($0) }
        let index =
            if let above {
                remaining.firstIndex { $0.stableID == above }.map { $0 + 1 }
            } else {
                remaining.firstIndex { $0.stableID == below }
            }
        remaining.insert(contentsOf: moved, at: index ?? 0)
        return ids.isSubset(of: rowIDs(remaining)) ? remaining : nil
    }
}
