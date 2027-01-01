import RuimtePulsar
import RuimteTransport
import SwiftUI
import Synchronization
import Testing
import UIKit
import XCTest

@testable import Ruimte

/// The host app's scene, which every window a test puts up joins.
@MainActor var testScene: UIWindowScene {
    guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
        fatalError("This test requires an active window scene")
    }
    return scene
}

extension UIWindow {
    /// A window over whatever the host app shows, for the caller to fill and show.
    static func overApp(dark: Bool = true) -> UIWindow {
        let window = UIWindow(windowScene: testScene)
        window.windowLevel = .alert + 1
        window.overrideUserInterfaceStyle = dark ? .dark : .light
        return window
    }

    /// A key window above whatever the host app shows, laid out at `size`, or at the scene's size without one.
    static func showing(_ controller: UIViewController, size: CGSize? = nil) -> UIWindow {
        let window = UIWindow(windowScene: testScene)
        if let size { window.frame = CGRect(origin: .zero, size: size) }
        window.rootViewController = controller
        window.windowLevel = .alert + 1
        window.makeKeyAndVisible()
        controller.view.frame = window.bounds
        controller.view.setNeedsLayout()
        controller.view.layoutIfNeeded()
        return window
    }

    func close() {
        isHidden = true
        rootViewController = nil
    }

    /// What the window shows now, its pending updates drawn first.
    func snapshot() -> UIImage {
        layoutIfNeeded()
        return UIGraphicsImageRenderer(bounds: bounds).image { _ in
            drawHierarchy(in: bounds, afterScreenUpdates: true)
        }
    }

    /// Writes what the window shows now to `<name>.png` in `folder`.
    func save(to folder: String?, name: String) throws {
        let folder = URL(fileURLWithPath: try #require(folder), isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try #require(snapshot().pngData()).write(to: folder.appendingPathComponent("\(name).png"))
    }
}

/// Draws `view` over the app to `<name>-light.png` and `<name>-dark.png` in `folder`.
@MainActor func saveInBothStyles(_ view: some View, to folder: String?, name: String) async throws {
    for dark in [false, true] {
        let window = UIWindow.overApp(dark: dark)
        window.rootViewController = UIHostingController(
            rootView: view.foregroundStyle(MobileStyle.text).tint(MobileStyle.accent))
        window.isHidden = false
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(800))
        try window.save(to: folder, name: "\(name)-\(dark ? "dark" : "light")")
    }
}

extension View {
    /// The page on a stack of its own, on the app's surface.
    func stackedPage() -> some View {
        NavigationStack { modifier(MobilePageSurface()) }
    }
}

/// The web view of a visual, put in a window without SwiftUI. It holds the coordinator, which the view does not keep.
@MainActor struct VisualWindow {
    let view: ChatVisualWebView
    let coordinator = ChatVisualFrame.Coordinator()
    private let window = UIWindow(windowScene: testScene)

    /// The view fills the window unless it gets a size of its own.
    init(_ frame: ChatVisualFrame, size: CGSize, viewSize: CGSize? = nil) {
        coordinator.parent = frame
        view = ChatVisualFrame.webView(frame, coordinator: coordinator)
        window.frame = CGRect(origin: .zero, size: size)
        view.frame = CGRect(origin: .zero, size: viewSize ?? size)
        window.addSubview(view)
        window.isHidden = false
    }

    func close() { window.isHidden = true }
}

extension UIView {
    /// The view and everything in it, each view before what it holds.
    var allViews: [UIView] { [self] + subviews.flatMap(\.allViews) }

    func descendant<T: UIView>(of type: T.Type) -> T? {
        if let match = self as? T { return match }
        return subviews.lazy.compactMap { $0.descendant(of: type) }.first
    }
}

extension Calendar {
    /// The Gregorian calendar in `zone`, whatever the device is set to.
    static func gregorian(in zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }
}

extension XCTestCase {
    /// Keeps a screenshot of the window with the test's results, and hands it back for a look at its pixels.
    @MainActor @discardableResult func capture(_ window: UIWindow, name: String) -> UIImage {
        let image = window.snapshot()
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return image
    }

    func jsonFixture(_ name: String) throws -> JSONValue {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "json"), name)
        return try JSONValue.decode(Data(contentsOf: url))
    }

    /// A path of the test's own that nothing exists at yet, removed when the test ends.
    func temporaryPath() -> URL {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: path) }
        return path
    }

    /// Defaults of the test's own, removed when the test ends.
    func temporaryDefaults() -> UserDefaults {
        let domain = "app.ruimte.mobile.tests.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: domain) }
        return UserDefaults(suiteName: domain)!
    }
}

