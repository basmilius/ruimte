import SwiftUI

/// What the sheet behind @, #, $ and / offers, as a plain list on the sheet: each heading above its rows, a row's
/// kind under its name, and the nodes of a canvas indented under that canvas. The rows over the composer stay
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
                            row(suggestion, indented: group.indented)
                        }
                    }
                }
                if let problem = model.searchProblem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
        }
    }

    private func row(_ suggestion: ChatSuggestion, indented: Bool) -> some View {
        Button {
            choose(suggestion)
        } label: {
            PageRow(title: suggestion.title, subtitle: Self.subtitle(suggestion), indented: indented) {
                if let provider = suggestion.provider {
                    ChatProviderMark(provider: provider, size: 18).foregroundStyle(MobileStyle.muted)
                } else if suggestion.ruimte {
                    Image("RuimteMark").resizable().frame(width: 18, height: 18)
                        .foregroundStyle(MobileStyle.muted).accessibilityHidden(true)
                } else {
                    PageGlyph(icon: suggestion.icon, artwork: suggestion.artwork)
                }
            }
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
            if let canvas = referable.trail.last, canvas.kind == "canvas" {
                return ChatPickerGroup(title: canvas.name, indented: true)
            }
            if referable.group == .canvas {
                return ChatPickerGroup(title: String(localized: "On this canvas"), indented: true)
            }
            if let section = referable.section {
                return ChatPickerGroup(
                    title: section.name, note: section.current ? String(localized: "This project") : nil)
            }
            return ChatPickerGroup(title: String(localized: "Views"))
        }
        if let section = suggestion.section { return ChatPickerGroup(title: section) }
        return ChatPickerGroup(title: suggestion.kind == "@" ? String(localized: "Files") : nil)
    }
}
