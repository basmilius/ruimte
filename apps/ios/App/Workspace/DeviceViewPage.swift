import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit

enum DeviceViewPhase: Equatable {
    case noReference
    case finding
    /// The machine has no device of that name and runtime; a project file travels between machines.
    case notOnMachine
    case listFailed(String)
    /// Stopped, or between states. A phone that is plugged out or locked reads as stopped too.
    case stopped
    case starting
    /// The machine cannot capture this device's screen.
    case noStream(String)
    /// The device streams video this app does not decode, which is a phone or an Android emulator.
    case unsupportedFormat
    case streaming
    case failed(String)
    /// The link to the machine dropped; the last screen stays, dimmed, until it is back.
    case offline
}

/// The pure part of a device view: which device a reference names, what goes on the wire and where a touch lands.
enum DeviceView {
    /// Where a swipe from the bottom starts, as the desktop's stream reads it, so a swipe up from there goes home.
    static let bottomEdge = 0.92
    static let iosButtons = ["home", "swipeHome", "appSwitcher", "lock", "siri"]
    static let knownButtons: Set<String> = [
        "home", "back", "swipeHome", "appSwitcher", "lock", "siri", "volumeUp", "volumeDown", "power", "playPause",
    ]

    /// A reference names a device the way a person does, since the machine's id means nothing on another machine.
    static func matches(_ device: DeviceInfo, _ reference: StoredDeviceViewDevice) -> Bool {
        device.platform == reference.platform && device.kind == reference.kind && device.name == reference.name
            && device.runtime == reference.runtime
    }

    static func resolve(_ reference: StoredDeviceViewDevice, in devices: [DeviceInfo]) -> DeviceInfo? {
        devices.first { matches($0, reference) }
    }

    static func reference(_ device: DeviceInfo) -> StoredDeviceViewDevice {
        StoredDeviceViewDevice(platform: device.platform, kind: device.kind, name: device.name, runtime: device.runtime)
    }

    static func target(_ device: DeviceInfo) -> [String: JSONValue] {
        [
            "deviceId": .string(device.deviceId), "backendId": .string(device.backendId),
            "platform": .string(device.platform.rawValue),
        ]
    }

    /// The buttons the device announces that this version knows; a device that announces none, such as a physical
    /// iPhone, has an iPhone's.
    static func buttons(_ device: DeviceInfo) -> [String] {
        guard let announced = device.capabilities.buttons else { return iosButtons }
        return announced.filter(knownButtons.contains)
    }

    /// What a device in the list means for the page; `starting` for one that is booted and can be shown.
    static func phase(for device: DeviceInfo) -> DeviceViewPhase {
        switch device.state {
        case .booted:
            device.capabilities.stream
                ? .starting : .noStream(String(localized: "This machine cannot show this device's screen."))
        case .transitioning: .starting
        case .shutdown: .stopped
        }
    }

    static func canBoot(_ device: DeviceInfo) -> Bool {
        device.state == .shutdown && device.capabilities.boot
    }

    static func phase(forOpenError error: Error) -> DeviceViewPhase {
        if case MachineClientError.server(_, let message) = error {
            switch error.machineCode {
            case .deviceFormatUnsupported: return .unsupportedFormat
            case .deviceNotBooted: return .stopped
            case .deviceNotFound: return .notOnMachine
            case .deviceCaptureUnavailable, .platformUnavailable: return .noStream(message)
            default: return .failed(message)
            }
        }
        return .failed(error.localizedDescription)
    }

    /// Where a point lies on the screen of the device, as a share from its top left; a finger that slid off the screen
    /// stays at its edge.
    static func position(of point: CGPoint, in screen: CGSize) -> CGPoint {
        guard screen.width > 0, screen.height > 0 else { return .zero }
        return CGPoint(x: min(1, max(0, point.x / screen.width)), y: min(1, max(0, point.y / screen.height)))
    }

