import RuimteShared
import RuimteTransport
import SwiftUI

/// The session a page's client belongs to, for a page that was only handed the client.
struct MachineSessions {
    weak var runtime: AppRuntime?

    @MainActor func session(of client: any MachineRequesting) -> SharedMachineSession? {
        guard let runtime else { return nil }
        return runtime.machines.lazy.map(runtime.session(for:)).first { $0.rpc === client }
    }
}

extension EnvironmentValues {
    @Entry var machineSessions = MachineSessions()
}

/// The page a running launch answers on, as the browser opens it.
struct LaunchAddress: Hashable {
    let url: String
    /// What a row shows of it.
    var short: String { LaunchLogic.shortAddress(url) }

    init?(_ view: LaunchView) {
        guard view.live else { return nil }
        let told = (view.status?.url ?? view.launch.url).flatMap { $0.isEmpty ? nil : $0 }
        guard let url = ViewSettings.address(told ?? view.port.map { "localhost:\($0)" } ?? "") else { return nil }
        self.url = url
    }

    /// An address on the machine itself opens only through its ports, which an older machine does not answer.
    @MainActor func opens(on client: any MachineRequesting) -> Bool {
        guard let parsed = URL(string: url) else { return false }
        return !BrowserLoopback.isLoopback(parsed) || PortSite.available(on: client)
    }
}

/// A launch's address, which opens in the app's browser where this machine lets it.
struct LaunchAddressButton<Face: View>: View {
    let address: LaunchAddress
    let client: any MachineRequesting
    let open: (LaunchAddress) -> Void
    @ViewBuilder let face: Face

    var body: some View {
        if address.opens(on: client) {
            Button {
                open(address)
            } label: {
                face
            }
            .buttonStyle(.plain)
            .accessibilityHint(Text("Opens in the browser"))
            .contextMenu {
                Button(String(localized: "Copy address"), lucideIcon: "copy") {
                    UIPasteboard.general.string = address.url
                }
            }
        } else {
            face.textSelection(.enabled)
        }
    }
}

struct LaunchBrowserPage: View {
    let address: LaunchAddress
    let store: ProjectLaunches
    @Environment(\.machineSessions) private var sessions

    var body: some View {
        let session = sessions.session(of: store.client)
        BrowserPage(url: address.url, machineName: session?.machine.name) {
            guard let session, PortSite.available(on: store.client) else { return nil }
            return PortSite.of(client: store.client, machineID: session.machine.id, projectID: store.projectID)
        }
    }
}
