import SwiftUI

/// Folds a part of a composer away and back. It stays in place meanwhile, since a menu or question it has up would go
/// with it and a field that is gone takes no focus.
struct ComposerFold: ViewModifier {
    let open: Bool
    @State private var shown: Bool
    @State private var height: CGFloat?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(open: Bool) {
        self.open = open
        _shown = State(initialValue: open)
    }

    func body(content: Content) -> some View {
        content
            .fixedSize(horizontal: false, vertical: true)
            .onGeometryChange(for: CGFloat.self) {
                $0.size.height
            } action: {
                height = $0
            }
            // From one number to another, since a height that is nil on one side jumps.
            .frame(height: shown ? height : 0, alignment: .top)
            // Open, it leaves the shadow of the glass and a row that scrolls to the edge alone.
            .clipShape(Rectangle().inset(by: shown ? -40 : 0))
            .opacity(shown ? 1 : 0)
            .allowsHitTesting(open)
            .accessibilityHidden(!open)
            // A composer in the dock of a chat reaches its host as a new root view, which drops the transaction.
            .onChange(of: open) { _, open in
                withAnimation(reduceMotion ? nil : .smooth(duration: 0.3)) { shown = open }
            }
    }
}
