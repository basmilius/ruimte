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
        /// Nil while the window plays as video, which `screen` draws.
        let image: UIImage?
        let picture: ComputerFramePicture
    }

    /// Stays while the Mac is locked, as the last picture from before.
    private(set) var shot: Shot?
    private(set) var locked = false
    @ObservationIgnored let screen = ComputerVideoScreen()
    /// What the machine told of a window whose video has not drawn yet; until then the picture before it stays.
    @ObservationIgnored private var awaitingVideo: ComputerFramePicture?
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

    /// Why a watch is over: it ended and may be asked for again, no agent is at work there now, or video does not work.
    private enum WatchEnd { case ended, idle, unavailable }

    /// Follows the window at `width` pixels until the task is cancelled: as live video where the machine films, else
    /// as pictures.
    func follow(width: Int) async {
        var films = client.machineAnswers(.computerWatch)
        var since: String?
        while !Task.isCancelled {
            if films {
                switch await watch(width: width) {
                case .ended:
                    do { try await pause(Self.quiet) } catch { return }
                    continue
                case .idle: break
                case .unavailable: films = false
                }
                if Task.isCancelled { return }
            }
            var payload: [String: JSONValue] = ["nodeId": .string(nodeID), "width": .number(Double(width))]
            if let since { payload["since"] = .string(since) }
            let frame = try? await client.request(.computerFrame, payload: .object(payload))
                .decoded(as: ComputerFrame.self)
            if Task.isCancelled { return }
            since = frame?.picture?.stamp
            if let frame, await !show(frame) { since = nil }
            do { try await pause(since == nil || films ? Self.quiet : Self.pace) } catch { return }
        }
    }

    /// One watch, until nobody looks or it ends.
    private func watch(width: Int) async -> WatchEnd {
        let watchID = UUID().uuidString
        let (ends, over) = AsyncStream<WatchEnd>.makeStream()
        var painted = false
        let video = ComputerVideoDecoder { [weak self] picture in
            guard let self else { return }
            screen.show(picture)
            painted = true
            if let known = awaitingVideo {
                awaitingVideo = nil
                showVideo(known)
            }
        } failed: {
            // Video that played before is worth another try; one that never drew leaves the pictures.
            over.yield(painted ? .ended : .unavailable)
        }
        let stops = [
            client.subscribeLiveFrames { frame in
                guard frame.event == "computer.video", frame.payload["watchId"]?.stringValue == watchID,
                    let sequence = frame.payload["sequence"]?.numberValue
                else { return }
                video.push(frame.data, sequence: Int(sequence), keyFrame: frame.payload["keyFrame"]?.boolValue == true)
            },
            client.subscribe(.computerView) { [weak self] view in
                guard let self, view["watchId"]?.stringValue == watchID else { return }
                if view["ended"]?.boolValue == true { over.yield(.ended) } else { receive(view, painted: painted) }
            },
            // The machine drops the watches of a link that closed.
            client.observeConnection { if !$0 { over.yield(.ended) } },
        ]
        defer {
            for stop in stops { stop() }
            video.close()
            awaitingVideo = nil
            Task { [client] in
                _ = try? await client.request(.computerUnwatch, payload: .object(["watchId": .string(watchID)]))
            }
        }
        do {
            _ = try await client.request(
                .computerWatch,
                payload: .object([
                    "watchId": .string(watchID), "nodeId": .string(nodeID), "width": .number(Double(width)),
                ]))
        } catch MachineClientError.server(let code, _) {
            return code == "computer-not-at-work" ? .idle : .unavailable
        } catch {
            return .ended
        }
        for await end in ends { return end }
        return .ended
    }

    /// What the machine says of the window beside its video. It says it as `computer.frame` does, without a picture.
    private func receive(_ view: JSONValue, painted: Bool) {
        let isLocked = view["locked"]?.boolValue == true
        if locked != isLocked { locked = isLocked }
        guard case .object(var fields)? = view["picture"] else {
            awaitingVideo = nil
            if !isLocked { shot = nil }
            return
        }
        fields["image"] = .null
        fields["stamp"] = .string("")
        guard let picture = try? JSONValue.object(fields).decoded(as: ComputerFramePicture.self) else { return }
        if painted { showVideo(picture) } else { awaitingVideo = picture }
    }

    private func showVideo(_ picture: ComputerFramePicture) {
        let next = Shot(image: nil, picture: picture)
        if shot != next { shot = next }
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
