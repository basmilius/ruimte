import SwiftUI

/// What the sheet behind @, #, $ and / offers, as a plain list on the sheet: each heading above its rows, a row's
/// kind under its name, the nodes of a canvas indented under that canvas and the later chats of a design under that
/// design. The rows over the composer stay
/// `ChatSuggestionRows`.
struct ChatPickerList: View {
    @Bindable var model: ChatModel
    let choose: (ChatSuggestion) -> Void

    var body: some View {
        PageList {
            if model.searching && model.suggestions.isEmpty {
                MobileLoadingRow(String(localized: "Searching…")).pageListLoose()
            } else if model.suggestions.isEmpty {
                PageNote(text: model.searchProblem ?? String(localized: "No matches"))
            } else {
                ForEach(ChatPickerGroup.groups(model.suggestions)) { group in
                    PageGroup(title: group.title) {
                        if let note = group.note { Text(verbatim: note).fontWeight(.regular) }
                    } content: {
                        ForEach(group.items) { suggestion in
                            row(suggestion, depth: group.depth(suggestion))
                        }
                    }
                }
                if let problem = model.searchProblem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
        }
    }

    private func row(_ suggestion: ChatSuggestion, depth: Int) -> some View {
        Button {
            choose(suggestion)
        } label: {
            PageRow(title: suggestion.title, subtitle: Self.subtitle(suggestion), indented: depth > 0) {
                if let provider = suggestion.provider {
                    ProviderMark(provider: provider, size: 18)
                } else if suggestion.ruimte {
                    Image("RuimteMark").resizable().frame(width: 18, height: 18)
                        .foregroundStyle(MobileStyle.muted).accessibilityHidden(true)
                } else {
                    PageGlyph(icon: suggestion.icon, artwork: suggestion.artwork)
                }
            }
            .padding(.leading, depth > 1 ? 24 : 0)
        }
        .buttonStyle(.plain)
    }

    /// A view or node says what kind it is, as Chat, Canvas or Browser; anything else its own detail.
    static func subtitle(_ suggestion: ChatSuggestion) -> String? {
        // A file names its folder, since its own name is the title.
        if suggestion.kind == "@", suggestion.section == nil, suggestion.referable == nil,
            suggestion.detail.hasSuffix("/" + suggestion.title)
        {
            return String(suggestion.detail.dropLast(suggestion.title.count + 1))
        }
        guard let referable = suggestion.referable else { return suggestion.detail.isEmpty ? nil : suggestion.detail }
        if referable.group == .output { return referable.detail }
        return [ProjectKinds.label(referable.kind), referable.detail].compactMap { $0 }.joined(separator: " · ")
    }
}

/// A run of suggestions under one heading, in the order they came.
struct ChatPickerGroup: Identifiable {
    let title: String?
    var note: String?
    var indented = false
    var items: [ChatSuggestion] = []

    var id: String { "\(title ?? ""):\(items.first?.id ?? "")" }

    /// The heading stands for the canvas, so only a design among the rows adds a level of its own.
    func depth(_ suggestion: ChatSuggestion) -> Int {
        let designs = items.compactMap(\.referable).filter { $0.kind == "design" }
        return (indented ? 1 : 0) + (suggestion.referable.map { ChatReferables.depth($0, in: designs) } ?? 0)
    }

    static func groups(_ suggestions: [ChatSuggestion]) -> [ChatPickerGroup] {
        var groups: [ChatPickerGroup] = []
        for suggestion in suggestions {
            let heading = heading(suggestion)
            if let last = groups.last, last.title == heading.title, last.indented == heading.indented {
                groups[groups.count - 1].items.append(suggestion)
            } else {
                var group = heading
                group.items = [suggestion]
                groups.append(group)
            }
        }
        return groups
    }

    /// The canvas a node stands on heads it, indented; a view stands under its project, the current one said so.
    private static func heading(_ suggestion: ChatSuggestion) -> ChatPickerGroup {
        if let referable = suggestion.referable {
            if let canvas = referable.trail.last(where: { $0.kind == "canvas" }) {
                return ChatPickerGroup(title: canvas.name, indented: true)
            }
            if referable.group == .canvas {
                return ChatPickerGroup(title: ChatReferables.heading(.canvas), indented: true)
            }
            if let section = referable.section {
                return ChatPickerGroup(
                    title: section.name, note: section.current ? String(localized: "This project") : nil)
            }
            return ChatPickerGroup(title: ChatReferables.heading(referable.group))
        }
        if let section = suggestion.section { return ChatPickerGroup(title: section) }
        return ChatPickerGroup(title: suggestion.kind == "@" ? String(localized: "Files") : nil)
    }
}
