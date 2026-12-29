import SwiftUI

extension Binding {
    /// Whether the optional holds a value, for a sheet or alert that shows while it does; dismissing clears it.
    func isPresent<Wrapped>() -> Binding<Bool> where Value == Wrapped? {
        // SwiftUI calls both closures on the main actor.
        nonisolated(unsafe) let base = self

        return Binding<Bool>(get: { base.wrappedValue != nil }, set: { if !$0 { base.wrappedValue = nil } })
    }
}

/// The system's close mark, kept in the text color as iOS keeps it, since a sheet's tint is the accent.
struct CloseButton: View {
    let action: () -> Void

    var body: some View {
        Button(role: .close, action: action).tint(MobileStyle.text)
    }
}

struct MobileSheetSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .modifier(MobilePageSurface())
            .foregroundStyle(MobileStyle.text)
            .toggleStyle(SystemToggleStyle())
            // Sheets have their own surface instead of borrowing color from the view underneath.
            .presentationBackground(MobileStyle.surface)
            // A form sheet over the iPad's sidebar and content; an iPhone's sheet is the width of the screen anyway.
            .presentationSizing(.form)
            // A sheet over the iPad's sidebar pushes in itself, not in the content under it.
            .environment(\.inSidebar, false)
            .environment(\.sidebarRouter, nil)
    }
}

extension View {
    func mobileSheet<Content: View>(
        isPresented: Binding<Bool>, onDismiss: (() -> Void)? = nil,
        @ViewBuilder content: @escaping () -> Content
    ) -> some View {
        sheet(isPresented: isPresented, onDismiss: onDismiss) { content().modifier(MobileSheetSurface()) }
    }

    func mobileSheet<Item: Identifiable, Content: View>(
        item: Binding<Item?>, onDismiss: (() -> Void)? = nil,
        @ViewBuilder content: @escaping (Item) -> Content
    ) -> some View {
        sheet(item: item, onDismiss: onDismiss) { content($0).modifier(MobileSheetSurface()) }
    }
}

/// Asks a person before a command from the project file runs, with the whole command shown.
struct ProjectCommandApprovalSheet<Commands: View>: View {
    let intro: LocalizedStringKey
    let confirm: LocalizedStringKey
    var enabled = true
    let cancel: () -> Void
    let approve: () -> Void
    @ViewBuilder let commands: Commands

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                    Text(intro)
                        .font(.subheadline)
                        .foregroundStyle(MobileStyle.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    commands
                    VStack(spacing: MobileSpacing.small) {
                        Button(confirm, action: approve)
                            .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                            .disabled(!enabled)
                        Button("Cancel", action: cancel)
                            .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                    }
                    .padding(.top, MobileSpacing.xSmall)
                }
                .padding(.horizontal, MobileSpacing.large)
                .padding(.bottom, MobileSpacing.large)
            }
            .navigationTitle("Run a command from the project file?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton(action: cancel) }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
