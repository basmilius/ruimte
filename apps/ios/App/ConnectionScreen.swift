import RuimtePulsar
import SwiftUI
import UIKit

/// Whether this phone reaches each machine, and how. A test holds a link of its own, which closes with the page.
struct ConnectionScreen: View {
    @Bindable var runtime: AppRuntime
    @State private var probe = ConnectionProbe()
    @State private var sceneID = UUID().uuidString
    @Environment(\.scenePhase) private var phase

    var body: some View {
        PageList {
            PageNote(text: String(localized: "Test how this iPhone reaches each of your machines."))
            if runtime.account == nil {
                PageGroup {
                    SettingLink(title: String(localized: "Account")) {
                        AccountSettingsPage(runtime: runtime, closeSettings: nil)
                    } leading: {
                        PageGlyph(icon: "user")
                    }
                }
            } else {
                machines
            }
            PageGap(height: 10)
            PageGroup {
                SettingToggle(title: String(localized: "Require relay for this test"), isOn: $runtime.relayOnly)
                    .onChange(of: runtime.relayOnly) { _, _ in probe.reconnect(runtime: runtime) }
            }
            if !probe.history.isEmpty { checks }
            details
        }
        .navigationTitle("Connection diagnostics")
        .navigationBarTitleDisplayMode(.inline)
        .task { await runtime.start() }
        .onAppear { runtime.connections.setScene(sceneID, foreground: phase != .background) }
        .onChange(of: phase) { previous, current in
            if previous == .background && current != .background { probe.foregrounded() }
            runtime.connections.setScene(sceneID, foreground: current != .background)
        }
        .onChange(of: runtime.account?.id) { _, accountID in
            if accountID == nil { probe.disconnect() }
        }
        .onDisappear {
            probe.disconnect()
            runtime.relayOnly = false
            runtime.connections.setScene(sceneID, foreground: false)
        }
    }

    private var machines: some View {
        PageGroup(String(localized: "Machines")) {
            if runtime.machines.isEmpty {
                PageNote(text: String(localized: "No machines on this account."))
            }
            ForEach(runtime.machines, id: \.id) { machine in
                machineRow(machine)
                if probe.machine?.id == machine.id {
                    ForEach(probe.facts, id: \.title) { fact in
                        PageRow(title: fact.title) {
                            Color.clear.frame(width: PageMetrics.glyph, height: 1)
                        } trailing: {
                            Text(verbatim: fact.value).lineLimit(1).truncationMode(.middle)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private func machineRow(_ machine: Machine) -> some View {
        let tested = probe.machine?.id == machine.id
        let reachable = runtime.reachable(machine)
        return PageRow(
            title: machine.name, subtitle: subtitle(machine, tested: tested, reachable: reachable),
            positive: tested && probe.hello != nil ? probe.status : nil
        ) {
            PageGlyph(icon: "server")
        } trailing: {
            Button {
                if tested { probe.reconnect(runtime: runtime) } else { probe.connect(machine, runtime: runtime) }
            } label: {
                Text(tested ? String(localized: "Test again") : String(localized: "Test"))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(MobileStyle.text)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 32)
                    .background(MobileStyle.fill, in: .capsule)
                    .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            .disabled(!reachable)
            .opacity(reachable ? 1 : 0.45)
        }
    }

    private func subtitle(_ machine: Machine, tested: Bool, reachable: Bool) -> String {
        if tested { return probe.summary }
        return reachable
            ? String(localized: "Not tested yet") : String(localized: "Not reachable through your account")
    }

    private var checks: some View {
        Group {
            PageGroup(String(localized: "Recent checks")) {
                ForEach(probe.history) { check in
                    PageRow(title: check.text) {
                        EmptyView()
                    } trailing: {
                        Text(verbatim: check.time).monospacedDigit()
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            PageGap(height: 10)
            Button {
                UIPasteboard.general.string = probe.results
            } label: {
                PageRow(title: String(localized: "Copy results")) { PageGlyph(icon: "copy") }
            }
            .buttonStyle(.plain)
            .pageListLoose()
        }
    }

    @ViewBuilder private var details: some View {
        PageGroup(String(localized: "Details")) {
            PageRow(title: String(localized: "Protocol")) {
                EmptyView()
            } trailing: {
                Text(verbatim: String(WireConstants.protocolVersion))
            }
            if let publicKey = runtime.key?.publicKey {
                PageRow(title: String(localized: "Device key")) {
                    EmptyView()
                } trailing: {
                    Text(verbatim: publicKey).font(.footnote.monospaced()).lineLimit(1).truncationMode(.middle)
                        .frame(maxWidth: 150, alignment: .trailing)
                    Button {
                        UIPasteboard.general.string = publicKey
                    } label: {
                        LucideIcon(name: "copy", size: 14).frame(width: 36, height: 36)
                            .background(MobileStyle.fill, in: .circle)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("Copy device key"))
                }
            }
        }
        if runtime.key != nil {
            PageNote(text: String(localized: "Match this key in the machine's Apps with access list."))
        }
    }
}