extension CGImage {
    /// The pixels as sRGB bytes, red, green, blue and alpha for each, row by row from the top.
    func rgba() throws -> [UInt8] {
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        try bytes.withUnsafeMutableBytes { storage in
            let context = try XCTUnwrap(
                CGContext(
                    data: storage.baseAddress, width: width, height: height, bitsPerComponent: 8,
                    bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.draw(self, in: CGRect(x: 0, y: 0, width: width, height: height))
        }
        return bytes
    }
}

/// Waits for the screen to draw `count` more frames, so what a layout pass or an animation set has reached the screen.
@MainActor func displayFrames(_ count: Int = 1) async {
    for _ in 0..<count {
        await withCheckedContinuation { continuation in
            DisplayFrame.wait { continuation.resume() }
        }
    }
}

@MainActor private final class DisplayFrame: NSObject {
    private var link: CADisplayLink?
    private var completion: (() -> Void)?

    /// The display link holds the waiter until it fires.
    static func wait(_ completion: @escaping () -> Void) {
        let frame = DisplayFrame()
        frame.completion = completion
        let link = CADisplayLink(target: frame, selector: #selector(fire))
        frame.link = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func fire() {
        link?.invalidate()
        link = nil
        completion?()
        completion = nil
    }
}

/// A runtime with one machine, which has no broker and no door, so it cannot be reached and never waits on a network.
@MainActor final class LoneMachine {
    let connections = MachineConnections(monitorPaths: false)
    let runtime: AppRuntime
    let machine: Machine

    init() {
        machine = Machine(
            id: "mac-\(UUID().uuidString)", name: "MacBook Pro", icon: nil, publicKey: DeviceKey().publicKey,
            brokerUrl: nil, lastSeenAt: nil)
        runtime = AppRuntime(connections: connections, deviceKey: DeviceKey())
        runtime.machines = [machine]
    }

    func workspace(_ project: String = "app") -> MobileWorkspace {
        MobileWorkspace(session: runtime.session(for: machine), projectID: project)
    }
}

extension SharedMachineSession {
    /// A session of a machine with a key nobody holds and a broker that does not exist.
    static func test(id: String = "machine", runtime: AppRuntime) -> SharedMachineSession {
        SharedMachineSession(
            machine: Machine(
                id: id, name: id, icon: nil, publicKey: String(repeating: "A", count: 43),
                brokerUrl: "wss://broker.test", lastSeenAt: nil),
            runtime: runtime)
    }
}

final class MemorySessionStore: SessionStore {
    private let session: Mutex<StoredSession?>
    init(_ session: StoredSession? = nil) { self.session = Mutex(session) }
    func read() -> StoredSession? { session.withLock { $0 } }
    func write(_ session: StoredSession?) { self.session.withLock { $0 = session } }
}

/// Events and link changes, which reach whoever subscribed. A fake machine inherits them and answers the requests.
@MainActor class MachineEvents {
    /// What `observeConnection` answers at once, as `MachineClient` does with where its link stands.
    var connected: Bool
    private var handlers: [WireEvent: [UUID: @MainActor @Sendable (JSONValue) -> Void]] = [:]
    private var connections: [UUID: @MainActor @Sendable (Bool) -> Void] = [:]

    init(connected: Bool = true) { self.connected = connected }

    /// Everyone who still listens, to events or to the link.
    var listeners: Int { handlers.values.reduce(connections.count) { $0 + $1.count } }

    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void {
        let id = UUID()
        handlers[event, default: [:]][id] = handler
        return { [weak self] in self?.handlers[event]?[id] = nil }
    }

    func observeConnection(_ handler: @escaping @MainActor @Sendable (Bool) -> Void) -> () -> Void {
        let id = UUID()
        connections[id] = handler
        handler(connected)
        return { [weak self] in self?.connections[id] = nil }
    }

    func emit(_ event: WireEvent, _ payload: JSONValue = .object([:])) {
        for handler in (handlers[event] ?? [:]).values { handler(payload) }
    }

    func setConnected(_ value: Bool) {
        connected = value
        for handler in connections.values { handler(value) }
    }
}

/// A machine that answers from a table per request type and records what it was asked. A request type can be held
/// until the test releases it.
@MainActor final class ScriptedMachine: MachineEvents, MachineRequesting, MachineFeatures {
    var answers: [WireRequest: (JSONValue) throws -> JSONValue] = [:]
    /// Request types the machine refuses, with the error code it refuses them with.
    var refusals: [WireRequest: String] = [:]
    /// Request types the machine names as ones it answers.
    var features: Set<WireRequest> = []
    private(set) var sent: [(type: WireRequest, payload: JSONValue)] = []
    private var held = Set<WireRequest>()
    private var pending: [WireRequest: [CheckedContinuation<Void, Never>]] = [:]
    private var arrivals: [WireRequest: NativeArrival] = [:]

    init(_ answers: [WireRequest: (JSONValue) throws -> JSONValue] = [:]) {
        self.answers = answers
    }

    var requests: [WireRequest] { sent.map(\.type) }

    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        sent.append((type, payload))
        if held.contains(type) {
            await withCheckedContinuation {
                pending[type, default: []].append($0)
                arrival(type).record()
            }
        } else {
            arrival(type).record()
        }
        if let code = refusals[type] { throw MachineClientError.server(code: code, message: code) }
        return try answers[type]?(payload) ?? .object([:])
    }

    func answers(_ type: WireRequest) -> Bool { features.contains(type) }

    func hold(_ type: WireRequest) { held.insert(type) }

    func release(_ type: WireRequest) {
        held.remove(type)
        pending.removeValue(forKey: type)?.forEach { $0.resume() }
    }

    func waitForRequest(_ type: WireRequest, count: Int = 1) async { await arrival(type).wait(for: count) }

    private func arrival(_ type: WireRequest) -> NativeArrival {
        if let arrival = arrivals[type] { return arrival }
        let arrival = NativeArrival()
        arrivals[type] = arrival
        return arrival
    }
}
