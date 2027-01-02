import Foundation
import RuimtePulsar

/// What a line of a run of `browser_run` tells, as `browser-runs/run.ts` on the desktop. `open` is the address a call
/// starts at, `run` a call that got to no step at all, and `kept` a browser that stays open since a page never came to
/// the close step.
enum BrowserVerb: String, CaseIterable {
    case click, fill, press, select, hover, scroll, go, back, reload, wait, eval, look, shot, close
    case open, run, kept

    /// Nil for a word that is no step an agent writes.
    fileprivate init?(step word: String?) {
        guard let verb = word.flatMap(Self.init(rawValue:)), ![.open, .run, .kept].contains(verb) else { return nil }
        self = verb
    }
}

/// One thing the browser did.
struct BrowserLine: Equatable {
    enum State { case running, done, failed }

    let verb: BrowserVerb
    /// What it was aimed at; nil when the step does not say, or when it would show typed text.
    let object: String?
    var state: State
    var code: String?
    /// The page it failed on, where others got past it; nil when it is about all of them.
    var page: String?
}

enum BrowserPageState: String {
    case starting, working, idle, failed, missing
}

/// A page of an agent's browser as the card shows it.
struct BrowserCardPage: Identifiable, Equatable {
    /// `chrome`, or `chrome@390x844` for a size of its own.
    let name: String
    /// The session it belongs to; nil while the machine named none.
    let sessionID: String?
    let state: BrowserPageState
    let done: Int
    let total: Int
    /// The session is open and the page did not crash, so it can be watched.
    var live = false
    /// Its address is not there yet, so a picture of it would be of an empty page.
    var loading = false

    var id: String { "\(sessionID ?? "")/\(name)" }
}

/// What the card shows of a run of `browser_run` calls: what the calls say, and for a session that is open what the
/// machine says of it.
struct BrowserRunView {
    /// The host and path of the page, without what a query may hold.
    var address: String?
    var pages: [BrowserCardPage]
    /// The lines each call added, by its id; a call that only waited for the one before adds none.
    var lines: [String: [BrowserLine]]
    /// What it is at now; nil between two calls.
    var now: BrowserLine?
    /// The sessions of these calls that are open.
    var open: [BrowserSession]
    var stopped: Bool

    /// How many steps failed on some page.
    var failed: Int { lines.values.joined().count { $0.state == .failed } }
}

enum ChatBrowserRun {
    static func rowID(_ firstCall: String) -> String { "browser-\(firstCall)" }

    static func takes(_ tool: ChatToolItem) -> Bool { call(of: tool) != nil }

    /// `sessions` is empty for a card the chat went on from, since they are at the calls of a later one.
    static func read(_ tools: [ChatToolItem], sessions: [BrowserSession]) -> BrowserRunView {
        let calls = tools.compactMap { tool in call(of: tool).map { BrowserCall(tool, $0) } }
        return BrowserRunReader(calls).view(sessions)
    }

    static func shortAddress(_ url: String?) -> String? {
        guard let url, let parts = URLComponents(string: url), let scheme = parts.scheme?.lowercased(),
            ["http", "https"].contains(scheme), let host = parts.host?.lowercased(), !host.isEmpty
        else { return nil }
        let port = parts.port.flatMap { $0 == (scheme == "http" ? 80 : 443) ? nil : ":\($0)" } ?? ""
        return host + port + (parts.path == "/" ? "" : parts.percentEncodedPath)
    }

    private static func call(of tool: ChatToolItem) -> ChatMcpCall? {
        ChatMcpCall.of(tool, servers: [RuimteCommandLook.server]).flatMap { $0.tool == "browser_run" ? $0 : nil }
    }
}

private struct BrowserCall {
    let id: String
    let createdAt: Double
    let state: ChatToolState
    let url: String?
    let session: String?
    let browsers: [String]
    let steps: [[String: JSONValue]]
    /// The answer, a line of words between tabs each.
    let answer: [[String]]
    let refusal: String?