    static func fitted(_ size: CGSize, in bounds: CGRect) -> CGRect {
        guard size.width > 0, size.height > 0 else { return .zero }
        let scale = min(bounds.width / size.width, bounds.height / size.height)
        let fitted = CGSize(width: size.width * scale, height: size.height * scale)
        return CGRect(
            x: bounds.midX - fitted.width / 2, y: bounds.midY - fitted.height / 2, width: fitted.width,
            height: fitted.height)
    }

    static func pointer(_ phase: String, at position: CGPoint, fromBottom: Bool = false) -> JSONValue {
        var input: [String: JSONValue] = [
            "kind": .string("pointer"), "phase": .string(phase), "x": .number(position.x), "y": .number(position.y),
        ]
        if fromBottom { input["edge"] = .string("bottom") }
        return .object(input)
    }

    static func pinch(_ phase: String, _ first: CGPoint, _ second: CGPoint) -> JSONValue {
        func share(_ point: CGPoint) -> JSONValue { .object(["x": .number(point.x), "y": .number(point.y)]) }
        return .object([
            "kind": .string("multiPointer"), "phase": .string(phase), "first": share(first), "second": share(second),
        ])
    }
}

/// One device view: finds its device on the machine, starts it when asked, and shows its screen from `device.frame`
/// events, sending taps and swipes back with `device.input`. Only JPEG frames are drawn, which is what simulators
/// send; a device that streams video gets a message instead.
@MainActor @Observable
final class DeviceViewModel {
    let client: any MachineRequesting
    let reference: StoredDeviceViewDevice?
    /// The one device a person picked in a list, where two may share a name and runtime.
    private let deviceID: DeviceInfo.ID?
    private(set) var phase: DeviceViewPhase
    private(set) var device: DeviceInfo?
    private(set) var frame: UIImage?
    private(set) var booting = false
    // A machine that takes `device.watch` says when the list changed; one from before it is read every two seconds
    // while the view waits and every five while it shows.
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [
            .apply(.deviceFrame, as: DeviceFrameEvent.self) { [weak self] frame in self?.receive(frame) },
            .reread(.deviceChanged),
        ],
        watch: .area(.deviceWatch, gated: true),
        poll: { [weak self] in self?.phase == .streaming ? 5_000 : 2_000 },
        connection: { [weak self] connected in
            guard let self else { return }
            if connected {
                if phase == .offline { phase = .finding }
            } else {
                frames.reset()
                opened = nil
                if frame != nil || phase == .streaming || phase == .starting { phase = .offline }
            }
        }, read: { [weak self] in await self?.refresh() })
    @ObservationIgnored private var opened: [String: JSONValue]?
    @ObservationIgnored private var lastSequence = -1
    @ObservationIgnored private let decode: DeviceFrameDecoder.Decode
    @ObservationIgnored private lazy var frames = DeviceFrameDecoder(decode: decode) { [weak self] image in
        guard let self, phase == .streaming || phase == .starting else { return }
        frame = image
        phase = .streaming
    }
    @ObservationIgnored private var lastMove = Date.distantPast

    init(
        client: any MachineRequesting, reference: StoredDeviceViewDevice?, deviceID: DeviceInfo.ID? = nil,
        decode: @escaping DeviceFrameDecoder.Decode = DeviceFrameDecoder.image
    ) {
        self.client = client
        self.reference = reference
        self.deviceID = deviceID
        self.decode = decode
        phase = reference == nil ? .noReference : .finding
    }

    var buttons: [String] { device.map(DeviceView.buttons) ?? [] }
    var takesInput: Bool { phase == .streaming && device?.capabilities.input == true }
    var canBoot: Bool { device.map(DeviceView.canBoot) ?? false }
    var canStop: Bool {
        device?.state == .booted && device?.capabilities.shutdown == true
    }
    var canRestart: Bool { canStop && device?.capabilities.boot == true }
    var title: String {
        reference.map { "\($0.name) · \($0.runtime)" } ?? String(localized: "Device")
    }
    var tools: [String] { device.map(DeviceTools.tools) ?? [] }
    /// A hardware keyboard types on the device while its screen shows, as the desktop's does with the focus there.
    var takesKeys: Bool { takesInput && tools.contains("keyboard") }
    /// Whether this phone's own keyboard is up to type on the device.
    var typing = false
    @ObservationIgnored private var typed: Task<Void, Never>?
    var canErase: Bool { device.map(DeviceTools.canErase) ?? false }
    private(set) var erasing = false
    /// Why the machine refused the last shake or paste, until the person does something else on the device.
    private(set) var problem: String?

    func start() {
        guard reference != nil else { return }
        live.start()
    }

    func stop() {
        live.stop()
        detach()
    }

    func boot() async {
        guard let device, !booting else { return }
        booting = true
        defer { booting = false }
        do {
            self.device = try await client.request(.deviceBoot, payload: .object(DeviceView.target(device)))
                .decoded(as: DeviceInfo.self)
            phase = .starting
            await live.refresh()
        } catch {
            fail(error)
        }
    }

    /// A change that ended with the link, or after the page left, is no failure to try again: the next link reads
    /// where the device stands.
    private func fail(_ error: Error) {
        phase = live.isConnected ? .failed(error.localizedDescription) : .offline
    }

    func shutdown() async {
        guard let device else { return }
        detach()
        do {
            self.device = try await client.request(.deviceShutdown, payload: .object(DeviceView.target(device)))
                .decoded(as: DeviceInfo.self)
            frame = nil
            phase = .stopped
        } catch {
            fail(error)
        }
    }

    func restart() async {
        await shutdown()
        guard phase == .stopped else { return }
        await boot()
    }

    func retry() {
        frames.reset()
        opened = nil
        phase = .finding
        Task { await live.refresh() }
    }

    func press(_ button: String) {
        problem = nil
        send(.object(["kind": .string("button"), "button": .string(button)]))
    }

    func key(_ phase: String, usage: Int) {
        guard takesKeys else { return }
        send(.object(["kind": .string("key"), "phase": .string(phase), "usage": .number(Double(usage))]))
    }

    /// ⌘V pastes this phone's clipboard through the device's, so accents and emoji arrive as they are.
    func paste() {
        guard let text = UIPasteboard.general.string else { return }
        Task { await paste(text) }
    }

    private func paste(_ text: String) async {
        guard let device, takesKeys, tools.contains("clipboard"), client.machineAnswers(.deviceClipboard) else {
            return
        }
        var payload = DeviceView.target(device)
        payload["text"] = .string(text)
        payload["paste"] = .bool(true)
        await ask(.deviceClipboard, payload: .object(payload))
    }

    /// What this phone's keyboard wrote, as keys of the device. An accent or an emoji has no key and is pasted, and
    /// what follows waits for that, so the text arrives in order.
    func type(_ text: String) {
        let earlier = typed
        typed = Task {
            await earlier?.value
            for part in DeviceKeys.typed(text) {
                switch part {
                case .keys(let strokes): strokes.forEach(stroke)
                case .text(let text): await paste(text)
                }
            }
        }
    }

    private func stroke(_ stroke: DeviceKeyStroke) {
        if stroke.shift { key("down", usage: DeviceKeys.shift) }
        key("down", usage: stroke.usage)
        key("up", usage: stroke.usage)
        if stroke.shift { key("up", usage: DeviceKeys.shift) }
    }

    func act(_ name: String, _ fields: [String: JSONValue] = [:]) async {
        guard let device else { return }
        await ask(.deviceAction, payload: DeviceTools.action(device, name, fields))
    }

    private func ask(_ request: WireRequest, payload: JSONValue) async {
        problem = nil
        do {
            _ = try await client.request(request, payload: payload)
        } catch {
            // A dropped link shows as offline.
            if live.isConnected { problem = error.localizedDescription }
        }
    }

    func erase() async {
        guard let device, canErase, !erasing else { return }
        erasing = true
        defer { erasing = false }
        if canStop {
            detach()
            frame = nil
        }
        do {
            try await DeviceTools.erase(device, client: client)
            phase = .finding
            await live.refresh()
        } catch {
            fail(error)
        }
    }

    func rotate(left: Bool) {
        send(.object(["kind": .string("rotate"), "direction": .string(left ? "left" : "right")]))
    }

    /// A finger or a pinch on the screen, as down, moves and up. Moves go out at most every 16 ms; the up says where it
    /// ended.
    func touch(_ touch: DeviceTouch) {
        guard takesInput else { return }
        switch touch {
        case .pointer(let phase, let position):
            guard sends(phase) else { return }
            let fromBottom = phase == .down && position.y >= DeviceView.bottomEdge
            send(DeviceView.pointer(phase.rawValue, at: position, fromBottom: fromBottom))
        case .pinch(let phase, let first, let second):
            guard sends(phase) else { return }
            send(DeviceView.pinch(phase.rawValue, first, second))
        }
    }

    private func sends(_ phase: DeviceTouchPhase) -> Bool {
        switch phase {
        case .down: problem = nil
        case .up: break
        case .move:
            let now = Date()
            guard now.timeIntervalSince(lastMove) >= 0.016 else { return false }
            lastMove = now
        }
        return true
    }

    private func send(_ input: JSONValue) {
        guard let device, phase == .streaming else { return }
        var payload = DeviceView.target(device)
        payload["input"] = input
        Task { _ = try? await client.request(.deviceInput, payload: .object(payload)) }
    }

    func refresh() async {
        guard let reference else { return }
        do {
            let result = try await client.request(.deviceList).decoded(as: DeviceListResult.self)
            let match =
                deviceID.map { id in result.devices.first { $0.id == id } }
                ?? DeviceView.resolve(reference, in: result.devices)
            guard let found = match else {
                device = nil
                frame = nil
                detach()
                phase = .notOnMachine
                return
            }
            device = found
            let next = DeviceView.phase(for: found)
            guard found.state == .booted, next == .starting else {
                detach()
                frame = nil
                phase = next
                return
            }
            // A refusal waits for Reload, or for the device to stop and start again.
            guard opened == nil, !waitsForRetry else { return }
            await open(found)
        } catch MachineClientError.disconnected {
            phase = .offline
        } catch {
            if device == nil { phase = .listFailed(error.localizedDescription) }
        }
    }

    private var waitsForRetry: Bool {
        switch phase {
        case .failed, .noStream, .unsupportedFormat: true
        default: false
        }
    }

    private func open(_ device: DeviceInfo) async {
        frames.reset()
        if phase != .streaming { phase = .starting }
        var payload = DeviceView.target(device)
        payload["stream"] = .string("events")
        payload["formats"] = .array([.string("jpeg")])
        do {
            // The machine opens the stream even when the view leaves first, so its answer is awaited to detach it.
            let info = try await withTaskCancellationShield {
                try await client.request(.deviceOpen, payload: .object(payload)).decoded(as: DeviceOpenResult.self)
            }
            let opened = DeviceInfo(info)
            self.opened = DeviceView.target(opened)
            if Task.isCancelled, !live.isStarted {
                detach()
                return
            }
            self.device = opened
            lastSequence = -1
            phase = .streaming
        } catch {
            guard !Task.isCancelled else { return }
            phase = DeviceView.phase(forOpenError: error)
        }
    }

    private func detach() {
        frames.reset()
        guard let opened else { return }
        self.opened = nil
        Task { [client] in _ = try? await client.request(.deviceDetach, payload: .object(opened)) }
    }

    private func receive(_ frame: DeviceFrameEvent) {
        guard let opened, frame.deviceId == opened["deviceId"]?.stringValue,
            frame.backendId == opened["backendId"]?.stringValue
        else { return }
        let sequence = Int(frame.sequence)
        guard (frame.format ?? .jpeg) == .jpeg, sequence != lastSequence else { return }
        lastSequence = sequence
        frames.submit(frame.data)
    }
}

