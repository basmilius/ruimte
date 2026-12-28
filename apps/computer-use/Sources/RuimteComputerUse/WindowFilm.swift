import ComputerUseCore
import CoreGraphics
import Foundation
import Synchronization

/// The window an agent works in as live video, for the person who follows it. Like `WindowView` it goes past the
/// agent's queue and touches nothing of its session. It films only while its reader is there, and only the window the
/// agent has at that moment.
@MainActor
final class WindowFilm {
    enum Subject {
        case locked
        case none
        case agent(Agent, AgentScreen, [pid_t: ChromiumMode])
    }

    /// Films at once; each one is a capture and an encoder of its own.
    static let most = 8

    /// How often it looks which window the agent has and where its cursor is.
    private static let beat: Duration = .milliseconds(100)
    private static let retryAfter: Duration = .seconds(1)

    let feed = FilmFeed()
    private let maxWidth: CGFloat
    private let subject: () -> Subject
    private let camera: FilmCamera
    private var aimed: (at: Target, region: CGRect, size: (width: Int, height: Int))?
    private var failedAt: ContinuousClock.Instant?
    private var told: Data?

    /// What a capture was set up for; another one needs setting up again.
    private struct Target: Equatable {
        let window: StackedWindow
        let above: [StackedWindow]
    }

    init(maxWidth: CGFloat, subject: @escaping () -> Subject) {
        self.maxWidth = maxWidth
        self.subject = subject
        camera = FilmCamera(feed: feed)
        feed.onKeyFrameNeeded = { [weak camera] in camera?.requestKeyFrame() }
    }

    func requestKeyFrame() {
        camera.requestKeyFrame()
    }

    func run() async {
        async let filming: Void = camera.run()
        while !feed.ended {
            await look()
            try? await Task.sleep(for: Self.beat)
        }
        await filming
    }

    private func look() async {
        switch subject() {
        case .locked:
            rest()
            tell(["state": "locked"])
        case .none:
            rest()
            tell(["state": "none"])
        case .agent(let agent, let screen, let chromium):
            guard CGPreflightScreenCaptureAccess(), let window = agent.overlay.scenery?.window else {
                rest()
                tell(["state": "none"])
                return
            }
            await aim(at: window)
            guard let aimed else {
                return
            }
            tell(
                WindowView.described(
                    window, of: agent, on: screen, chromium: chromium, region: aimed.region, size: aimed.size,
                    title: WindowCapture.title(of: window.id), point: agent.overlay.scenery?.point
                )
            )
        }
    }

    /// Points the camera at the window as it is now.
    private func aim(at window: StackedWindow) async {
        let target = Target(window: window, above: window.onScreen ? WindowCapture.windowsAbove(window.id, pid: window.pid) : [])
        guard aimed?.at != target else {
            return
        }
        if let failedAt, .now - failedAt < Self.retryAfter {
            return
        }
        do {
            let aim = try await WindowCapture.aim(pid: window.pid, windowID: window.id, windowFrame: window.frame, maxWidth: maxWidth)
            // An encoder works in blocks of two pixels.
            aim.configuration.width = max(2, aim.configuration.width & ~1)
            aim.configuration.height = max(2, aim.configuration.height & ~1)
            camera.point(at: aim)
            aimed = (target, aim.region, (aim.configuration.width, aim.configuration.height))
            failedAt = nil
        } catch {
            rest()
            failedAt = .now
        }
    }

    /// Nothing to film, so nothing is.
    private func rest() {
        aimed = nil
        camera.point(at: nil)
    }

    private func tell(_ view: [String: Any]) {
        guard let json = try? JSONSerialization.data(withJSONObject: view, options: [.sortedKeys, .withoutEscapingSlashes]), json != told else {
            return
        }
        told = json
        feed.send(FilmWire.view(json))
    }
}

/// What a film has to write, handed from the camera and the main actor to the thread of its connection.
final class FilmFeed: Sendable {
    /// How long the reader may be gone before a write finds out.
    static let heartbeat: DispatchTimeInterval = .milliseconds(500)
    /// More than this unread means the reader is stuck, and what comes later is worth more than what waits.
    private static let mostWaiting = 4 * 1024 * 1024

    private struct State {
        var waiting: [Data] = [FilmWire.magic]
        var bytes = 0
        var ended = false
        var skipping = false
        var onKeyFrameNeeded: (@Sendable () -> Void)?
    }

    private let state = Mutex(State())
    private let ready = DispatchSemaphore(value: 0)

    var ended: Bool {
        state.withLock { $0.ended }
    }

    var onKeyFrameNeeded: (@Sendable () -> Void)? {
        get { state.withLock { $0.onKeyFrameNeeded } }
        set { state.withLock { $0.onKeyFrameNeeded = newValue } }
    }

    func send(_ message: Data) {
        state.withLock {
            $0.waiting.append(message)
            $0.bytes += message.count
        }
        ready.signal()
    }

    /// A frame builds on the one before it, so after a dropped one only a key frame goes.
    func sendFrame(_ message: Data, isKey: Bool) {
        let needed = state.withLock { state -> (@Sendable () -> Void)? in
            if state.bytes > Self.mostWaiting {
                state.skipping = true
                return nil
            }
            if state.skipping, !isKey {
                return state.onKeyFrameNeeded
            }
            state.skipping = false
            state.waiting.append(message)
            state.bytes += message.count
            return nil
        }
        needed?()
        ready.signal()
    }

    /// The next bytes to write, a heartbeat when there is nothing, and nil once the film is over. Blocks its thread.
    func next() -> Data? {
        if state.withLock({ $0.waiting.isEmpty }) {
            _ = ready.wait(timeout: .now() + Self.heartbeat)
        }
        return state.withLock { state in
            guard !state.ended else {
                return nil
            }
            guard !state.waiting.isEmpty else {
                return FilmWire.alive
            }
            let chunk = state.waiting.reduce(into: Data()) { $0.append($1) }
            state.waiting = []
            state.bytes = 0
            return chunk
        }
    }

    func end() {
        state.withLock {
            $0.ended = true
            $0.waiting = []
        }
        ready.signal()
    }
}
