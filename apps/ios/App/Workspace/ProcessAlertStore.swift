import Observation
import RuimtePulsar
import RuimteTransport

/// The process warnings of one machine, which it pushes to every client whether or not it watches processes.
@MainActor @Observable
final class ProcessAlertStore {
    /// The nodes a warning is about.
    private(set) var nodes: Set<String> = []
    /// By node, since when a turn works without a word, in epoch milliseconds.
    private(set) var silentSince: [String: Double] = [:]
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.processesAlerts, as: ProcessesAlerts.self) { [weak self] in self?.receive($0.alerts) }],
        read: { [weak self] in
            guard let self,
                let list = try? await client.request(.processesListAlerts).decoded(as: ProcessesAlerts.self)
            else { return }
            receive(list.alerts)
        })

    init(client: any MachineRequesting) { self.client = client }

    func start() { live.start() }

    func stop() {
        live.stop()
        receive([])
    }

    private func receive(_ alerts: [ProcessAlert]) {
        let warned = Set(alerts.compactMap(\.nodeId))
        if nodes != warned { nodes = warned }
        let silent = Dictionary(
            alerts.filter { $0.kind == .silent }.compactMap { alert in alert.nodeId.map { ($0, alert.since) } },
            uniquingKeysWith: min)
        if silentSince != silent { silentSince = silent }
    }
}
