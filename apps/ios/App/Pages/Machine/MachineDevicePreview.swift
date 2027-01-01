import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import UIKit

/// The picture of one running device, read-only: frames over `device.open` with `stream: events`, never input. Only
/// JPEG is asked for, which an iOS simulator streams; a device that streams video answers
/// `device-format-unsupported`.
@MainActor @Observable
final class MachineDevicePreview {
    private(set) var image: UIImage?
    private(set) var unavailable: String?
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let device: DeviceInfo
    // The machine lets go of the stream when the link drops, so every link opens it again.
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.deviceFrame, as: DeviceFrameEvent.self) { [weak self] frame in self?.draw(frame) }],
        connection: { [weak self] _ in
            self?.opened = false
            self?.lastAccepted = nil
        },
        read: { [weak self] in await self?.open() })
    @ObservationIgnored private let now: () -> TimeInterval
    @ObservationIgnored private let decode: DeviceFrameDecoder.Decode
    @ObservationIgnored private var lastAccepted: TimeInterval?
    @ObservationIgnored private lazy var frames = DeviceFrameDecoder(decode: decode) { [weak self] in self?.image = $0 }
    @ObservationIgnored private var opened = false

    /// A preview is a glance, so it accepts at most a few frames a second whatever the device sends.
    private static let frameGap: TimeInterval = 0.25

    init(
        client: any MachineRequesting, device: DeviceInfo,
        now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime },
        decode: @escaping DeviceFrameDecoder.Decode = DeviceFrameDecoder.image
    ) {
        self.client = client
        self.device = device
        self.now = now
        self.decode = decode
    }

    func start() async {
        guard !live.isStarted else { return }
        live.start()
        await live.refresh()
    }

    private func open() async {
        var payload = DeviceView.target(device)
        payload["stream"] = .string("events")
        payload["formats"] = .array([.string("jpeg")])
        do {
            // The machine opens the stream even when the page leaves first, so its answer is awaited to detach it.
            _ = try await withTaskCancellationShield {
                try await client.request(.deviceOpen, payload: .object(payload))
            }
            guard live.isStarted else { return detach() }
            opened = true
            unavailable = nil
        } catch {
            guard live.isStarted else { return }
            if error.machineCode == .deviceFormatUnsupported {
                unavailable = String(
                    localized: "This app cannot show the screen of \(device.name) yet. Simulators do work.")
            } else {
                unavailable = error.localizedDescription
            }
        }
    }

    func stop() {
        frames.reset()
        live.stop()
        guard opened else { return }
        opened = false
        detach()
    }

    private func detach() {
        let client = client
        let target = DeviceView.target(device)
        Task { _ = try? await client.request(.deviceDetach, payload: .object(target)) }
    }

    private func draw(_ frame: DeviceFrameEvent) {
        guard frame.deviceId == device.deviceId, frame.backendId == device.backendId, (frame.format ?? .jpeg) == .jpeg
        else { return }
        let instant = now()
        guard lastAccepted.map({ instant - $0 >= Self.frameGap }) ?? true else { return }
        lastAccepted = instant
        frames.submit(frame.data)
    }
}

@MainActor final class DeviceFrameDecoder {
    typealias Decode = @Sendable (String) async -> UIImage?

    private let decode: Decode
    private let show: @MainActor (UIImage) -> Void
    private var task: Task<Void, Never>?
    private var pending: String?
    private var generation = 0

    init(decode: @escaping Decode = DeviceFrameDecoder.image, show: @escaping @MainActor (UIImage) -> Void) {
        self.decode = decode
        self.show = show
    }

    nonisolated static func image(_ encoded: String) async -> UIImage? {
        await Task.detached(priority: .userInitiated) {
            guard let data = Data(base64Encoded: encoded), let image = UIImage(data: data) else { return nil }
            return image.preparingForDisplay() ?? image
        }.value
    }

    func submit(_ encoded: String) {
        guard task == nil else {
            pending = encoded
            return
        }
        let generation = self.generation
        let decode = self.decode
        task = Task { [weak self] in
            let image = Task.isCancelled ? nil : await decode(encoded)
            self?.finish(image, generation: generation)
        }
    }

    func reset() {
        generation += 1
        pending = nil
        task?.cancel()
    }

    private func finish(_ image: UIImage?, generation: Int) {
        if generation == self.generation, let image { show(image) }
        task = nil
        if let next = pending {
            pending = nil
            submit(next)
        }
    }
}
