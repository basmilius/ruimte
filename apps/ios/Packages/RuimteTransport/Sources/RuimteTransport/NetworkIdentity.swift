import Network

/// Which network the phone is on. iOS also reports another path when only its quality or cost changed, often several
/// times while 5G wakes up, and an attempt under way is then on the right network already.
struct NetworkIdentity: Equatable {
    let reachable: Bool
    let interface: String?
    /// Tells one Wi-Fi network from the next. A mobile network has none that says anything.
    let gateways: [NWEndpoint]

    init(reachable: Bool, interface: String?, gateways: [NWEndpoint] = []) {
        self.reachable = reachable
        self.interface = interface
        self.gateways = gateways
    }

    init(_ path: NWPath) {
        let interface = path.availableInterfaces.first
        self.init(
            reachable: path.status == .satisfied, interface: interface?.name,
            gateways: interface?.type == .cellular ? [] : path.gateways)
    }
}
