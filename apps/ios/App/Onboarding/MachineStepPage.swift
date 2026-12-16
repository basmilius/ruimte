import RuimtePulsar
import RuimteShared
import SwiftUI

/// The step after the sign-in: a machine puts itself on the account, so the page only explains how and lists the
/// machines it found while it shows. Continue goes on to notifications, or home while no machine is there yet.
struct MachineStepPage: View {
    let runtime: AppRuntime
    let onboarding: Onboarding

    var body: some View {
        NavigationStack {
            PageList {
                VStack(alignment: .leading, spacing: MobileSpacing.small) {
                    AddMachineSteps().padding(.bottom, MobileSpacing.large)
                    Text("Open Ruimte on your Mac")
                        .font(.title2.weight(.bold))
                        .accessibilityAddTraits(.isHeader)
                    Text("Sign in there with the same account. The Mac puts itself on your account and shows up here.")
                        .font(.body)
                        .foregroundStyle(MobileStyle.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, PageMetrics.margin)
                .padding(.top, MobileSpacing.small)
                .pageListLoose()
                PageGroup(String(localized: "Found"), topSpace: 28) {
                    if runtime.machines.isEmpty {
                        PageRow(title: String(localized: "Looking for new machines")) {
                            Spinner(size: 16).foregroundStyle(MobileStyle.statusRunning)
                                .frame(width: PageMetrics.glyph)
                        }
                    }
                    ForEach(runtime.machines, id: \.id) { machine in
                        row(machine)
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button("Continue", action: onboarding.finishMachineStep)
                    .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                    .frame(maxWidth: 480)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 8)
                    .accessibilityIdentifier("onboarding.machine.continue")
            }
            .navigationTitle("Add a machine")
            .navigationBarTitleDisplayMode(.inline)
        }
        .task { await look() }
        .accessibilityIdentifier("onboarding.machine")
    }

    private func row(_ machine: Machine) -> some View {
        let online = runtime.session(for: machine).connected
        return PageRow(title: machine.name, subtitle: seen(machine)) {
            PageGlyph(icon: machine.icon?.value ?? "laptop")
        } trailing: {
            HStack(spacing: 6) {
                Circle().fill(online ? MobileStyle.positive : MobileStyle.faint).frame(width: 7, height: 7)
                Text(online ? String(localized: "Online") : String(localized: "Offline"))
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func seen(_ machine: Machine) -> String? {
        guard let lastSeenAt = machine.lastSeenAt else { return nil }
        let date = Date(timeIntervalSince1970: Double(lastSeenAt) / 1000)
        guard Date.now.timeIntervalSince(date) >= 60 else { return String(localized: "Just now") }
        return Format.moment(date)
    }

    /// The account says nothing when a machine joins it, so the list is read again while the page shows.
    private func look() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            await runtime.refreshMachines()
        }
    }
}
