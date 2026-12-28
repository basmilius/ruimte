import AppKit
import ApplicationServices
import ComputerUseCore

enum Response {
    static func success(_ result: [String: Any]) -> Data {
        encode(["ok": true, "result": result])
    }

    static func failure(_ message: String, code: String? = nil) -> Data {
        var object: [String: Any] = ["ok": false, "error": message]
        if let code {
            object["code"] = code
        }
        return encode(object)
    }

    static func failure(_ error: AgentError) -> Data {
        failure(error.message, code: error.code)
    }

    private static func encode(_ object: [String: Any]) -> Data {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else {
            return Data(#"{"ok":false,"error":"the agent could not encode its answer"}"#.utf8)
        }
        return data
    }
}

/// The app itself: it lets requests in, gives each agent a session of its own, and keeps what those sessions share,
/// which is the desktop, the front of the Mac, the menu bar item and the hot keys.
@MainActor
final class Helper {
    /// Tells a daemon that the handles it remembers came from another run of this app, which numbers from 0 again.
    static let instance = UUID().uuidString

    let home: Home
    let gate = FrontGate()
    let bar = SessionBar()
    let windows = WindowKeeper()
    let screen: AgentScreen
    /// The first handle an agent may give out per app. Shared, so a number never means another element to an agent
    /// whose session was dropped in between.
    private(set) var nextHandle: [pid_t: Int] = [:]
    var chromium: [pid_t: ChromiumMode] = [:]
    /// Never inspected itself, so an agent that comes after a lock starts with a copy that asks for a fresh state.
    private var desktop = DesktopSession()
    private var agents: [String: Agent] = [:]
    private var films: [String: WindowFilm] = [:]
    private(set) var quitting = false

    init(home: Home) {
        self.home = home
        screen = AgentScreen(path: home.movedWindowsPath, windows: windows)
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 1.5)
        observeDesktop()
        windows.onAppear = { [weak self] pid in
            self?.screen.windowAppeared(in: pid)
        }
        Task {
            await screen.recover()
        }
    }

    // A helper started after a switch may have missed the notification.
    var desktopAvailable: Bool {
        guard !desktop.unavailable, let session = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
        return session[kCGSessionOnConsoleKey] as? Bool == true
            && session[kCGSessionLoginDoneKey] as? Bool == true
            && NSWorkspace.shared.frontmostApplication?.bundleIdentifier != "com.apple.loginwindow"
    }

    func gaveHandles(to pid: pid_t, upTo next: Int) {
        nextHandle[pid] = max(nextHandle[pid] ?? 0, next)
    }

    func prepareForTermination() {
        guard !quitting else { return }
        quitting = true
        for agent in agents.values {
            agent.cancelAll()
        }
        for film in films.values {
            film.feed.end()
        }
        screen.leaveNow()
    }

    func answer(_ data: Data) async -> SocketAnswer {
        if let refusal = authenticate(data) {
            return .data(Response.failure(refusal, code: "home-refused"))
        }
        guard !quitting else {
            return .data(Response.failure("the Computer Use helper is quitting"))
        }
        do {
            let request = try JSONDecoder().decode(Request.self, from: data)
            return request.command == "film" ? film(request) : .data(await handle(request))
        } catch {
            return .data(Response.failure("malformed request: \(error)"))
        }
    }

    /// Films the window of an agent until the caller closes its connection.
    private func film(_ request: Request) -> SocketAnswer {
        guard let agent = request.agent, let id = request.film, films[id] == nil else {
            return .data(Response.failure("a film needs an agent and a name of its own"))
        }
        guard films.count < WindowFilm.most else {
            return .data(Response.failure("too many windows are being filmed", code: "too-many-films"))
        }
        let film = WindowFilm(maxWidth: WindowView.maxWidth(request.width)) { [weak self] in
            guard let self, desktopAvailable else {
                return .locked
            }
            return agents[agent].map { .agent($0, screen, chromium) } ?? .none
        }
        films[id] = film
        Task {
            await film.run()
            films[id] = nil
        }
        return .film(film.feed)
    }