struct DeviceViewPage: View {
    @State private var model: DeviceViewModel
    @State private var showsTools = false
    @State private var confirmsErase = false
    /// What the page that opened the device says under its title, which the device's state follows.
    private let subtitle: String?
    /// Where the device goes as a view, for one that is shown outside a view.
    private let placement: DevicePlacement?

    init(client: any MachineRequesting, reference: StoredDeviceViewDevice?, subtitle: String? = nil) {
        _model = State(initialValue: DeviceViewModel(client: client, reference: reference))
        self.subtitle = subtitle
        placement = nil
    }

    init(client: any MachineRequesting, device: DeviceInfo, placement: DevicePlacement) {
        _model = State(
            initialValue: DeviceViewModel(
                client: client, reference: DeviceView.reference(device), deviceID: device.id))
        subtitle = device.displayRuntime.isEmpty ? nil : device.displayRuntime
        self.placement = placement
    }

    /// Whether the device runs, as the machine reports it; nothing while it is between the two.
    private var state: String? {
        switch model.device?.state {
        case .booted: String(localized: "Booted", comment: "A device that runs")
        case .shutdown: String(localized: "Stopped", comment: "A device that does not run")
        case .transitioning, nil: nil
        }
    }

    private var shownSubtitle: String? {
        let parts = [subtitle, state].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        ZStack {
            MobileStyle.canvas.ignoresSafeArea()
            if let frame = model.frame, model.phase == .streaming || model.phase == .offline {
                DeviceScreen(image: frame, model: model)
                    .opacity(model.phase == .offline ? 0.4 : 1)
                    .padding(.horizontal, 16).padding(.vertical, 8)
            } else {
                message
            }
        }
        .overlay(alignment: .top) {
            if model.phase == .offline {
                pill(String(localized: "Reconnecting to the machine"), icon: "wifi-off")
            } else if model.phase == .streaming, let problem = model.problem {
                pill(problem, icon: "triangle-alert")
            } else if model.phase == .streaming && !model.takesInput {
                pill(String(localized: "Read-only preview"), icon: "eye")
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if model.takesInput && (model.takesKeys || !model.buttons.isEmpty) {
                controls
            }
        }
        .toolbar {
            ToolbarItem(id: "device.actions", placement: .topBarTrailing) {
                Menu {
                    if let placement {
                        Section { OpenDeviceAsView(placement: placement) }
                    }
                    Section(model.title) {
                        if model.takesInput {
                            ForEach(model.buttons.filter { !["home", "back"].contains($0) }, id: \.self) { button in
                                Button(DeviceViewPage.label(button), lucideIcon: DeviceViewPage.icon(button)) {
                                    model.press(button)
                                }
                            }
                            Button(String(localized: "Rotate left"), lucideIcon: "rotate-ccw") {
                                model.rotate(left: true)
                            }
                            Button(String(localized: "Rotate right"), lucideIcon: "rotate-cw") {
                                model.rotate(left: false)
                            }
                            if model.tools.contains("shake") {
                                Button(String(localized: "Shake"), lucideIcon: "vibrate") {
                                    Task { await model.act("shake") }
                                }
                            }
                            if model.tools.contains("memoryWarning") {
                                Button(String(localized: "Simulate memory warning"), lucideIcon: "memory-stick") {
                                    Task { await model.act("memoryWarning") }
                                }
                            }
                            if model.tools.contains("fold") { foldMenu }
                        }
                        if model.device != nil && !model.tools.isEmpty {
                            Button(String(localized: "Device tools"), lucideIcon: "sliders-horizontal") {
                                showsTools = true
                            }
                        }
                        Button(String(localized: "Reload"), lucideIcon: "refresh-cw") { model.retry() }
                    }
                    if model.canRestart {
                        Button(String(localized: "Restart"), lucideIcon: "rotate-cw") {
                            Task { await model.restart() }
                        }
                    }
                    if model.canErase {
                        Button(String(localized: "Erase…"), lucideIcon: "eraser", role: .destructive) {
                            confirmsErase = true
                        }
                        .disabled(model.erasing)
                    }
                    if model.canStop {
                        Button(String(localized: "Stop device"), lucideIcon: "power", role: .destructive) {
                            Task { await model.shutdown() }
                        }
                    }
                } label: {
                    Image(lucide: "ellipsis")
                }
                .accessibilityLabel("Device actions")
            }
        }
        .sheet(isPresented: $showsTools) {
            if let device = model.device {
                DeviceToolsSheet(
                    client: model.client, device: device,
                    page: DeviceViewTools(
                        rotate: model.takesInput ? { model.rotate(left: true) } : nil,
                        shutDown: model.canStop ? { Task { await model.shutdown() } } : nil,
                        erase: model.canErase && !model.erasing ? { Task { await model.erase() } } : nil))
            }
        }
        .alert(Text("Erase \(model.reference?.name ?? "")?"), isPresented: $confirmsErase) {
            Button(String(localized: "Erase"), role: .destructive) { Task { await model.erase() } }
            Button(String(localized: "Cancel"), role: .cancel) {}
        } message: {
            Text("Every app, setting and file on it goes, as on a new device. This cannot be undone.")
        }
        .modifier(PhoneSubtitle(text: shownSubtitle))
        .onAppear { model.start() }
        .onDisappear { model.stop() }
    }

    private var controls: some View {
        HStack(spacing: 4) {
            if model.buttons.contains("back") {
                control(DeviceViewPage.label("back"), icon: "undo-2") { model.press("back") }
            }
            if model.buttons.contains("home") {
                control(DeviceViewPage.label("home"), icon: "house") { model.press("home") }
            }
            if model.buttons.contains("appSwitcher") {
                control(DeviceViewPage.label("appSwitcher"), icon: "smartphone") { model.press("appSwitcher") }
            }
            if model.takesKeys {
                control(
                    model.typing ? String(localized: "Hide keyboard") : String(localized: "Show keyboard"),
                    icon: model.typing ? "keyboard-off" : "keyboard"
                ) { model.typing.toggle() }
            }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 8)
        .glassEffect(.regular.interactive(), in: .capsule)
        .padding(.vertical, 8)
    }

    /// The poses of a foldable: Android's console knows closed and open alone.
    private var foldMenu: some View {
        Menu {
            ForEach(
                model.device?.platform == .ios ? ["closed", "tent", "tabletop", "book", "open"] : ["closed", "open"],
                id: \.self
            ) { pose in
                Button(Self.poseName(pose)) { Task { await model.act("setFold", ["value": .string(pose)]) } }
            }
        } label: {
            Label(String(localized: "Fold", comment: "Fold or unfold a foldable phone"), lucideIcon: "fold-vertical")
        }
    }

    private static func poseName(_ pose: String) -> String {
        switch pose {
        case "closed": String(localized: "Folded shut", comment: "A pose of a foldable phone")
        case "tent": String(localized: "Tent", comment: "A pose of a foldable phone")
        case "tabletop": String(localized: "Tabletop", comment: "A pose of a foldable phone")
        case "book": String(localized: "Book", comment: "A pose of a foldable phone")
        default: String(localized: "Fully open", comment: "A pose of a foldable phone")
        }
    }

    private func control(_ label: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(lucide: icon, size: 18).frame(width: 52, height: 48).contentShape(.rect) }
            .accessibilityLabel(label)
    }

