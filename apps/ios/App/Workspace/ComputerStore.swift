import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import UIKit

/// Who has the Mac while an agent is at work in its apps.
enum ComputerSessionMode: String {
    case running, paused, takenOver
}

/// Which agents operate the apps of one machine, and the icons of those apps.
@MainActor @Observable
final class ComputerStore {
    private(set) var status: ComputerUseStatus?
    /// By the bundle id or the name an app was asked by.
    private var icons: [String: UIImage] = [:]
    @ObservationIgnored private var askedIcons: Set<String> = []
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.computerStatus, as: ComputerUseStatus.self) { [weak self] in self?.receive($0) }],
        read: { [weak self] in
            guard let self, client.machineAnswers(.computerStatus),
                let status = try? await client.request(.computerStatus).decoded(as: ComputerUseStatus.self)
            else { return }
            receive(status)
        })

    init(client: any MachineRequesting) { self.client = client }

    func start() { live.start() }

    func stop() {
        live.stop()
        status = nil
    }

    /// Whether the machine shows the window an agent works in; one from before that only says what the agent did.
    var showsWindows: Bool { client.machineAnswers(.computerFrame) }

    /// How the session of this node's agent stands; nil while it operates no app. A machine without `sessions` lets
    /// one agent at a time.
    func mode(of nodeID: String) -> ComputerSessionMode? {
        if let sessions = status?.sessions {
            return sessions.first { $0.nodeId == nodeID }.flatMap { ComputerSessionMode(rawValue: $0.mode.rawValue) }
        }
        guard let session = status?.session.present, session.nodeId == nodeID else { return nil }
        return ComputerSessionMode(rawValue: session.mode.rawValue)
    }

    /// The app this node's agent operated last.
    func app(of nodeID: String) -> ComputerApp? {
        status?.sessions?.first { $0.nodeId == nodeID }?.app.map { ComputerApp(name: $0.name, bundleID: $0.bundleId) }
    }

    /// What this node's agent waits for while another agent acts in the app.
    func wait(of nodeID: String) -> ComputerUseStatusWaitingForItem? {
        status?.waitingFor?.first { $0.nodeId == nodeID }
    }

    func icon(of app: ComputerApp) -> UIImage? { icons[Self.key(app)] }

    func loadIcon(of app: ComputerApp) async {
        let key = Self.key(app)
        guard client.machineAnswers(.computerIcon), askedIcons.insert(key).inserted else { return }
        guard let result = try? await client.request(.computerIcon, payload: .object(["app": .string(key)])) else {
            askedIcons.remove(key)
            return
        }
        if let image = result["image"]?.stringValue { icons[key] = await DeviceFrameDecoder.image(image) }
    }

    func press(_ action: String, nodeID: String) async throws {
        let payload: JSONValue = .object(["action": .string(action), "nodeId": .string(nodeID)])
        receive(try await client.request(.computerControl, payload: payload).decoded(as: ComputerUseStatus.self))
    }

    private static func key(_ app: ComputerApp) -> String { app.bundleID ?? app.name }

    private func receive(_ next: ComputerUseStatus) {
        if status != next { status = next }
    }
}

/// The window an agent works in, for as long as somebody looks at it.
@MainActor @Observable
final class ComputerWindow {
    struct Shot: Equatable {
        let image: UIImage
        let picture: ComputerFramePicture
    }

    /// Stays while the Mac is locked, as the last picture from before.
    private(set) var shot: Shot?
    private(set) var locked = false
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let nodeID: String
    @ObservationIgnored private let pause: (Duration) async throws -> Void

    /// Each picture is asked for this long after the last one came, so a slow connection gets fewer and never a queue.
    private static let pace = Duration.milliseconds(300)
    /// How soon to ask again while there is nothing to see.
    private static let quiet = Duration.seconds(1)

    init(
        client: any MachineRequesting, nodeID: String,
        pause: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.client = client
        self.nodeID = nodeID
        self.pause = pause
    }

    /// Follows the window at `width` pixels until the task is cancelled.
    func follow(width: Int) async {
        var since: String?
        while !Task.isCancelled {
            var payload: [String: JSONValue] = ["nodeId": .string(nodeID), "width": .number(Double(width))]
            if let since { payload["since"] = .string(since) }
            let frame = try? await client.request(.computerFrame, payload: .object(payload))
                .decoded(as: ComputerFrame.self)
            if Task.isCancelled { return }
            since = frame?.picture?.stamp
            if let frame, await !show(frame) { since = nil }
            do { try await pause(since == nil ? Self.quiet : Self.pace) } catch { return }
        }
    }

    /// Whether the picture of `frame` shows now; one that did not change keeps the bytes of the one before it.
    private func show(_ frame: ComputerFrame) async -> Bool {
        if locked != frame.locked { locked = frame.locked }
        guard let picture = frame.picture else {
            if !frame.locked { shot = nil }
            return true
        }
        let image: UIImage?
        if let encoded = picture.image { image = await DeviceFrameDecoder.image(encoded) } else { image = shot?.image }
        guard let image else { return false }
        // Without the bytes, which the image already is.
        let next = Shot(
            image: image,
            picture: ComputerFramePicture(
                image: nil, stamp: picture.stamp, width: picture.width, height: picture.height, scale: picture.scale,
                title: picture.title, cursor: picture.cursor, still: picture.still, agentScreen: picture.agentScreen))
        if shot != next { shot = next }
        return true
    }
}
