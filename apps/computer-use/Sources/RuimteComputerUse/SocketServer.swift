import ComputerUseCore
import Darwin
import Foundation
import Synchronization

/// What a request gets back: one answer, or a film that goes on until its reader leaves.
enum SocketAnswer: Sendable {
    case data(Data)
    case film(FilmFeed)
}

/// Accepts one request per connection: the client writes JSON and half-closes, the server answers and closes.
final class SocketServer: Sendable {
    // Far above any request the daemon sends; the text of a `type` is the largest.
    static let maxRequestBytes = 4 * 1024 * 1024
    // Connections served at once, each on a thread of its own; the next waits in the listen backlog.
    static let maxConnections = 16
    static let requestDeadline: Duration = .seconds(10)
    static let answerDeadline: Duration = .seconds(10)

    private let path: String
    private let handler: @Sendable (Data) async -> SocketAnswer
    private let slots = DispatchSemaphore(value: SocketServer.maxConnections)

    init(path: String, handler: @escaping @Sendable (Data) async -> SocketAnswer) {
        self.path = path
        self.handler = handler
    }

    func start() throws {
        let directory = (path as NSString).deletingLastPathComponent
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        chmod(directory, 0o700)

        if let existing = UnixSocket.connect(to: path) {
            close(existing)
            throw UnixSocket.Failure("another agent already listens on \(path)")
        }
        unlink(path)

        let descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else {
            throw UnixSocket.Failure.system("socket()")
        }
        let bound = try UnixSocket.withAddress(path) { bind(descriptor, $0, $1) }
        guard bound == 0 else {
            let failure = UnixSocket.Failure.system("bind(\(path))")
            close(descriptor)
            throw failure
        }
        chmod(path, 0o600)
        guard listen(descriptor, 16) == 0 else {
            let failure = UnixSocket.Failure.system("listen()")
            close(descriptor)
            throw failure
        }
        let thread = Thread { [self] in
            acceptLoop(descriptor)
        }
        thread.name = "agent-socket"
        thread.start()
    }

    private func acceptLoop(_ listener: Int32) {
        while true {
            let client = accept(listener, nil, nil)
            if client < 0 {
                if errno == EINTR {
                    continue
                }
                // It can fail in passing, such as with no descriptor free, and a loop that ended would leave clients waiting in the backlog.
                NSLog("Ruimte Computer Use: \(UnixSocket.Failure.system("accept()"))")
                Thread.sleep(forTimeInterval: 0.2)
                continue
            }
            // Security boundary: the socket drives input on this Mac, so only this user's processes may use it.
            var uid: uid_t = 0
            var gid: gid_t = 0
            guard getpeereid(client, &uid, &gid) == 0, uid == getuid() else {
                close(client)
                continue
            }
            UnixSocket.disableSigpipe(client)
            slots.wait()
            Thread.detachNewThread { [self] in
                let film = serve(client)
                // A film lasts as long as somebody watches, so it keeps no other request out.
                slots.signal()
                film.map { play($0, to: client) }
                close(client)
            }
        }
    }

    /// Runs on the connection's own thread, so a slow peer blocks that thread and never one of the cooperative pool.
    private func serve(_ client: Int32) -> FilmFeed? {
        let request: Data
        switch UnixSocket.readAll(client, maxBytes: Self.maxRequestBytes, until: .now + Self.requestDeadline) {
        case .complete(let data):
            request = data
        case .tooLarge:
            UnixSocket.writeAll(client, Data(#"{"ok":false,"error":"the request is larger than 4 MiB"}"#.utf8), until: .now + Self.answerDeadline)
            return nil
        case .timedOut, .failed:
            return nil
        }
        let answer = PendingAnswer()
        let handler = self.handler
        Task {
            let given = await handler(request)
            answer.given.withLock { $0 = given }
            answer.ready.signal()
        }
        answer.ready.wait()
        switch answer.given.withLock({ $0 }) {
        case .data(let data):
            UnixSocket.writeAll(client, data, until: .now + Self.answerDeadline)
            return nil
        case .film(let feed):
            return feed
        }
    }

    /// The reader half-closed after its request, so only a failed write tells that it left. The feed therefore always
    /// has something to write within `FilmFeed.heartbeat`.
    private func play(_ feed: FilmFeed, to client: Int32) {
        while let chunk = feed.next() {
            guard UnixSocket.writeAll(client, chunk, until: .now + Self.answerDeadline) else {
                break
            }
        }
        feed.end()
    }
}

/// The handler's answer, handed from its task to the connection's thread once `ready` signals.
private final class PendingAnswer: Sendable {
    let ready = DispatchSemaphore(value: 0)
    let given = Mutex(SocketAnswer.data(Data()))
}
