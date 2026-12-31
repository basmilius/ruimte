import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import UIKit

/// A page as the machine tells of it.
struct BrowserSessionPage: Equatable {
    let name: String
    let state: BrowserPageState
    var loading = false
    let done: Int
    let total: Int
    var code: String?
}

/// One set of headless browsers an agent has open.
struct BrowserSession: Equatable, Identifiable {
    let id: String
    let nodeID: String
    let address: String?
    let paused: Bool
    let busy: Bool
    let startedAt: Double
    let pages: [BrowserSessionPage]
}

extension BrowserSession {
    init(_ session: BrowserRunSession) {
        id = session.sessionId
        nodeID = session.nodeId
        address = session.address
        paused = session.paused
        busy = session.busy
        startedAt = session.startedAt
        pages =
            session.pages.arrayValue?.compactMap { try? $0.decoded(as: BrowserRunPage.self) }.map { page in
                BrowserSessionPage(
                    // A page in a state this app cannot name is at work, as far as its card can say.
                    name: page.id, state: page.state.stringValue.flatMap(BrowserPageState.init(rawValue:)) ?? .working,
                    loading: page.loading == true, done: Int(page.done), total: Int(page.total), code: page.code)
            } ?? []
    }
}

/// The headless browsers the agents of one machine work in, and how their pages last looked.
@MainActor @Observable
final class BrowserRunStore {
    private(set) var sessions: [BrowserSession] = []
    /// The chats and sessions that wait for a yes to public addresses.
    private(set) var asking: Set<String> = []
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let streamingAllowed: () -> Bool
    /// The last picture of every page, by run, the run looked at last at the end. Only this app holds them, and a run
    /// that ended before it looked has none.
    @ObservationIgnored private var pictures: [(run: String, pages: [String: UIImage])] = []
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.browserRunStatus, as: BrowserRunStatus.self) { [weak self] in self?.receive($0) }],
        read: { [weak self] in
            guard let self, client.machineAnswers(.browserRunStatus),
                let status = try? await client.request(.browserRunStatus).decoded(as: BrowserRunStatus.self)
            else { return }
            receive(status)
        })

    /// Each holds a picture per page, so only the runs a person is likely to scroll back to.
    private static let maxRuns = 8

    init(client: any MachineRequesting, streamingAllowed: @escaping () -> Bool = { true }) {
        self.client = client
        self.streamingAllowed = streamingAllowed
    }

    func start() { live.start() }

    func stop() {
        live.stop()
        sessions = []
        asking = []
    }

    /// Whether the machine sends pictures of its pages at all, and whether a person lets it.
    var films: Bool { client.machineAnswers(.browserRunWatch) }
    var streams: Bool { streamingAllowed() }

    func sessions(of nodeID: String) -> [BrowserSession] { sessions.filter { $0.nodeID == nodeID } }

    func press(_ action: String, sessions: [BrowserSession]) async throws {
        for session in sessions {
            let payload: JSONValue = .object(["action": .string(action), "sessionId": .string(session.id)])
            receive(try await client.request(.browserRunControl, payload: payload).decoded(as: BrowserRunStatus.self))
        }
    }

    func picture(of page: String, run: String) -> UIImage? { pictures.first { $0.run == run }?.pages[page] }

    func remember(_ picture: UIImage, of page: String, run: String) {
        var pages: [String: UIImage] = [:]
        if let index = pictures.firstIndex(where: { $0.run == run }) { pages = pictures.remove(at: index).pages }
        pages[page] = picture
        pictures.append((run, pages))
        if pictures.count > Self.maxRuns { pictures.removeFirst() }
    }

    private func receive(_ status: BrowserRunStatus) {
        let next = (status.sessions.arrayValue ?? [])
            .compactMap { try? $0.decoded(as: BrowserRunSession.self) }.map(BrowserSession.init)
        if next != sessions { sessions = next }
        let waiting = Set(
            (status.approvals.arrayValue ?? []).compactMap { try? $0.decoded(as: BrowserRunApproval.self) }
                .map(\.sessionId))
        if waiting != asking { asking = waiting }
    }
}

/// One page of an agent's browser, live for as long as somebody looks at it.
@MainActor @Observable
final class BrowserPageFilm {
    private(set) var image: UIImage?
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let pause: (Duration) async throws -> Void
    @ObservationIgnored private var waiting: Data?
    @ObservationIgnored private var decoding = false

    /// How soon to ask again for a page that had no picture.
    private static let quiet = Duration.seconds(1)

    init(
        client: any MachineRequesting, image: UIImage? = nil,
        pause: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    ) {
        self.client = client
        self.image = image
        self.pause = pause
    }

    /// Follows the page until the task is cancelled. `drew` hears every picture.
    func follow(sessionID: String, page: String, width: Int, drew: @escaping (UIImage) -> Void) async {
        while !Task.isCancelled {
            guard await watch(sessionID: sessionID, page: page, width: width, drew: drew) else { return }
            do { try await pause(Self.quiet) } catch { return }
        }
    }

    /// One watch, until nobody looks or the link goes. False when this machine shows no pages at all.
    private func watch(sessionID: String, page: String, width: Int, drew: @escaping (UIImage) -> Void) async -> Bool {
        let watchID = UUID().uuidString
        let (ends, over) = AsyncStream<Void>.makeStream()
        let stops = [
            client.subscribeLiveFrames { [weak self] frame in
                guard frame.event == "browserRun.frame", frame.payload["watchId"]?.stringValue == watchID else {
                    return
                }
                self?.show(frame.data, drew: drew)
            },
            // The machine drops the watches of a link that closed.
            client.observeConnection { if !$0 { over.finish() } },
        ]
        defer {
            for stop in stops { stop() }
            waiting = nil
            Task { [client] in
                _ = try? await client.request(.browserRunUnwatch, payload: .object(["watchId": .string(watchID)]))
            }
        }
        do {
            _ = try await client.request(
                .browserRunWatch,
                payload: .object([
                    "watchId": .string(watchID), "sessionId": .string(sessionID), "page": .string(page),
                    "width": .number(Double(width)),
                ]))
        } catch MachineClientError.server(let code, _) {
            // A page that is still starting, or whose browser went, may have a picture later.
            return code == "page-not-live"
        } catch {
            return true
        }
        for await _ in ends {}
        return true
    }

    /// Shows the newest picture; those that came while one was being read are skipped.
    private func show(_ data: Data, drew: @escaping (UIImage) -> Void) {
        waiting = data
        guard !decoding else { return }
        decoding = true
        Task {
            while let next = waiting {
                waiting = nil
                let read = await Task.detached(priority: .userInitiated) {
                    UIImage(data: next).map { $0.preparingForDisplay() ?? $0 }
                }.value
                if let read {
                    image = read
                    drew(read)
                }
            }
            decoding = false
        }
    }
}
