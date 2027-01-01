import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

extension DeviceInfo: Identifiable {
    public var id: String { "\(backendId):\(deviceId)" }

    var active: Bool { kind == .simulator && state == .booted }

    var glyph: String { name.localizedCaseInsensitiveContains("ipad") ? "tablet" : "smartphone" }
    var booted: Bool { state == .booted }

    var displayRuntime: String {
        guard platform == .ios, runtime.lowercased().hasPrefix("ios ") else { return runtime }
        return String(runtime.dropFirst(4))
    }

    var stateText: String {
        switch reason {
        case "unauthorized": return String(localized: "Allow USB debugging on the device")
        case "offline": return String(localized: "Offline")
        default: break
        }
        if kind == .physical {
            switch state {
            case .booted: return platform == .android ? String(localized: "Connected") : String(localized: "Paired")
            case .shutdown: return String(localized: "Unavailable")
            case .transitioning: return String(localized: "Connecting")
            }
        }
        switch state {
        case .booted: return String(localized: "Running")
        case .shutdown: return String(localized: "Stopped")
        case .transitioning: return String(localized: "Changing state")
        }
    }

    /// Whether a person has something to do on the device itself before it works, which a retry follows up.
    var waitsOnPerson: Bool { reason != nil }
}

/// The devices of a machine in the groups of the desktop's devices panel: what runs first, then per platform and kind.
struct MachineDeviceGroup: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let active: Bool
    var devices: [DeviceInfo]

    static func groups(_ devices: [DeviceInfo]) -> [MachineDeviceGroup] {
        var groups: [MachineDeviceGroup] = []
        for device in devices {
            let key = "\(device.active ? "active" : "available"):\(device.platform.rawValue):\(device.kind.rawValue)"
            if let index = groups.firstIndex(where: { $0.id == key }) {
                groups[index].devices.append(device)
            } else {
                groups.append(
                    MachineDeviceGroup(id: key, title: title(device), active: device.active, devices: [device]))
            }
        }
        return groups.filter(\.active) + groups.filter { !$0.active }
    }

    private static func title(_ device: DeviceInfo) -> String {
        let ios = device.platform == .ios
        if device.active {
            return ios ? String(localized: "Running iOS simulators") : String(localized: "Running Android emulators")
        }
        if device.kind == .physical {
            return ios ? String(localized: "iOS devices") : String(localized: "Android devices")
        }
        return ios ? String(localized: "iOS simulators") : String(localized: "Android emulators")
    }
}

/// The devices of one machine while a page shows them: read with `device.list` and again when the machine says with
/// `device.changed`, or every three seconds on a machine from before `device.watch`, and started or shut down with
/// `device.boot` and `device.shutdown`.
@MainActor @Observable
final class MachineDevices {
    private(set) var devices: [DeviceInfo] = []
    private(set) var notes: [String] = []
    private(set) var loaded = false
    private(set) var loading = false
    /// The machine turned browser and device streaming off, which closes every device request.
    private(set) var streamingOff = false
    private(set) var problem: String?
    private(set) var changing: [String: WireRequest] = [:]
    @ObservationIgnored let client: any MachineRequesting
    @ObservationIgnored private let platform: () -> String?
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private lazy var live = LiveResource(
        client: client, events: [.reread(.deviceChanged)], watch: .area(.deviceWatch, gated: true), poll: { 3_000 },
        read: { [weak self] in await self?.load() })

    /// `platform` is the machine's own, for the line that says iOS needs a Mac instead of asking for Xcode.
    init(client: any MachineRequesting, platform: @escaping () -> String? = { nil }) {
        self.client = client
        self.platform = platform
    }

    var groups: [MachineDeviceGroup] { MachineDeviceGroup.groups(devices) }
    var runningCount: Int { devices.filter(\.booted).count }

    func device(_ id: String) -> DeviceInfo? { devices.first { $0.id == id } }

    func load() async {
        reads += 1
        let attempt = reads
        loading = !loaded
        defer { if attempt == reads { loading = false } }
        do {
            let result = try await client.request(.deviceList).decoded(as: DeviceListResult.self)
            guard attempt == reads else { return }
            devices = result.devices
            notes = Self.notes(result.unavailable ?? [], platform: platform())
            streamingOff = false
            problem = nil
            loaded = true
        } catch {
            guard attempt == reads, !(error is CancellationError) else { return }
            if error.machineCode == .streamingDisabled {
                streamingOff = true
                devices = []
                problem = nil
            } else {
                problem = error.localizedDescription
            }
            loaded = true
        }
    }

    func watch() async { await live.run() }

    func boot(_ device: DeviceInfo) async { await control(device, action: .deviceBoot) }
    func shutdown(_ device: DeviceInfo) async { await control(device, action: .deviceShutdown) }

    func erase(_ device: DeviceInfo) async {
        guard DeviceTools.canErase(device), changing[device.id] == nil else { return }
        changing[device.id] = .deviceAction
        defer { changing[device.id] = nil }
        do {
            try await DeviceTools.erase(device, client: client)
            await load()
        } catch {
            // A list that loads takes the last problem away, and this one has to stay in sight.
            await load()
            problem = String(localized: "Could not erase \(device.name). \(error.localizedDescription)")
        }
    }

    private func control(_ device: DeviceInfo, action: WireRequest) async {
        guard changing[device.id] == nil else { return }
        changing[device.id] = action
        defer { changing[device.id] = nil }
        do {
            let updated = try await client.request(action, payload: .object(DeviceView.target(device)))
                .decoded(as: DeviceInfo.self)
            if let index = devices.firstIndex(where: { $0.id == updated.id }) {
                devices[index] = updated
            }
            problem = nil
        } catch {
            problem =
                action == .deviceBoot
                ? String(localized: "Could not start \(device.name). \(error.localizedDescription)")
                : String(localized: "Could not shut down \(device.name). \(error.localizedDescription)")
        }
    }

    /// Away from macOS a missing Xcode is nothing to install, so the iOS lines give way to one that says iOS needs a Mac.
    static func notes(_ unavailable: [DeviceUnavailable], platform: String?) -> [String] {
        let notMac = platform != nil && platform != "darwin"
        var notes: [String] = []
        for entry in unavailable where !(notMac && entry.platform == .ios) {
            let note: String
            switch entry.code {
            case "adb-unavailable":
                note = String(localized: "Install the Android SDK to use Android emulators and devices.")
            case "simctl-unavailable", "devicectl-unavailable":
                note = String(localized: "Install Xcode to use iOS simulators and iPhones.")
            default: note = entry.message
            }
            if !notes.contains(note) { notes.append(note) }
        }
        if notMac { notes.append(String(localized: "iOS simulators need a Mac.")) }
        return notes
    }
}