    private func handle(_ request: Request) async -> Data {
        if let action = SessionAction(rawValue: request.command) {
            if action == .stop, request.agent == nil {
                bar.stopAll()
            }
            for agent in addressed(by: request) {
                agent.overlay.press(action)
            }
            return Response.success(sessions(for: request))
        }
        switch request.command {
        case "doctor":
            var result = Permissions.doctor(prompt: (request.prompt ?? true) && desktopAvailable, only: request.grant)
            result.merge(sessions(for: request)) { _, new in new }
            result["desktop"] = ["token": desktop.token, "unavailable": !desktopAvailable] as [String: Any]
            result["sequence"] = Agent.supportsSequence
            result["privateAPI"] = PrivateAPI.report
            result["agentScreen"] = screen.report
            return Response.success(result)
        case "apps":
            do {
                guard desktopAvailable else { throw AgentError.desktopUnavailable }
                try desktop.checkToken(request.desktopToken)
                try request.checkDeadline(nowMs: Date().timeIntervalSince1970 * 1000)
                return Response.success(Targets.list())
            } catch let error as AgentError {
                return Response.failure(error)
            } catch {
                return Response.failure("\(error)")
            }
        case "view":
            guard desktopAvailable else {
                return Response.success(["state": "locked"])
            }
            guard let agent = request.agent.flatMap({ agents[$0] }) else {
                return Response.success(["state": "none"])
            }
            return Response.success(await WindowView.of(agent, on: screen, chromium: chromium, width: request.width, since: request.since))
        case "film-key":
            request.film.flatMap { films[$0] }?.requestKeyFrame()
            return Response.success([:])
        case "to-agent-screen":
            guard desktopAvailable else {
                return Response.failure(.desktopUnavailable)
            }
            do {
                try await request.agent.flatMap { agents[$0] }?.moveToAgentScreen()
                return Response.success(sessions(for: request))
            } catch let error as AgentError {
                return Response.failure(error)
            } catch {
                return Response.failure("\(error)")
            }
        case "close-agent-screen":
            await screen.sendAllHome()
            return Response.success([:])
        case "icon":
            return Response.success(["image": Targets.icon(of: request.app ?? "")?.base64EncodedString() ?? NSNull()] as [String: Any])
        case "quit":
            prepareForTermination()
            Task {
                try? await Task.sleep(for: .milliseconds(150))
                NSApp.terminate(nil)
            }
            return Response.success(["stopped": true])
        case "presence":
            if desktop.unavailable && request.state != "end" {
                return Response.success(["session": false, "shown": NSNull()])
            }
            return agent(for: request).presence(request)
        case "clear-stop":
            // The daemon tells the stopped agent itself, so another agent it serves is not refused for that stop.
            for agent in addressed(by: request) {
                agent.overlay.clearStop()
            }
            return Response.success(sessions(for: request))
        case let command where Agent.commands.contains(command):
            return await agent(for: request).run(request)
        default:
            return Response.failure("unknown command \"\(request.command)\"")
        }
    }

    /// The session of the agent a request names; one that names none shares a session with every other such caller.
    private func agent(for request: Request) -> Agent {
        let id = request.agent ?? ""
        if let known = agents[id] {
            if let tag = request.tag {
                known.overlay.tag = tag
            }
            return known
        }
        agents = agents.filter { !$0.value.isSpent }
        let agent = Agent(id: id, helper: self, desktop: desktop)
        agent.overlay.tag = request.tag ?? AgentTag()
        agents[id] = agent
        return agent
    }

    /// What a press is about: one agent, or all of them for a request that names none.
    private func addressed(by request: Request) -> [Agent] {
        request.agent.map { id in agents[id].map { [$0] } ?? [] } ?? Array(agents.values)
    }

    /// `session` for a caller that knows of one, `sessions` for one that tells agents apart.
    private func sessions(for request: Request) -> [String: Any] {
        let all = agents.values.sorted { $0.id < $1.id }
        let named = request.agent.map { id in all.first { $0.id == id } } ?? all.first { $0.overlay.control.isActive } ?? all.first
        return [
            "session": (named?.overlay.control ?? SessionControl()).summary,
            "sessions": all.map { $0.overlay.control.summary.merging(["agent": $0.id]) { _, new in new } },
            "stops": bar.stops,
            "instance": Self.instance,
        ]
    }

    private func observeDesktop() {
        let workspace = NSWorkspace.shared.notificationCenter
        let distributed = DistributedNotificationCenter.default()
        // The distributed signals are advisory. A lock invalidates work, an unlock never
        // authorizes a write. Neither the screen waking nor a quiet input device is an unlock.
        let changes: [(NotificationCenter, Notification.Name, DesktopSession.Change)] = [
            (workspace, NSWorkspace.sessionDidResignActiveNotification, .leftConsole),
            (workspace, NSWorkspace.sessionDidBecomeActiveNotification, .returnedToConsole),
            (distributed, Notification.Name("com.apple.screenIsLocked"), .locked),
            (distributed, Notification.Name("com.apple.screenIsUnlocked"), .unlocked),
        ]
        for (center, name, change) in changes {
            center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self else {
                        return
                    }
                    self.desktop.receive(change)
                    for agent in self.agents.values {
                        agent.desktopChanged(to: self.desktop)
                    }
                }
            }
        }
    }

    /// Security boundary: this app holds Accessibility and Screen Recording, so a caller has to prove it is the
    /// Ruimte of this home the same way a local process proves it to the daemon.
    private func authenticate(_ data: Data) -> String? {
        guard let secret = LocalSecret.read(at: home.secretPath) else {
            return "refused: there is no local secret at \(home.secretPath) yet; the daemon writes it on its first start"
        }
        guard let credential = try? JSONDecoder().decode(Credential.self, from: data),
              let presented = credential.secret,
              LocalSecret.matches(presented, secret) else {
            return "refused: the request does not carry the local secret of \(home.path)"
        }
        return nil
    }
}
