import SwiftUI

/// A page a list in the iPad's sidebar opened beside itself, where the iPhone pushes it over that list.
struct BesidePage: Hashable {
    /// What the list opened, which marks its row while the page stands.
    let id: AnyHashable
    let content: @MainActor () -> AnyView

    init(id: some Hashable, @ViewBuilder content: @escaping @MainActor () -> some View) {
        self.id = AnyHashable(id)
        self.content = { AnyView(content()) }
    }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// Whether a page stands in the iPad's sidebar with the content beside it. A trait on the column, because a page pushed in
/// a column of a split view takes the environment of the split view and not that of its own stack.
struct SidebarTrait: UITraitDefinition {
    static let defaultValue = false
}

private struct SidebarKey: UITraitBridgedEnvironmentKey {
    static let defaultValue = false

    static func read(from traits: UITraitCollection) -> Bool { traits[SidebarTrait.self] }
    static func write(to traits: inout any UIMutableTraits, value: Bool) { traits[SidebarTrait.self] = value }
}

/// Behind the split view, to mark the column of its sidebar. Not in that column, where SwiftUI puts it on the first page,
/// which is off screen under a pushed one. In a window with one column that column holds the content too, so nothing is
/// marked there.
struct SidebarMark: UIViewControllerRepresentable {
    let marks: Bool

    func makeUIViewController(context: Context) -> Marker { Marker() }

    func updateUIViewController(_ controller: Marker, context: Context) {
        controller.marks = marks
        controller.mark()
        controller.view.setNeedsLayout()
    }

    final class Marker: UIViewController {
        var marks = false

        override func viewIsAppearing(_ animated: Bool) {
            super.viewIsAppearing(animated)
            mark()
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            mark()
        }

        func mark() {
            let split = parent?.children.lazy.compactMap { $0 as? UISplitViewController }.first
            guard let column = split?.viewController(for: .primary),
                column.traitCollection[SidebarTrait.self] != marks
            else { return }
            column.traitOverrides[SidebarTrait.self] = marks
        }
    }
}

extension EnvironmentValues {
    var inSidebar: Bool {
        get { self[SidebarKey.self] }
        set { self[SidebarKey.self] = newValue }
    }

    /// The router of the iPad's window, nil on an iPhone and in a sheet, which push in their own stack.
    @Entry var sidebarRouter: PadRouter?
}

extension View {
    /// What a row opens: pushed on an iPhone, and beside the list in the iPad's sidebar. `beside` leaves out what is a
    /// list itself, such as a folder, which the sidebar pushes too.
    func contentDestination<Item: Hashable, Page: View>(
        item: Binding<Item?>, beside: @escaping (Item) -> Bool = { _ in true },
        @ViewBuilder page: @escaping (Item) -> Page
    ) -> some View {
        modifier(ContentDestination(item: item, beside: beside, page: page))
    }

    /// Marks a row while what it opened stands beside the list. `outset` is the margin a system list keeps around it.
    func markedBeside(_ id: some Hashable, outset: CGFloat = 0) -> some View {
        modifier(MarkedBeside(id: AnyHashable(id), outset: outset))
    }
}

private struct ContentDestination<Item: Hashable, Page: View>: ViewModifier {
    @Binding var item: Item?
    let beside: (Item) -> Bool
    let page: (Item) -> Page
    @Environment(\.sidebarRouter) private var router
    @Environment(\.inSidebar) private var inSidebar
    @Environment(\.movedOn) private var movedOn
    @State private var pushed: Item?

    func body(content: Content) -> some View {
        destination(content)
            // Only a row a person presses sets it once the page stands.
            .onChange(of: item) { _, item in
                if item != nil { movedOn() }
            }
    }

    @ViewBuilder private func destination(_ content: Content) -> some View {
        if let router {
            // Decided when it opens, so a page that is pushed already stays when the window grows or shrinks.
            content
                .navigationDestination(item: $pushed) { over($0) }
                .onChange(of: item, initial: true) { _, item in
                    guard let item, beside(item), inSidebar || router.showsSidebarAlone else {
                        pushed = item
                        return
                    }
                    self.item = nil
                    router.open(BesidePage(id: item) { page(item) })
                }
                .onChange(of: pushed) { _, pushed in
                    if pushed == nil { item = nil }
                }
        } else {
            content.navigationDestination(item: $item) { over($0) }
        }
    }

    /// Beside the sidebar the content puts the button on the page itself.
    private func over(_ item: Item) -> some View { page(item).toolbar { NeedsYouToolbarItem() } }
}

private struct MarkedBeside: ViewModifier {
    let id: AnyHashable
    let outset: CGFloat
    @Environment(\.sidebarRouter) private var router
    @Environment(\.inSidebar) private var inSidebar

    func body(content: Content) -> some View {
        let shown = inSidebar && router?.shows(id) == true
        content
            .background {
                if shown {
                    RoundedRectangle(cornerRadius: 12).fill(MobileStyle.fill)
                        .padding(.horizontal, MobileSpacing.small - outset)
                        .padding(.vertical, outset > 0 ? -MobileSpacing.xSmall : 0)
                }
            }
            .accessibilityAddTraits(shown ? .isSelected : [])
    }
}
