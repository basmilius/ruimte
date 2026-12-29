import SwiftUI

/// What waits on a person anywhere, and how the sheet that answers it opens. The home puts it in the environment so
/// every pushed page shows the same amber button without passing it along.
struct NeedsYouPresenter {
    /// The nodes that wait, across every machine. Read inside a view's body, so the button follows them.
    let waiting: @MainActor () -> [String]
    let present: @MainActor () -> Void
    /// On an iPad, Needs you as a popover under the button, which leaves the page undimmed; nil for the sheet.
    var popover: (@MainActor () -> AnyView)?
    /// Whether the popover shows, held by the home so it stays up while the page under it changes.
    var popoverShown: Binding<Bool>?

    /// The count a page with `nodeID` on screen shows: a chat does not point at its own question.
    @MainActor func elsewhere(than nodeID: String?) -> Int {
        waiting().filter { $0 != nodeID }.count
    }
}

extension EnvironmentValues {
    @Entry var needsYou: NeedsYouPresenter?
}

/// The amber button at the top right of every pushed page while something elsewhere waits. It opens Needs you, where
/// a person answers without leaving the page.
struct NeedsYouToolbarItem: ToolbarContent {
    /// The node the page shows, whose own requests the page answers itself.
    var nodeID: String?
    @Environment(\.needsYou) private var needsYou
    @Environment(\.inSidebar) private var inSidebar

    var body: some ToolbarContent {
        // Beside the iPad's sidebar the content has the button.
        if !inSidebar, let needsYou, needsYou.elsewhere(than: nodeID) > 0 {
            ToolbarItem(id: "needsYou", placement: .topBarTrailing) {
                if let popover = needsYou.popover, let shown = needsYou.popoverShown {
                    NeedsYouPopoverButton(count: needsYou.elsewhere(than: nodeID), shown: shown, content: popover)
                } else {
                    NeedsYouButton(count: needsYou.elsewhere(than: nodeID), open: needsYou.present)
                }
            }
        }
    }
}

private struct NeedsYouPopoverButton: View {
    let count: Int
    @Binding var shown: Bool
    let content: @MainActor () -> AnyView

    var body: some View {
        NeedsYouButton(count: count) { shown = true }
            .popover(isPresented: $shown, arrowEdge: .top) {
                content().frame(width: 400).frame(maxHeight: 680)
                    .presentationBackground(MobileStyle.panel)
            }
    }
}

struct NeedsYouButton: View {
    let count: Int
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 6) {
                LucideIcon(name: "hand", size: 16)
                Text(count, format: .number).font(.subheadline.weight(.semibold))
            }
            .foregroundStyle(MobileStyle.statusNeedsYou)
        }
        .accessibilityLabel(Text("Needs you"))
        .accessibilityValue(Text(count, format: .number))
        .accessibilityIdentifier("needsYou.open")
    }
}
