import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// Searchable message index shown as a popover on iPad and a sheet on iPhone.
struct ChatMessageIndex: View {
    let marks: [ChatMessageMark]
    let onScreen: Set<String>
    /// Where the page before starts; nil once the whole conversation is here.
    let olderCursor: String?
    let presentation: ChatPresentation
    let loadOlder: () -> Void
    let jump: (String) -> Void
    let fork: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    /// The first message before the page before went in, which the list goes back to once it has.
    @State private var firstBeforeOlder: String?

    private var shown: [ChatMessageMark] {
        query.isEmpty ? marks : marks.filter { $0.text.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { reader in
                List {
                    if let olderCursor, query.isEmpty {
                        MobileLoadingRow(String(localized: "Loading earlier messages"))
                            .frame(maxWidth: .infinity)
                            .listRowSeparator(.hidden)
                            .onAppear {
                                firstBeforeOlder = marks.first?.id
                                loadOlder()
                            }
                            // A new cursor is a new row, so a row still in view after a page asks for the next one.
                            .id(olderCursor)
                    }
                    ForEach(shown) { mark in
                        row(mark)
                    }
                }
                .listStyle(.plain)
                .overlay {
                    if !query.isEmpty && shown.isEmpty {
                        ContentUnavailableView.search(for: query)
                    }
                }
                .onAppear {
                    if let first = marks.last(where: { onScreen.contains($0.id) }) ?? marks.last {
                        reader.scrollTo(first.id, anchor: .center)
                    }
                }
                .onChange(of: marks.first?.id) {
                    guard let first = firstBeforeOlder else { return }
                    firstBeforeOlder = nil
                    reader.scrollTo(first, anchor: .top)
                }
            }
            .searchable(
                text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Find a message"
            )
            .navigationTitle("Messages")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(role: .close) { dismiss() } }
            }
        }
        .frame(idealWidth: 400, idealHeight: 560)
    }

    private func row(_ mark: ChatMessageMark) -> some View {
        let visible = onScreen.contains(mark.id)
        return Button {
            jump(mark.id)
            dismiss()
        } label: {
            // Who wrote it and when under the first line, as the design lists messages; the dot marks the ones on
            // screen.
            let time = Format.clock(Date(timeIntervalSince1970: mark.createdAt / 1000))
            let who = mark.kind == .wake ? String(localized: "Woken") : String(localized: "You")
            PageRow(title: mark.text.isEmpty ? String(localized: "Message") : mark.text, subtitle: "\(who) · \(time)") {
                PageGlyph(icon: mark.kind == .wake ? "alarm-clock" : "user")
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if visible {
                        Circle().fill(MobileStyle.accent).frame(width: 6, height: 6).accessibilityHidden(true)
                    }
                    PageChevron()
                }
            }
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets())
        .id(mark.id)
        .accessibilityValue(visible ? "On screen" : "")
        .accessibilityHint("Jumps to this message")
        .contextMenu {
            if !mark.text.isEmpty && mark.kind == .person {
                Button(String(localized: "Copy message"), lucideIcon: "copy") {
                    UIPasteboard.general.string = mark.text
                }
            }
            if presentation.forkable, let turnID = mark.turnID {
                let refusal = presentation.forkRefusal(turnID: turnID)
                Button {
                    fork(turnID)
                } label: {
                    Label(String(localized: "Fork from here"), lucideIcon: "git-fork")
                    if let refusal { Text(refusal) }
                }
                .disabled(refusal != nil)
            }
        }
        .swipeActions(edge: .trailing) {
            if presentation.forkable, let turnID = mark.turnID, presentation.forkRefusal(turnID: turnID) == nil {
                Button(String(localized: "Fork"), lucideIcon: "git-fork") { fork(turnID) }
                    .tint(MobileStyle.swipeAction)
            }
        }
    }
}