    init(_ tool: ChatToolItem, _ call: ChatMcpCall) {
        id = tool.id
        createdAt = tool.createdAt
        state = tool.state
        url = Self.text(call.input["url"])
        session = Self.text(call.input["session"])
        browsers = call.input["browsers"]?.arrayValue?.compactMap(\.stringValue) ?? []
        steps = call.input["steps"]?.arrayValue?.map { $0.objectValue ?? [:] } ?? []
        let output = call.output ?? ""
        answer = output.split(separator: "\n", omittingEmptySubsequences: false).map {
            $0.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
        }
        refusal = output.firstMatch(of: /(?m)^refused[\t ]([a-z-]+)/).map { String($0.1) }
    }

    static func text(_ value: JSONValue?) -> String? {
        value?.stringValue.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }

    /// Every text it filled in, which no line of the card shows.
    var typed: [String] {
        steps.compactMap { Self.text($0["value"])?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    }
}

private struct BrowserRunReader {
    /// How far one page got with the steps of a call.
    private struct Progress {
        let name: String
        /// The address is there; a page it never came to has done no step.
        let opened: Bool
        let done: Int
        let total: Int
        var state: BrowserPageState
        var code: String?

        var runs: Bool { state != .missing }
        var atSteps: Bool { state == .starting || state == .working }
        var broke: Bool { state == .failed && !BrowserRunReader.ended.contains(code ?? "") }
    }

    /// The steps of one call, which a later call with only the session goes on waiting for.
    private struct Batch {
        let id: String
        var session: String?
        let opens: String?
        /// Where the pages were when it answered.
        var ended: String?
        let steps: [(verb: BrowserVerb, object: String?)]
        /// The pages the call named; nil when it runs on all of the session.
        let named: [String]?
        var pages: [Progress]
        var running: Bool
        /// Why the call was refused before any page did something.
        let refused: String?
    }

    /// Ends that nobody did wrong: a person, a limit or the chat ended the session under its page.
    private static let ended: Set<String> = ["stopped", "off", "gone", "idle", "ended"]
    /// What a call that only waits hears of a session that ended under it, as the code its pages would have.
    private static let endedUnder = [
        "stopped": "stopped", "off": "off", "browsers-off": "off", "idle": "idle", "gone": "gone",
        "crashed": "crashed",
    ]
    /// Ends by the person, by Stop or by the switch.
    private static let stopped: Set<String> = ["stopped", "off"]
    /// So short a text sits in half the words of a page, and hides nothing.
    private static let tellingLength = 3

    private let calls: [BrowserCall]
    private var batches: [Batch] = []

    init(_ calls: [BrowserCall]) {
        self.calls = calls
        let typed = calls.flatMap(\.typed)
        for call in calls { add(call, typed: typed) }
    }

    func view(_ sessions: [BrowserSession]) -> BrowserRunView {
        var batches = batches
        let open = openSessions(sessions)
        for session in open {
            guard
                let index = batches.lastIndex(where: { $0.refused == nil && $0.session == session.id })
                    ?? batches.lastIndex(where: { $0.refused == nil && $0.session == nil })
            else { continue }
            batches[index].session = session.id
            let named = batches[index].named
            let own = session.pages.filter { named?.contains($0.name) ?? true }.map { page in
                Progress(
                    name: page.name, opened: !page.loading && page.state != .starting, done: page.done,
                    total: page.total, state: page.state, code: page.code)
            }
            let running = own.filter(\.runs)
            // The machine tells of a new call a moment after the chat does; until then it still counts the steps of the
            // one before.
            if !running.isEmpty, running.allSatisfy({ $0.total == batches[index].steps.count }) {
                batches[index].pages = own
                batches[index].running = batches[index].running || session.busy
            }
        }
        let last = batches.last
        var lines: [String: [BrowserLine]] = [:]
        for batch in batches {
            // A call written wrong did nothing, and the agent writes it again: only when it ends there is there
            // something to say.
            let corrected = batch.id != last?.id && batch.refused?.hasPrefix("bad-") == true
            lines[batch.id] = corrected ? [] : Self.lines(of: batch)
        }
        return BrowserRunView(
            address: open.last?.address ?? batches.lazy.compactMap { $0.ended ?? $0.opens }.last,
            pages: open.isEmpty ? Self.lastPages(batches) : open.flatMap(Self.pages(of:)),
            lines: lines, now: batches.last(where: \.running).flatMap(Self.current),
            open: open,
            stopped: open.isEmpty
                && (Self.stopped.contains(last?.refused ?? "")
                    || last?.pages.contains { Self.stopped.contains($0.code ?? "") } == true)
        )
    }

