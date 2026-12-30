import SwiftUI

/// Folds a part of a composer away and back. It stays in place meanwhile, since a menu or question it has up would go
/// with it and a field that is gone takes no focus.
struct ComposerFold: ViewModifier {
    let open: Bool
    @State private var shown: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(open: Bool) {
        self.open = open
        _shown = State(initialValue: open)
    }

    func body(content: Content) -> some View {
        ComposerFoldLayout(open: shown) { content }
            // Open, it leaves the shadow of the glass and a row that scrolls to the edge alone.
            .clipShape(Rectangle().inset(by: shown ? -40 : 0))
            .opacity(shown ? 1 : 0)
            .allowsHitTesting(open)
            .accessibilityHidden(!open)
            // A transaction of its own, so all that stands around it moves along.
            .onChange(of: open) { _, open in
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { shown = open }
            }
    }
}

/// Fades a row of a composer whose host moves by itself, as the one of a chat does (`ChatTimelineController`).
struct ComposerHostedFold: ViewModifier {
    let open: Bool
    /// Whether the row stands over the field, so it goes without sliding across it.
    var standsOver = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        ComposerFoldLayout(open: open, standsOver: standsOver) { content }
            .opacity(open ? 1 : 0)
            .animation(reduceMotion ? nil : .smooth(duration: 0.2), value: open)
            .allowsHitTesting(open)
            .accessibilityHidden(!open)
    }
}

/// All of its content or no room at all, and nothing between. An animated height lays out everything around it again on
/// every frame; this lays it out once, and what is drawn slides to its new place.
private struct ComposerFoldLayout: Layout {
    let open: Bool
    var standsOver = false

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let size = subviews.first?.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)) ?? .zero
        return CGSize(width: size.width, height: open ? size.height : 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(
            at: CGPoint(x: bounds.minX, y: standsOver ? bounds.maxY : bounds.minY),
            anchor: standsOver ? .bottomLeading : .topLeading,
            proposal: ProposedViewSize(width: bounds.width, height: nil))
    }
}
