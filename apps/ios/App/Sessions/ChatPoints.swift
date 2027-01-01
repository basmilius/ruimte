import RuimteShared
import SwiftUI

/// A reply a person quotes from, whose points the sheet lists.
struct ChatQuoteRequest: Identifiable, Equatable {
    let itemID: String
    let text: String
    var id: String { itemID }
}

/// The parts of a reply a person can answer one by one: its paragraphs, headings and list items, as they read.
enum ChatPoints {
    static func of(_ markdown: String) -> [String] { points(MarkdownBlock.parse(markdown)) }

    private static func points(_ blocks: [MarkdownBlock]) -> [String] {
        blocks.flatMap { block -> [String] in
            switch block.kind {
            case .paragraph, .heading: return [words(block.text)]
            case .code: return [block.text.trimmingCharacters(in: .newlines)]
            // An item's own words and what hangs under it are answered apart.
            case .list, .quote: return points(block.children)
            case .table: return block.rows.map { words($0.joined(separator: ", ")) }
            case .rule: return []
            }
        }
        .filter { !$0.isEmpty }
    }

    private static func words(_ text: String) -> String { ChatThought.stripMarkdown(text) }
}

/// Picks the points of a reply to answer, each of which becomes a question in the message.
struct ChatQuoteSheet: View {
    let request: ChatQuoteRequest
    let add: ([String]) -> Void
    @State private var chosen: Set<Int> = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let points = ChatPoints.of(request.text)
        NavigationStack {
            List(Array(points.enumerated()), id: \.offset) { index, point in
                let picked = chosen.contains(index)
                Button {
                    if picked { chosen.remove(index) } else { chosen.insert(index) }
                } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Image(lucide: picked ? "circle-check" : "circle", size: 20)
                            .foregroundStyle(picked ? MobileStyle.accent : MobileStyle.muted)
                            .centeredOnFirstLine(of: .callout)
                        Text(verbatim: point).font(.callout).lineLimit(6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.vertical, 6).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(picked ? .isSelected : [])
                .listRowBackground(Color.clear)
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .navigationTitle("Reply per point")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { CloseButton { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Quote") {
                        add(chosen.sorted().map { points[$0] })
                        dismiss()
                    }
                    .disabled(chosen.isEmpty)
                }
            }
        }
        .onAppear { if points.count == 1 { chosen = [0] } }
    }
}