    // MARK: The calls

    private mutating func add(_ call: BrowserCall, typed: [String]) {
        // A refusal may list the sessions there are, and none of them is the one of this call.
        let answer = call.refusal == nil ? call.answer.first { $0.first == "session" } : nil
        let session = answer?.dropFirst().first ?? call.session
        let ended = ChatBrowserRun.shortAddress(answer?.dropFirst(2).first)
        let pages = call.answer.filter { $0.first == "page" }.compactMap(Self.answered)
        let before = batches.lastIndex { $0.session != nil && $0.session == session && $0.refused == nil }
        if call.steps.isEmpty, call.url == nil, let before {
            wait(call, for: pages, before: before)
            batches[before].ended = ended ?? batches[before].ended
            return
        }
        let known =
            call.browsers.isEmpty ? before.map { batches[$0].pages.map(\.name) } ?? ["chrome"] : call.browsers
        let refused = pages.isEmpty ? call.refusal ?? (call.state == .error ? "other" : nil) : nil
        batches.append(
            Batch(
                id: call.id, session: session, opens: ChatBrowserRun.shortAddress(call.url), ended: ended,
                steps: call.steps.map { Self.step($0, typed: typed) },
                named: call.browsers.isEmpty ? nil : call.browsers,
                pages: !pages.isEmpty
                    ? pages
                    : refused != nil
                        ? []
                        : known.map {
                            Progress(
                                name: $0, opened: call.url == nil, done: 0, total: call.steps.count, state: .starting)
                        },
                running: call.state == .running, refused: refused))
    }

    /// The answer of a call that only waits is about every page of the session, and each of them is at the last call
    /// that ran on it.
    private mutating func wait(_ call: BrowserCall, for pages: [Progress], before: Int) {
        let session = batches[before].session
        let own = batches.indices.filter { batches[$0].session == session && batches[$0].refused == nil }
        for page in pages {
            if let index = own.last(where: { batches[$0].pages.contains { $0.name == page.name } }) {
                batches[index].pages = batches[index].pages.map { $0.name == page.name ? page : $0 }
            } else if batches[before].named == nil {
                batches[before].pages.append(page)
            }
        }
        if let ending = call.refusal.flatMap({ Self.endedUnder[$0] }) {
            for index in own {
                for page in batches[index].pages.indices where batches[index].pages[page].atSteps {
                    batches[index].pages[page].state = .failed
                    batches[index].pages[page].code = ending
                }
            }
        }
        batches[before].running = call.state == .running
    }

    /// `page`, its id, its state, and for one that runs `3/4` with a code when something is up.
    private static func answered(_ words: [String]) -> Progress? {
        guard words.count > 2 else { return nil }
        let state: BrowserPageState
        switch words[2] {
        case "done": state = .idle
        case "failed": state = .failed
        case "waiting": state = .working
        case "missing": state = .missing
        default: return nil
        }
        let count = words.count > 3 ? words[3].split(separator: "/").map { Int($0) ?? 0 } : []
        let at = count.first ?? 0
        let total = count.count > 1 ? count[1] : 0
        let over = state == .idle
        return Progress(
            name: words[1], opened: over || at > 0, done: over ? total : max(0, at - 1), total: total, state: state,
            code: over || words.count < 5 ? nil : words[4])
    }

    private static func step(
        _ fields: [String: JSONValue], typed: [String]
    ) -> (verb: BrowserVerb, object: String?) {
        let verb = BrowserVerb(step: fields["do"]?.stringValue) ?? .run
        if verb == .go { return (verb, ChatBrowserRun.shortAddress(fields["url"]?.stringValue)) }
        // The label of a field is what the agent aimed at and never what it typed, unless it repeats that.
        let label =
            BrowserCall.text(fields["label"])
            ?? (verb == .fill || verb == .select ? BrowserCall.text(fields["name"]) : nil)
        guard let word = label ?? BrowserCall.text(fields["name"]) ?? BrowserCall.text(fields["text"]) else {
            return (verb, nil)
        }
        let shown = word.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let tells = typed.contains { text in
            shown == text || text.count >= tellingLength && shown.contains(text)
                || label == nil && text.contains(shown)
        }
        return (verb, tells ? nil : word)
    }

