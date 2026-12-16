import SwiftUI

/// Where a machine comes from: a machine is reached only through the account it is on, and only the machine itself
/// puts it there. The sheet looks for it while it is open and closes once it arrived.
struct AddMachineSheet: View {
    let runtime: AppRuntime
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("Open Ruimte on the Mac and sign in with this account. It shows up here by itself.")
                        .font(.callout).foregroundStyle(MobileStyle.muted)
                        .padding(.horizontal, PageMetrics.margin)
                        .padding(.bottom, MobileSpacing.medium)
                    AddMachineSteps().padding(.horizontal, MobileSpacing.large)
                    PageSection(title: String(localized: "Waiting for"), topSpace: 24) { EmptyView() }
                    HStack(spacing: MobileSpacing.medium) {
                        Spinner(size: 16).foregroundStyle(MobileStyle.statusRunning)
                            .frame(width: PageMetrics.glyph)
                        Text("Looking for new machines").font(.callout)
                    }
                    .padding(.horizontal, PageMetrics.margin)
                    .frame(minHeight: PageMetrics.compactRow)
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: 480, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, MobileSpacing.small)
            }
            .scrollBounceBehavior(.basedOnSize)
            .safeAreaInset(edge: .bottom) {
                Button("Done") { dismiss() }
                    .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                    .frame(maxWidth: 480)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 12)
            }
            .navigationTitle("Add a machine")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(role: .close) { dismiss() } }
            }
            .task { await look() }
        }
    }

    /// The account says nothing when a machine joins it, so the list is read again until one more is on it.
    private func look() async {
        let known = runtime.machines.count
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            await runtime.refreshMachines()
            if runtime.machines.count > known {
                dismiss()
                return
            }
        }
    }
}

/// How a machine puts itself on the account, in a dashed box: the Mac app's Account settings, or the CLI elsewhere.
struct AddMachineSteps: View {
    @ScaledMetric(relativeTo: .callout) private var iconSize = 30

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            step("monitor", "In Ruimte on the Mac, open Settings and sign in under Account.")
            step("terminal", "On a machine without the app, run `npx ruimte login`.")
        }
        .padding(MobileSpacing.large)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(
            RoundedRectangle(cornerRadius: MobileMetrics.cardRadius)
                .strokeBorder(MobileStyle.hairline, style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        )
    }

    private func step(_ icon: String, _ text: LocalizedStringKey) -> some View {
        HStack(spacing: 14) {
            Image(lucide: icon, size: 15)
                .frame(width: iconSize, height: iconSize)
                .background(MobileStyle.fill, in: .circle)
                .accessibilityHidden(true)
            Text(text).font(.callout)
        }
    }
}
