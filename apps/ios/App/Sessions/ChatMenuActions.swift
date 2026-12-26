import Foundation
import RuimtePulsar
import RuimteTransport

enum ChatRename {
    /// The project's views with the chat renamed, as a person names it: a chat view by its name, a chat node by its
    /// title. Nil when the project holds no chat by that id or the name is empty.
    static func renamed(_ views: [JSONValue], chatID: String, to name: String) -> [JSONValue]? {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        var found = false
        let next = views.map { view -> JSONValue in
            if view.text("kind") == "chat" && view.stableID == chatID {
                found = true
                return view.setting("name", .string(name)).setting("titleSource", .string("user"))
            }
            let nodes = view.list("nodes")
            guard nodes.contains(where: { $0.stableID == chatID && $0.text("kind") == "chat" }) else { return view }
            found = true
            return view.setting(
                "nodes",
                .array(
                    nodes.map {
                        $0.stableID == chatID
                            ? $0.setting("title", .string(name)).setting("titleSource", .string("user")) : $0
                    }))
        }
        return found ? next : nil
    }
}

extension ChatModel {
    /// Puts text in the draft for the person to send, after what they already wrote, as the desktop's plan panel
    /// offers a plan's results.
    func offerDraft(_ text: String) {
        let current = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        draft = current.isEmpty ? text : draft + "\n\n" + text
        composition.selection = NSRange(location: (draft as NSString).length, length: 0)
    }
}
