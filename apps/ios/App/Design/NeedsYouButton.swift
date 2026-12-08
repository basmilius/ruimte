import SwiftUI

/// What waits on a person anywhere, and how the sheet that answers it opens. The home puts it in the environment so
/// every pushed page shows the same amber button without passing it along.
@MainActor @Observable
final class NeedsYouPresenter {
    /// How many requests wait, across every machine.
    var count = 0
    var presented = false
    /// The node a pushed page shows, left out of the count so a chat does not point at its own question.
    var shownNodeID: String?
    var countsShown: (String) -> Int = { _ in 0 }

    /// The count a page with `nodeID` on screen shows beside its title.
    func elsewhere(than nodeID: String?) -> Int {
        guard let nodeID else { return count }
        return max(0, count - countsShown(nodeID))
    }

    func present() {
        presented = true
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

    var body: some ToolbarContent {
        if let needsYou, needsYou.elsewhere(than: nodeID) > 0 {
            ToolbarItem(id: "needsYou", placement: .topBarTrailing) {
                NeedsYouButton(count: needsYou.elsewhere(than: nodeID), open: needsYou.present)
            }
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
