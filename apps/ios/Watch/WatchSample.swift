#if DEBUG
    import Foundation
    import RuimteWatchLink
    import RuimteWatchModel

    /// Fixed states to look at a screen without an account, picked with `RUIMTE_WATCH_SAMPLE`. Nothing is sent.
    enum WatchSample: String {
        case home, question, terminal, nothing, list, short, long, diff, shortened, choices, several, reply, compose
        case unreachable, away, offline, checking, sending, allowed, denied, failed, unconfirmed, elsewhere, changed

        static var requested: WatchSample? {
            ProcessInfo.processInfo.environment["RUIMTE_WATCH_SAMPLE"].flatMap(WatchSample.init)
        }

        private static let mac = "mac"
        private static let copy = """
            pg_dump --table=orders --format=custom "$STAGING_URL" > /tmp/orders.dump && psql "$STAGING_URL" -v \
            ON_ERROR_STOP=1 -c "ALTER TABLE orders ADD COLUMN currency text" && bun run migrate --env staging && \
            curl -fsS https://staging.example.com/health
            """

        private static func ago(_ minutes: Double) -> Date { Date(timeIntervalSinceNow: -minutes * 60) }

        private static func approval(
            _ id: String, _ title: String, _ project: String, _ provider: String, waits: Double,
            _ approval: WatchApproval
        ) -> WatchRequest {
            WatchRequest(
                kind: .approval, machineID: mac, nodeID: id, chatID: id, requestID: "r", revision: id, title: title,
                project: project, provider: provider, waitingSince: ago(waits), approval: approval)
        }

        private static let release = approval(
            "release", "Release 0.31", "ruimte", "claude", waits: 1,
            WatchApproval(
                summary: "Build the desktop app", tool: "Bash", command: "bun run --cwd apps/desktop build",
                complete: true))
        private static let orders = approval(
            "orders", "Move orders table", "webshop-api", "codex", waits: 2,
            WatchApproval(summary: "Copy orders to staging and migrate", tool: "Bash", command: copy, complete: true))
        private static let retry = approval(
            "retry", "Checkout retries", "webshop-api", "claude", waits: 3,
            WatchApproval(
                tool: "Edit", path: "src/retry.ts", files: 1, diff: "-const TRIES = 3;\n+const TRIES = 5;",
                complete: true))
        private static let seed = approval(
            "seed", "Seed demo data", "webshop-api", "claude", waits: 5,
            WatchApproval(tool: "Edit", path: "src/seed.ts", files: 14, diff: "+const users = [", complete: false))
        private static let backoff = WatchRequest(
            kind: .question, machineID: mac, nodeID: "retries", chatID: "retries", requestID: "r", revision: "1",
            title: "Checkout retries", project: "webshop-api", provider: "claude", waitingSince: ago(4),
            question: WatchQuestion(
                id: "q", text: "Which backoff should payment retries use?",
                choices: ["Exponential, 5 tries", "Fixed, 3 tries", "No retries"], several: false))
        private static let pr = WatchRequest(
            kind: .terminal, machineID: mac, nodeID: "pr", title: "Review PR 412", project: "webshop-api",
            provider: "codex", waitingSince: ago(9))
        private static let importer = WatchRequest(
            kind: .phone, machineID: mac, nodeID: "importer", chatID: "importer", requestID: "r",
            title: "Plan the importer", project: "field-notes", provider: "claude", waitingSince: ago(6), questions: 3)

        private var requests: [WatchRequest] {
            switch self {
            case .nothing: []
            case .question, .choices: [Self.backoff]
            case .terminal: [Self.pr]
            case .several: [Self.importer]
            case .long: [Self.orders]
            case .diff: [Self.retry]
            case .shortened: [Self.seed]
            default: [Self.release, Self.backoff, Self.pr]
            }
        }

        private var snapshot: WatchSnapshot {
            WatchSnapshot(
                updatedAt: .now,
                machines: [
                    WatchMachine(
                        id: Self.mac, name: "Mac Studio", online: self != .offline,
                        readAt: [.unreachable, .checking].contains(self)
                            ? Self.ago(6) : self == .offline ? Self.ago(14) : .now,
                        voice: true)
                ],
                requests: requests,
                working: [
                    WatchAgent(
                        machineID: Self.mac, nodeID: "pty", title: "Fix flaky PTY test", project: "ruimte",
                        provider: "claude", chatID: "pty", since: Self.ago(12)),
                    WatchAgent(
                        machineID: Self.mac, nodeID: "search", title: "Search by path", project: "field-notes",
                        provider: "codex", chatID: "search", since: Self.ago(4)),
                ],
                finished: [
                    WatchAgent(
                        machineID: Self.mac, nodeID: "hooks", title: "Rename checkout hooks", project: "webshop-api",
                        provider: "claude", chatID: "hooks", since: Self.ago(8), unseen: true),
                    WatchAgent(
                        machineID: Self.mac, nodeID: "invoices", title: "Import old invoices", project: "webshop-api",
                        provider: "claude", chatID: "invoices", since: Self.ago(30), failed: true),
                    WatchAgent(
                        machineID: Self.mac, nodeID: "notes", title: "Write release notes", project: "ruimte",
                        provider: "codex", chatID: "notes", since: Self.ago(63)),
                ])
        }

        var path: [WatchRoute] {
            switch self {
            case .home, .question, .terminal, .nothing, .several, .unreachable, .away: []
            case .list: [.list]
            case .reply, .compose:
                [.reply(Self.hooks)] + (self == .compose ? [.compose(.chat(Self.hooks), "Go ahead")] : [])
            default: requests.first.map { [.request($0.id)] } ?? []
            }
        }

        private static let hooks = WatchAgent(
            machineID: mac, nodeID: "hooks", title: "Rename checkout hooks", project: "webshop-api",
            provider: "claude", chatID: "hooks")

        @MainActor func model() -> WatchModel {
            let model = WatchModel(channel: SampleChannel(sample: self, snapshot: snapshot))
            if self != .away { model.receive(snapshot) }
            let act: WatchDecision? =
                switch self {
                case .sending, .allowed, .failed, .unconfirmed, .elsewhere, .changed: .allow
                case .denied: .deny
                default: nil
                }
            if let act, let request = requests.first {
                Task {
                    await model.activate()
                    await model.open(request)
                    await model.decide(act, on: request)
                }
            }
            return model
        }
    }

    @MainActor private final class SampleChannel: WatchChannel {
        let sample: WatchSample
        let snapshot: WatchSnapshot
        var reachable: Bool { sample != .unreachable && sample != .away }

        init(sample: WatchSample, snapshot: WatchSnapshot) {
            self.sample = sample
            self.snapshot = snapshot
        }

        func send(_ data: Data) async throws -> Data {
            let command = try WatchLink.decode(WatchCommand.self, from: data)
            var outcome = WatchOutcome.done
            if case .now = command.action {
                if sample == .checking { try await Task.sleep(for: .seconds(3_600)) }
                return try WatchLink.encode(WatchReply(commandID: command.id, outcome: .done, snapshot: snapshot))
            }
            if case .chat = command.action {
                let chat = WatchChat(
                    asked: "Rename the checkout hooks and keep the old names working for one release.",
                    answered: """
                        Done. The three hooks now start with `useCheckout`.

                        **Old names**
                        • They still work and log a warning.
                        • I marked them for removal in 2.0.

                        All 48 tests pass.
                        """, shortened: true)
                return try WatchLink.encode(WatchReply(commandID: command.id, outcome: .done, chat: chat))
            }
            switch sample {
            case .sending: try await Task.sleep(for: .seconds(3_600))
            case .failed: throw WatchChannelError.notDelivered
            case .unconfirmed: throw WatchChannelError.noAnswer
            case .elsewhere: outcome = .answered
            case .changed: outcome = .changed
            default: break
            }
            return try WatchLink.encode(WatchReply(commandID: command.id, outcome: outcome))
        }
    }
#endif