    private func pill(_ text: String, icon: String) -> some View {
        Label(text, lucideIcon: icon).font(.footnote.weight(.medium))
            .padding(.horizontal, 14).padding(.vertical, 8)
            .glassEffect(.regular, in: .capsule)
            .padding(.top, 8)
    }

    @ViewBuilder private var message: some View {
        let name = model.reference?.name ?? String(localized: "The device")
        switch model.phase {
        case .noReference:
            ContentUnavailableView(
                String(localized: "No device"), lucideIcon: "circle-alert",
                description: Text("This view does not point at a device."))
        case .finding, .starting, .streaming:
            VStack(spacing: 12) {
                ProgressView()
                Text(model.phase == .finding ? "Finding \(name)" : "Starting the screen of \(name)")
                    .font(.subheadline).foregroundStyle(MobileStyle.muted)
            }
        case .notOnMachine:
            let runtime = model.reference?.runtime ?? String(localized: "this runtime")
            ContentUnavailableView(
                String(localized: "Not on this machine"), lucideIcon: "smartphone",
                description: Text("\(name) with \(runtime) is not installed on this machine."))
        case .listFailed(let problem), .failed(let problem):
            ContentUnavailableView {
                Label(String(localized: "Could not show \(name)"), lucideIcon: "triangle-alert", iconSize: 48)
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { model.retry() }
            }
        case .stopped:
            ContentUnavailableView {
                Label(String(localized: "\(name) is stopped"), lucideIcon: "smartphone", iconSize: 48)
            } description: {
                Text(
                    model.device?.kind == .physical
                        ? "Connect and unlock it, then it shows here." : "Start it to see its screen.")
            } actions: {
                if model.canBoot {
                    Button {
                        Task { await model.boot() }
                    } label: {
                        if model.booting { ProgressView() } else { Text("Start device") }
                    }
                    .buttonStyle(.mobileCapsuleProminent)
                    .disabled(model.booting)
                }
            }
        case .noStream(let problem):
            ContentUnavailableView(
                String(localized: "No screen to show"), lucideIcon: "monitor-off", description: Text(problem))
        case .unsupportedFormat:
            ContentUnavailableView(
                String(localized: "Shown on the machine only"), lucideIcon: "monitor-smartphone",
                description: Text(
                    "This app cannot show the screen of \(name) yet. Simulators do work."))
        case .offline:
            ContentUnavailableView(
                String(localized: "Reconnecting to the machine"), lucideIcon: "wifi-off",
                description: Text("The device shows again once the machine is back."))
        }
    }