    // MARK: The lines

    /// What happened with one step over all pages: a line when some page did it, and one per page that could not.
    private static func lines(
        _ step: (verb: BrowserVerb, object: String?), _ pages: [Progress], did: (Progress) -> Bool,
        stands: (Progress) -> Bool
    ) -> [BrowserLine] {
        let failed = pages.filter { stands($0) && $0.broke }
        let all = failed.count == pages.count
        let line = { (state: BrowserLine.State, page: Progress?) in
            BrowserLine(
                verb: step.verb, object: step.object, state: state, code: page?.code, page: all ? nil : page?.name)
        }
        return (pages.contains(where: did) ? [line(.done, nil)] : [])
            + (all ? Array(failed.prefix(1)) : failed).map { line(.failed, $0) }
    }

    private static func lines(of batch: Batch) -> [BrowserLine] {
        if let refused = batch.refused {
            // Refusals the agent goes on from by itself say nothing.
            return refused == "busy" || ended.contains(refused)
                ? [] : [BrowserLine(verb: .run, object: nil, state: .failed, code: refused)]
        }
        let own = batch.pages.filter(\.runs)
        guard !own.isEmpty else { return [] }
        let did = { (page: Progress, index: Int) in page.opened && page.done > index }
        // A page that failed before the close step keeps the browser open, unless it was the browser that went.
        let closed = own.allSatisfy { did($0, batch.steps.count - 1) }
        let kept =
            batch.steps.last?.verb == .close && !own.contains(where: \.atSteps)
            && own.contains { $0.broke && $0.code != "crashed" }
        var lines: [BrowserLine] = []
        if let opens = batch.opens {
            lines += Self.lines((.open, opens), own, did: { $0.opened }, stands: { !$0.opened })
        }
        for (index, step) in batch.steps.enumerated() {
            lines += Self.lines(
                step, own, did: { did($0, index) && (step.verb != .close || closed) },
                stands: { $0.opened && $0.done == index })
        }
        if kept { lines.append(BrowserLine(verb: .kept, object: nil, state: .done)) }
        return lines
    }

    /// What the page that is furthest behind does, since that is what the call waits for.
    private static func current(_ batch: Batch) -> BrowserLine? {
        let busy = batch.pages.filter {
            $0.runs && $0.state != .failed && (!$0.opened || $0.done < batch.steps.count)
        }
        guard let last = busy.min(by: { ($0.opened ? $0.done : -1) < ($1.opened ? $1.done : -1) }) else { return nil }
        let step = last.opened ? batch.steps[last.done] : (.open, batch.opens)
        return BrowserLine(verb: step.verb, object: step.object, state: .running)
    }

    // MARK: The pages

    /// Every page of the session these calls ended in, as the last call that ran on it left it.
    private static func lastPages(_ batches: [Batch]) -> [BrowserCardPage] {
        let session = batches.last { !$0.pages.isEmpty }?.session
        var pages: [Progress] = []
        for page in batches.filter({ $0.session == session }).flatMap(\.pages) {
            if let index = pages.firstIndex(where: { $0.name == page.name }) {
                pages[index] = page
            } else {
                pages.append(page)
            }
        }
        return pages.map { page in
            BrowserCardPage(
                name: page.name, sessionID: session,
                state: page.state == .failed && !page.broke ? .idle : page.state, done: page.done, total: page.total)
        }
    }

    private static func pages(of session: BrowserSession) -> [BrowserCardPage] {
        session.pages.map { page in
            BrowserCardPage(
                name: page.name, sessionID: session.id, state: page.state, done: page.done, total: page.total,
                live: page.state != .missing && page.code != "crashed", loading: page.loading)
        }
    }

    /// A session belongs to these calls when one of them named it, or when a call that has not answered yet opened it.
    private func openSessions(_ sessions: [BrowserSession]) -> [BrowserSession] {
        let named = Set(batches.compactMap(\.session))
        let starting = calls.first { $0.state == .running && $0.session == nil }
        return sessions.filter { session in
            named.contains(session.id) || starting.map { session.startedAt >= $0.createdAt } == true
        }
    }
}
