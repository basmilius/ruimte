import Foundation
import Observation
import RuimtePulsar
import RuimteTransport

/// The device a launch runs its app on, as far as its command says; every part may be missing.
struct LaunchDeviceTarget: Equatable {
    var platform: DevicePlatform?
    var id: String?
    var name: String?
}

/// Which device a launch's command runs its app on, as the desktop's `launches/device-target.ts` reads it, so Show
/// device appears on the same launches there and here.
enum LaunchDevice {
    /// Flutter's targets that are no phone: the browser and the desktop.
    private static let flutterNotADevice: Set<String> = ["chrome", "edge", "web-server", "macos", "windows", "linux"]

    /// Read from the tools that name one: Flutter, simctl, xcodebuild, Expo, React Native and adb. Nil for a command
    /// that runs on no device; an empty target for one that does without saying which.
    static func target(of command: String) -> LaunchDeviceTarget? {
        let words = words(of: command)
        let readers: [([String]) -> LaunchDeviceTarget?] = [flutter, simctl, xcodebuild, expo, reactNative, adb]
        for read in readers {
            if let target = read(words) { return target }
        }
        return nil
    }

    /// The device of this machine a target names: by its id, and else by its name, which a tool may also give where an
    /// id goes. Nil when the command names none of them, or none this machine has.
    static func match(_ target: LaunchDeviceTarget, in devices: [DeviceInfo]) -> DeviceInfo? {
        let candidates = devices.filter { target.platform == nil || $0.platform == target.platform }
        if let id = target.id, let device = candidates.first(where: { $0.deviceId == id }) { return device }
        guard let name = target.name ?? target.id else { return nil }
        return candidates.first { $0.name == name }
    }

    /// How a device view names the device, the way a person does.
    static func reference(_ device: DeviceInfo) -> StoredDeviceViewDevice {
        StoredDeviceViewDevice(platform: device.platform, kind: device.kind, name: device.name, runtime: device.runtime)
    }

    private static func words(of command: String) -> [String] {
        let pattern = /"([^"]*)"|'([^']*)'|(\S+)/
        return command.matches(of: pattern).map { match in
            String(match.output.1 ?? match.output.2 ?? match.output.3 ?? "")
        }
    }

    /// The value of a flag, written as `--flag value` or `--flag=value`.
    private static func flag(_ words: [String], _ flags: String...) -> String? {
        for (index, word) in words.enumerated() {
            for flag in flags {
                if word == flag { return index + 1 < words.count ? words[index + 1] : nil }
                if word.hasPrefix(flag + "=") { return String(word.dropFirst(flag.count + 1)) }
            }
        }
        return nil
    }

    private static func start(_ words: [String], _ sequence: String...) -> Int? {
        words.indices.first { index in
            sequence.enumerated().allSatisfy { offset, part in
                index + offset < words.count && words[index + offset] == part
            }
        }
    }

    private static func flutter(_ words: [String]) -> LaunchDeviceTarget? {
        guard start(words, "flutter", "run") != nil else { return nil }
        guard let device = flag(words, "-d", "--device-id") else { return LaunchDeviceTarget() }
        return flutterNotADevice.contains(device) ? nil : LaunchDeviceTarget(id: device)
    }

    private static func simctl(_ words: [String]) -> LaunchDeviceTarget? {
        guard let at = start(words, "simctl"), at + 1 < words.count,
            ["launch", "install"].contains(words[at + 1])
        else { return nil }
        let device = words.dropFirst(at + 2).first { !$0.hasPrefix("-") }
        guard let device, device != "booted" else { return LaunchDeviceTarget(platform: .ios) }
        return LaunchDeviceTarget(platform: .ios, id: device)
    }

    private static func xcodebuild(_ words: [String]) -> LaunchDeviceTarget? {
        guard words.contains("xcodebuild"), let destination = flag(words, "-destination") else { return nil }
        var parts: [String: String] = [:]
        for part in destination.split(separator: ",") {
            let pair = part.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            if pair.count == 2 { parts[pair[0]] = pair[1] }
        }
        if let id = parts["id"], !id.isEmpty { return LaunchDeviceTarget(platform: .ios, id: id) }
        if let name = parts["name"], !name.isEmpty { return LaunchDeviceTarget(platform: .ios, name: name) }
        return nil
    }

    private static func expo(_ words: [String]) -> LaunchDeviceTarget? {
        guard let run = words.first(where: { $0 == "run:ios" || $0 == "run:android" }) else { return nil }
        let platform: DevicePlatform = run == "run:ios" ? .ios : .android
        // Expo takes a device's name or its id after --device.
        guard let device = flag(words, "--device", "-d"), !device.hasPrefix("-") else {
            return LaunchDeviceTarget(platform: platform)
        }
        return LaunchDeviceTarget(platform: platform, id: device, name: device)
    }

    private static func reactNative(_ words: [String]) -> LaunchDeviceTarget? {
        if words.contains("run-ios") {
            if let udid = flag(words, "--udid") { return LaunchDeviceTarget(platform: .ios, id: udid) }
            if let simulator = flag(words, "--simulator") { return LaunchDeviceTarget(platform: .ios, name: simulator) }
            return LaunchDeviceTarget(platform: .ios)
        }
        if words.contains("run-android") {
            let device = flag(words, "--deviceId", "--device")
            return LaunchDeviceTarget(platform: .android, id: device)
        }
        return nil
    }

    private static func adb(_ words: [String]) -> LaunchDeviceTarget? {
        guard words.contains(where: { $0 == "adb" || $0.hasSuffix("/adb") }) else { return nil }
        return LaunchDeviceTarget(platform: .android, id: flag(words, "-s"))
    }
}

/// The device of this machine a launch's command names, read again whenever the machine's devices change, so Show
/// device stands only while there is one to show.
@MainActor @Observable
final class LaunchDeviceFinder {
    private(set) var device: DeviceInfo?
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private var target: LaunchDeviceTarget?
    @ObservationIgnored private lazy var live = LiveResource(
        client: client, events: [.reread(.deviceChanged)], watch: .area(.deviceWatch, gated: true),
        read: { [weak self] in await self?.refresh() })

    init(client: any MachineRequesting) { self.client = client }
    isolated deinit { live.stop() }

    /// Follows the device of this command; a command that names none stops reading.
    func follow(command: String?) {
        let next = command.flatMap(LaunchDevice.target(of:))
        guard next != target || !live.isStarted else { return }
        target = next
        guard next != nil else {
            live.stop()
            device = nil
            return
        }
        if live.isStarted {
            Task { await refresh() }
        } else {
            live.start()
        }
    }

    func stop() { live.stop() }

    private func refresh() async {
        guard let target else { return }
        guard let result = try? await client.request(.deviceList).decoded(as: DeviceListResult.self) else { return }
        device = LaunchDevice.match(target, in: result.devices)
    }
}