    static func label(_ button: String) -> String {
        switch button {
        case "swipeHome": String(localized: "Swipe home", comment: "A button of a phone or tablet")
        case "appSwitcher": String(localized: "App switcher", comment: "A button of a phone or tablet")
        case "lock": String(localized: "Lock", comment: "A button of a phone or tablet")
        case "siri": "Siri"
        case "back": String(localized: "Back", comment: "A button of a phone or tablet")
        case "volumeUp": String(localized: "Volume up", comment: "A button of a phone or tablet")
        case "volumeDown": String(localized: "Volume down", comment: "A button of a phone or tablet")
        case "power": String(localized: "Power", comment: "A button of a phone or tablet")
        case "playPause": String(localized: "Play or pause", comment: "A button of a phone or tablet")
        default: String(localized: "Home", comment: "A button of a phone or tablet")
        }
    }

    static func icon(_ button: String) -> String {
        switch button {
        case "swipeHome": "hand"
        case "appSwitcher": "smartphone"
        case "lock": "lock"
        case "siri": "mic"
        case "back": "undo-2"
        case "volumeUp": "volume-2"
        case "volumeDown": "volume-1"
        case "power": "power"
        case "playPause": "play"
        default: "house"
        }
    }
}

/// The device's screen, fitted to the page, that turns fingers into pointer input on the device.
private struct DeviceScreen: View {
    let image: UIImage
    let model: DeviceViewModel

    var body: some View {
        GeometryReader { geometry in
            let screen = DeviceView.fitted(image.size, in: CGRect(origin: .zero, size: geometry.size))
            Image(uiImage: image)
                .resizable()
                .interpolation(.medium)
                .frame(width: screen.width, height: screen.height)
                .clipShape(.rect(cornerRadius: 18))
                .overlay {
                    if model.takesInput { DeviceTouchSurface { model.touch($0) } }
                }
                .position(x: screen.midX, y: screen.midY)
                .accessibilityLabel("Screen of the device")
            if model.takesKeys {
                DeviceKeyCatcher(model: model, typing: model.typing).frame(width: 1, height: 1).accessibilityHidden(
                    true)
            }
        }
    }
}
