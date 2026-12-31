import Foundation
import Observation
import RuimtePulsar

/// Whether a node that reads live data shows its last reading, or one a failed read left behind.
public enum UiLiveNodeState: Sendable, Equatable {
    case live, stale
}

@MainActor @Observable
public final class UiBlockModel {
    public typealias Request = @MainActor @Sendable (WireRequest, JSONValue) async throws -> JSONValue
    public private(set) var block: JSONValue
    private(set) var result: JSONValue = .object([:])
    /// Whether `nodes` are of this revision of the block, and not what the one before it left until they are read.
    public private(set) var isCurrent = false
    private(set) var values: JSONValue = .object([:])
    public private(set) var readings: [String: JSONValue] = [:]
    /// The choice a person sent. While `reopens`, only as long as one on screen still says what it said, wherever it
    /// stands now.
    public var answer: JSONValue? {
        guard reopens, let pressed else { return pressed }
        guard let place = place(of: pressed) else { return nil }
        return .object((pressed.objectValue ?? [:]).merging(["choiceId": .string(place)]) { $1 })
    }
    private var pressed: JSONValue?
    public private(set) var sending = false
    public private(set) var reading = false
    public private(set) var error: String?
    public private(set) var failedChoiceID: String?
    @ObservationIgnored private var failedShown: JSONValue?
    /// Why that choice did not go through.
    public private(set) var choiceFailure: (any Error)?
    private(set) var connected = false
    private(set) var queryInputsDirty = false
    public private(set) var resolvedLinks: [String: JSONValue] = [:]
    /// The links refused for something that can pass, once there is a reason to ask again.
    private var linksToAsk: Set<String> = []
    /// What the machine read for each open Diff, by node id, dropped with the links when an input changes the block.
    public private(set) var diffs: [String: JSONValue] = [:]
    /// When each query last read successfully, in milliseconds since the epoch; a failed read leaves it as it was.
    public private(set) var lastReadAt: [String: Double] = [:]
    /// The values a live read changed, by `litKey`, each with the read that lit it, so a view lights up once per change.
    public private(set) var lit: [String: Int] = [:]
    @ObservationIgnored private var litGeneration = 0
    @ObservationIgnored private let readInterval: Duration
    /// Nil reads only when asked, so a test drives every read itself.
    @ObservationIgnored private let pollInterval: Duration?
    @ObservationIgnored private let chatID: String
    @ObservationIgnored private let itemID: String
    /// A card outside a chat goes on reading once it was answered, and its next readings may ask something else.
    @ObservationIgnored private let reopens: Bool
    /// Whether the machine reads this block's queries again, so a reading of other values corrects itself.
    @ObservationIgnored private let rereads: Bool
    @ObservationIgnored private let request: Request
    @ObservationIgnored private let interpreter: UiInterpreter
    @ObservationIgnored private var queryValues: [String: JSONValue] = [:]
    @ObservationIgnored private var readTickets: [String: JSONValue] = [:]
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var evaluationGeneration = 0
    /// The places that show the block now, such as a chat in two windows. Held weakly, so one that went without a word
    /// does not keep it reading.
    @ObservationIgnored private var viewers: [Viewer] = []
    private var visible: Bool { viewers.contains { $0.place != nil } }

    private struct Viewer {
        weak var place: AnyObject?
    }

    @ObservationIgnored private var polling: Task<Void, Never>?
    @ObservationIgnored private var lastRead: ContinuousClock.Instant?
    @ObservationIgnored private var awaitingRead: [CheckedContinuation<Void, Never>] = []
    @ObservationIgnored private var finishedReads = 0
    /// What the last press showed, also when its answer never came: the machine may have taken it.
    @ObservationIgnored private var lastPress: [String: JSONValue] = [:]
    /// Whether an error is the machine saying no, so the press it answers was never taken.
    @ObservationIgnored private let refuses: @MainActor (any Error) -> Bool
    @ObservationIgnored private var answersHeard = 0
    /// The checks of links and diffs the machine has not answered yet.
    @ObservationIgnored private var underWay:
        [(type: WireRequest, payload: JSONValue, answer: Task<JSONValue, any Error>)] = []
    @ObservationIgnored private var changes: Task<Void, Never>?
    @ObservationIgnored private var source = ""
    @ObservationIgnored private let inputSettle: Duration
    /// The read a changed input starts once it rested, as the desktop reads it.
    @ObservationIgnored private(set) var inputRead: Task<Void, Never>?

    public init(
        chatID: String, itemID: String, block: JSONValue, interpreter: UiInterpreter = .shared,
        inputSettle: Duration = .milliseconds(300), readInterval: Duration = .seconds(10),
        pollInterval: Duration? = .seconds(10), reopens: Bool = false, rereads: Bool = true,
        refuses: @escaping @MainActor (any Error) -> Bool = { _ in false }, request: @escaping Request
    ) {
        self.chatID = chatID
        self.itemID = itemID
        self.block = block
        self.interpreter = interpreter
        self.inputSettle = inputSettle
        self.readInterval = readInterval
        self.pollInterval = pollInterval
        self.reopens = reopens
        self.rereads = rereads
        self.refuses = refuses
        self.request = request
        if complete, let last = Self.lastResults[resultKey] {
            result = last
            values = last["values"] ?? values
            isCurrent = true
        }
    }

    /// What finished blocks read as the last time, so a chat that opens again has its cards at once.
    private static var lastResults: [String: JSONValue] = [:]
    private static var lastResultKeys: [String] = []

    private var resultKey: String {
        [chatID, itemID, block["id"]?.stringValue ?? "", block["revision"]?.stringValue ?? ""].joined(separator: "\n")
    }

    private func rememberResult() {
        guard complete else { return }
        if Self.lastResults.updateValue(result, forKey: resultKey) == nil { Self.lastResultKeys.append(resultKey) }
        while Self.lastResultKeys.count > 64 { Self.lastResults[Self.lastResultKeys.removeFirst()] = nil }
    }

    /// Answers for a read the daemon never tried; while a value stands they say nothing about it.
    private static let notTried: Set<String> = ["busy", "refresh-limit"]

    /// Refusals of a link that say nothing about the link itself.
    private static let passing: Set<String> = [
        "project-not-open", "projects-not-reachable", "target-unavailable", "read-failed", "stale-read",
    ]

    public var nodes: [JSONValue] { result["nodes"]?.arrayValue ?? [] }

    /// The queries each written node reads, by node id, as `uiNodeQueries` in `@adecore/intelligent-ui` names them.
    var nodeQueries: [String: [String]] {
        (result["nodeQueries"]?.objectValue ?? [:]).mapValues { $0.arrayValue?.compactMap(\.stringValue) ?? [] }
    }

    /// Nil for a node that reads no live data; `stale` while a failed or refused read left its last value.
    public func liveState(sourceID: String) -> UiLiveNodeState? {
        guard let related = nodeQueries[sourceID], !related.isEmpty else { return nil }
        return related.contains { Self.stale(readings[$0]) } ? .stale : .live
    }

    /// Whether changing this written input, or pressing this written Button, can change what a query asks for.
    public func changesQuery(sourceID: String) -> Bool {
        let asked = queries.values.reduce(into: Set<String>()) { Self.references(in: $1["expression"], into: &$0) }
        guard !asked.isEmpty, let written = Self.node(sourceID, in: block["nodes"]?.arrayValue ?? []) else {
            return false
        }
        let bound = (written["bindings"]?.objectValue ?? [:]).values.compactMap(\.stringValue)
        if bound.contains(where: asked.contains) { return true }
        guard let action = written["expressions"]?["action"] else { return false }
        // `@Reset()` without a variable restores them all.
        guard let target = action["args"]?.arrayValue?.first else { return true }
        return target["name"]?.stringValue.map(asked.contains) == true
    }

    /// The machine stored its readings for the values the block starts with, and an answer may stand on others. The
    /// arguments of a query read only declared variables, so nothing reaches them through another query.
    private func queriesAnsweredOnOtherValues(_ answered: JSONValue?) -> [String] {
        guard let answered, answered["revision"] == block["revision"] else { return [] }
        let changed = (answered["values"]?.objectValue ?? [:]).filter { block["defaults"]?[$0.key] != $0.value }
        return queries.compactMap { name, query in
            var read = Set<String>()
            Self.references(in: query["expression"], into: &read)
            return read.contains { changed[$0] != nil } ? name : nil
        }
    }

    private static func references(in expression: JSONValue?, into names: inout Set<String>) {
        if let fields = expression?.objectValue {
            if fields["kind"] == .string("reference"), let name = fields["name"]?.stringValue { names.insert(name) }
            for field in fields.values { references(in: field, into: &names) }
        }
        for part in expression?.arrayValue ?? [] { references(in: part, into: &names) }
    }

    /// The key of a live value in `lit`: a node's own value, or one cell of a table by row and column.
    public static func litKey(nodeID: String, row: Int? = nil, column: String? = nil) -> String {
        guard let row, let column else { return nodeID }
        return "\(nodeID)\n\(row)\n\(column)"
    }

    private static func stale(_ reading: JSONValue?) -> Bool {
        reading?["state"] == .string("failed") || reading?["state"] == .string("refused")
    }
    private var queries: [String: JSONValue] { block["queries"]?.objectValue ?? [:] }
    public var diagnostics: [JSONValue] { result["diagnostics"]?.arrayValue ?? [] }
    /// The block's queries in the order its source declares them, as the desktop reads them. The compiled block
    /// arrives as a dictionary that lost that order, so it comes from the source; what that misses is sorted.
    public var queryNames: [String] {
        let declared = Set(queries.keys)
        var ordered: [String] = []
        for name in Self.declarations(in: source) where declared.contains(name) && !ordered.contains(name) {
            ordered.append(name)
        }
        return ordered + declared.subtracting(ordered).sorted()
    }
    public var complete: Bool { block["complete"]?.boolValue == true && block["revision"]?.stringValue != nil }
    public var canChoose: Bool {
        complete && isCurrent && connected && !sending && !reading && !queryInputsDirty && answer == nil
            && queries.keys.allSatisfy {
                readTickets[$0] != nil && readings[$0]?["state"] != .string("refused")
            }
    }
    public var answerState: String? {
        if sending { return "sending" }
        guard let answer else { return nil }
        return answer["state"]?.stringValue ?? (answer["queued"]?.boolValue == true ? "queued" : "sent")
    }

    /// `source` is the text of the block's fence, which only orders its queries.
    public func update(block: JSONValue, frozen: JSONValue? = nil, answered: JSONValue? = nil, source: String? = nil)
        async
    {
        if let source { self.source = source }
        let replaced = self.block != block
        if replaced { generation += 1 }
        let changed = self.block["id"] != block["id"] || self.block["revision"] != block["revision"]
        // The last result of the same block stands until the new one is there, or its card folds shut meanwhile.
        if self.block["id"] != block["id"] { result = .object([:]) }
        self.block = block
        if changed {
            isCurrent = false
            failedChoiceID = nil
            failedShown = nil
            choiceFailure = nil
            values = .object([:])
            readings = [:]
            queryValues = [:]
            readTickets = [:]
            queryInputsDirty = false
            pressed = nil
            lastPress = [:]
            lastRead = nil
            resolvedLinks = [:]
            diffs = [:]
            lastReadAt = [:]
            lit = [:]
        }
        if let frozen, frozen["revision"] == block["revision"] {
            for (name, reading) in frozen["readings"]?.objectValue ?? [:] where readings[name] == nil {
                readings[name] = reading
                if let value = reading["value"] { queryValues[name] = value }
                if let ticket = reading["readId"] { readTickets[name] = ticket }
                if reading["state"] == .string("fresh"), let at = reading["readAt"]?.numberValue {
                    lastReadAt[name] = at
                }
            }
        }
        if let answered, answered["revision"] == block["revision"] {
            pressed = kept(answered)
            answersHeard += 1
            values = answered["values"] ?? values
        }
        let unseen = rereads ? [] : queriesAnsweredOnOtherValues(answered)
        for name in unseen {
            readings[name] = nil
            queryValues[name] = nil
            readTickets[name] = nil
            lastReadAt[name] = nil
        }
        // The chat itself reads them again, so it does not open on a result without them.
        if await evaluate(), unseen.isEmpty { rememberResult() }
        if let frozen, frozen["revision"] == block["revision"], resolvedLinks.isEmpty,
            (values.objectValue ?? [:]).allSatisfy({ block["defaults"]?[$0.key] == $0.value }),
            (frozen["readings"]?.objectValue ?? [:]).allSatisfy({ $0.value["value"] == queryValues[$0.key] })
        {
            resolvedLinks = frozen["links"]?.objectValue ?? [:]
        }
        if replaced { schedulePolling() }
    }

    /// The machine names a choice by its place and its label, so what the press showed stays with its answer. An answer
    /// that differs from the press is of another one, such as from another device.
    private func kept(_ answered: JSONValue) -> JSONValue {
        guard !lastPress.isEmpty, lastPress.allSatisfy({ [nil, $0.value].contains(answered[$0.key]) }) else {
            return answered
        }
        return .object(lastPress.merging(answered.objectValue ?? [:]) { $1 })
    }

    /// `viewer` is the place that shows the block, or nil where there is only one.
    public func setActive(visible: Bool, connected: Bool, viewer: AnyObject? = nil) {
        if connected && !self.connected { askRefusedLinks() }
        let place = viewer ?? self
        viewers.removeAll { $0.place == nil || $0.place === place }
        // One place that comes or goes does not cut off what is read for another.
        let goesOn = self.visible && connected == self.connected
        if visible { viewers.append(Viewer(place: place)) }
        self.connected = connected
        if !goesOn { schedulePolling() }
    }

    /// The place is gone. The last one to go stops the block.
    public func leave(viewer: AnyObject) {
        viewers.removeAll { $0.place === viewer }
        if !visible { stop() }
    }

    public func change(nodeID: String, prop: String, value: JSONValue) async {
        await change(nodeID: nodeID, prop: prop) { _ in value }
    }

    /// `update` gets the binding's value as the changes before it left it, so a fast second tap builds on the first.
    public func change(nodeID: String, prop: String, update: @escaping @MainActor (JSONValue?) -> JSONValue) async {
        await serialized {
            let current = Self.node(nodeID, in: self.nodes)?["bindings"]?[prop]?["value"]
            let change: JSONValue = .object([
                "nodeId": .string(nodeID), "prop": .string(prop), "value": update(current),
            ])
            await self.apply(change: change)
        }
    }

    /// Runs the local action of a Button: it changes local values only, like any input.
    public func act(nodeID: String) async {
        await serialized { await self.apply(action: nodeID) }
    }

    /// `label` is what the choice reads as, for the line that names it once another row took its place.
    public func choose(nodeID: String, label: String? = nil) async {
        guard canChoose else { return }
        await send(choice: nodeID, label: label)
        guard failedChoiceID != nil else { return }
        // The machine may have refused the readings the choice was made from, and every retry would send the same ones.
        await readAgain()
    }

    private func readAgain() async {
        let before = finishedReads
        // A refresh is refused while one is under way, and that one brings the readings this asks for unless it is cut
        // off. Another waiter may then have started the next.
        while reading {
            await withCheckedContinuation { awaitingRead.append($0) }
            guard finishedReads == before else { return }
        }
        lastRead = nil
        await refresh()
    }

    /// What stands where a choice does: its row, since the place of a row in a live list says nothing about which row
    /// it is, or the choice alone outside a list.
    public func shown(choice nodeID: String) -> JSONValue? {
        func row(_ nodes: [JSONValue], of place: String) -> [JSONValue]? {
            guard nodes.contains(where: { Self.node(nodeID, in: [$0]) != nil }) else { return nil }
            let mine = nodes.filter { Self.place($0) == place }
            if mine.contains(where: { Self.node(nodeID, in: [$0]) != nil }) { return mine }
            return nodes.lazy.compactMap { row($0["children"]?.arrayValue ?? [], of: place) }.first
        }
        guard let choice = Self.node(nodeID, in: nodes) else { return nil }
        let place = Self.place(choice)
        guard !place.isEmpty, let row = row(nodes, of: place) else { return choice["props"] }
        return .array(row)
    }

    /// Whether this choice is on its way to the machine, and its place still shows what the person pressed.
    public func sends(_ nodeID: String) -> Bool {
        guard sending else { return false }
        if reopens { return place(of: .object(lastPress)) == nodeID }
        return lastPress["choiceId"]?.stringValue == nodeID && stands(lastPress["shown"], at: nodeID)
    }

    /// Whether the person sent this choice, and its place still shows what they pressed. `label` is what that place
    /// reads as now, the only thing to compare where this phone does not know the press.
    public func chose(_ nodeID: String, label: String? = nil) -> Bool {
        guard let answer, answer["choiceId"]?.stringValue == nodeID else { return false }
        if reopens { return true }
        if let label, let sent = answer["label"]?.stringValue, label != sent { return false }
        return stands(answer["shown"], at: nodeID)
    }

    /// What tells a choice from another wherever it stands: its label with the context it sends, or all its row shows
    /// where it sends none.
    public func says(choice nodeID: String) -> JSONValue? {
        guard let choice = Self.node(nodeID, in: nodes) else { return nil }
        guard let context = choice["props"]?["context"], context != .null else {
            return shown(choice: nodeID).map { .array([Self.withoutIDs($0), Self.withoutIDs(choice)]) }
        }
        return .array([context, Self.withoutIDs(choice["children"] ?? .null)])
    }

    private func place(of pressed: JSONValue) -> String? {
        guard let id = pressed["choiceId"]?.stringValue else { return nil }
        guard let said = pressed["says"], said != .null, says(choice: id) != said else { return id }
        let alike = Self.choices(in: nodes).filter { says(choice: $0) == said }
        return alike.count == 1 ? alike[0] : nil
    }

    private static func choices(in nodes: [JSONValue]) -> [String] {
        nodes.flatMap { node in
            (node["type"] == .string("Choice") ? [node["id"]?.stringValue].compactMap(\.self) : [])
                + choices(in: node["children"]?.arrayValue ?? [])
        }
    }

    /// The id of a node in a list holds its place there.
    private static func withoutIDs(_ value: JSONValue) -> JSONValue {
        switch value {
        case .array(let nodes): return .array(nodes.map(withoutIDs))
        case .object(var node):
            node["id"] = nil
            if let children = node["children"] { node["children"] = withoutIDs(children) }
            return .object(node)
        default: return value
        }
    }

    public func failed(_ nodeID: String) -> Bool {
        answer == nil && failedChoiceID == nodeID && stands(failedShown, at: nodeID)
    }

    /// Which row of a list a node was drawn for, which the interpreter writes behind its id; empty outside a list.
    private static func place(_ node: JSONValue) -> String {
        guard let id = node["id"]?.stringValue, let source = node["sourceId"]?.stringValue else { return "" }
        return String(id.dropFirst(source.count))
    }

    private func stands(_ pressed: JSONValue?, at nodeID: String) -> Bool {
        guard let pressed, pressed != .null else { return true }
        return pressed == shown(choice: nodeID)
    }

    private func send(choice nodeID: String, label: String?) async {
        sending = true
        failedChoiceID = nil
        choiceFailure = nil
        let shown = shown(choice: nodeID)
        let press = [
            "choiceId": .string(nodeID), "shown": shown, "says": says(choice: nodeID),
            "label": label.map(JSONValue.string), "values": values,
        ].compactMapValues(\.self)
        lastPress = press
        let revision = block["revision"]
        let blockID = block["id"]
        let heard = answersHeard
        defer { sending = false }
        do {
            let response = try await request(.chatUiChoice, payload(["choiceId": .string(nodeID)]))
            guard revision == block["revision"], blockID == block["id"] else { return }
            // The machine says the same to a choice another device made first, whose own answer came in meanwhile.
            if reopens || heard == answersHeard {
                let state = response["queued"]?.boolValue == true ? "queued" : "sent"
                pressed = .object(press.merging(["state": .string(state)]) { $1 })
            }
            error = nil
        } catch {
            guard revision == block["revision"], blockID == block["id"] else { return }
            if refuses(error) { lastPress = [:] }
            failedShown = shown
            failedChoiceID = nodeID
            choiceFailure = error
            self.error = String(describing: error)
        }
    }

    public func link(nodeID: String) async throws -> JSONValue {
        guard complete, connected else { throw UiInterpreterError.invalid("UI link unavailable") }
        // The daemon derives the target from its stored node and rechecks project access on every open.
        let current = generation
        let response = try await askOnce(.uiLink, payload(["nodeId": .string(nodeID)]))
        guard current == generation else { throw CancellationError() }
        resolvedLinks[nodeID] = response
        linksToAsk.remove(nodeID)
        return response
    }

    /// Hands the same question the answer that is on its way: a view that draws again starts its checks anew while the
    /// one before still waits.
    private func askOnce(_ type: WireRequest, _ payload: JSONValue) async throws -> JSONValue {
        if let asked = underWay.first(where: { $0.type == type && $0.payload == payload }) {
            return try await asked.answer.value
        }
        let answer = Task { [request] in try await request(type, payload) }
        underWay.append((type, payload, answer))
        defer { underWay.removeAll { $0.answer == answer } }
        return try await answer.value
    }

    /// The link a person tapped, read once more where the readings it was asked with had passed. The next readings may
    /// put another row in its place, which nobody tapped.
    public func follow(nodeID: String) async throws -> JSONValue {
        let tapped = target(of: nodeID)
        let response = try await link(nodeID: nodeID)
        guard response["code"] == .string("stale-read") else { return response }
        await readAgain()
        guard target(of: nodeID) == tapped else { return response }
        return try await link(nodeID: nodeID)
    }

    /// What a node links to, by the props `link` of the catalog names. The rest of its row may change meanwhile.
    private func target(of nodeID: String) -> [String: JSONValue]? {
        guard let node = Self.node(nodeID, in: nodes) else { return nil }
        let names: Set = ["id", "node", "path", "file", "line", "start", "sha"]
        return (node["props"]?.objectValue ?? [:]).filter { names.contains($0.key) }
            .merging(["type": node["type"] ?? .null]) { $1 }
    }

    /// Whether nobody knows yet what this link is, or its last answer may have passed.
    public func asksLink(_ nodeID: String) -> Bool { resolvedLinks[nodeID] == nil || linksToAsk.contains(nodeID) }

    private func askRefusedLinks() {
        let refused = resolvedLinks.filter { Self.passing.contains($0.value["code"]?.stringValue ?? "") }
        linksToAsk.formUnion(refused.keys)
    }

    /// Checks the links `open` names until each has a reading. One whose check failed is asked again after a pause that
    /// doubles, up to five minutes, since nothing else would ask for it.
    public func checkLinks(pause: Duration = .seconds(10), _ open: @MainActor () -> [String]) async {
        var pause = pause
        while !Task.isCancelled {
            for id in open() {
                guard !Task.isCancelled else { return }
                _ = try? await link(nodeID: id)
            }
            guard !open().isEmpty else { return }
            do { try await Task.sleep(for: pause) } catch { return }
            pause = min(pause * 2, .seconds(300))
        }
    }

    /// Reads the change an open Diff shows, which the daemon takes from git for the path of its stored node. A read
    /// that fails on an open link stands as a refusal; one a dropped link ended is asked again on the next link.
    public func readDiff(nodeID: String) async {
        guard complete, connected else { return }
        let current = generation
        var response: JSONValue?
        do {
            response = try await askOnce(.uiDiff, payload(["nodeId": .string(nodeID)]))
        } catch is CancellationError {
            return
        } catch {
            if connected { response = .object(["state": .string("refused")]) }
        }
        guard current == generation, let response else { return }
        diffs[nodeID] = response
    }

    public func refresh() async {
        guard visible, connected, complete, !reading, !queries.isEmpty else { return }
        let now = ContinuousClock.now
        if let lastRead, lastRead.duration(to: now) < readInterval { return }
        lastRead = now
        reading = true
        let current = generation
        let queriedValues = values
        let previousQueryValues = queryValues
        let before = isCurrent ? liveProps() : [:]
        var allFresh = true
        let live = { self.visible && self.connected && current == self.generation && !Task.isCancelled }
        defer {
            reading = false
            // A read that was cut off brought nothing, so the next one does not wait out the interval.
            if live() { finishedReads += 1 } else { lastRead = nil }
            awaitingRead.forEach { $0.resume() }
            awaitingRead = []
        }
        for name in queryNames.prefix(8) {
            guard live() else { return }
            do {
                let response = try await request(.uiQuery, payload(["query": .string(name)]))
                guard live() else { return }
                // The next refresh tries again; until then the value and any real reason it failed stay as they are.
                if response["state"] == .string("failed"), let code = response["code"]?.stringValue,
                    Self.notTried.contains(code), readTickets[name] != nil
                {
                    allFresh = false
                    continue
                }
                readings[name] = response
                if response["state"] == .string("fresh"), let ticket = response["readId"], let value = response["value"]
                {
                    queryValues[name] = value
                    readTickets[name] = ticket
                    if let at = response["readAt"]?.numberValue { lastReadAt[name] = at }
                } else {
                    allFresh = false
                }
            } catch {
                guard live() else { return }
                allFresh = false
                readings[name] = .object([
                    "state": .string("failed"), "readAt": .number(Date.now.timeIntervalSince1970 * 1000),
                    "reason": .string(String(describing: error)),
                ])
            }
        }
        await evaluate()
        light(since: before)
        if previousQueryValues != queryValues {
            resolvedLinks = [:]
            diffs = [:]
        }
        askRefusedLinks()
        if allFresh, queriedValues == values { queryInputsDirty = false }
    }

    private func liveProps() -> [String: (type: String, props: JSONValue)] {
        let bound = nodeQueries
        var props: [String: (type: String, props: JSONValue)] = [:]
        func walk(_ nodes: [JSONValue]) {
            for node in nodes {
                if let id = node["id"]?.stringValue, node["error"] == nil,
                    bound[node["sourceId"]?.stringValue ?? id] != nil
                {
                    props[id] = (node["type"]?.stringValue ?? "", node["props"] ?? .null)
                }
                walk(node["children"]?.arrayValue ?? [])
            }
        }
        walk(nodes)
        return props
    }

    /// Lights what a read changed: a Stat's value, and a table's cells while its rows are the ones it had, since an
    /// added row moves every row under it. A value still dimmed by a failed read waits for the read that recovers.
    private func light(since before: [String: (type: String, props: JSONValue)]) {
        var changed: [String] = []
        for (id, now) in liveProps() {
            guard let was = before[id], liveState(sourceID: sourceID(of: id)) == .live else { continue }
            switch now.type {
            case "Stat":
                if was.props["value"] != now.props["value"] { changed.append(Self.litKey(nodeID: id)) }
            case "Table":
                guard let old = was.props["rows"]?.arrayValue, let new = now.props["rows"]?.arrayValue,
                    old.count == new.count
                else { continue }
                for (row, cells) in new.enumerated() {
                    for (column, value) in cells.objectValue ?? [:] where old[row][column] != value {
                        changed.append(Self.litKey(nodeID: id, row: row, column: column))
                    }
                }
            default: continue
            }
        }
        guard !changed.isEmpty else { return }
        litGeneration += 1
        for key in changed { lit[key] = litGeneration }
    }

    private func sourceID(of id: String) -> String {
        func find(_ nodes: [JSONValue]) -> String? {
            for node in nodes {
                if node["id"]?.stringValue == id { return node["sourceId"]?.stringValue ?? id }
                if let found = find(node["children"]?.arrayValue ?? []) { return found }
            }
            return nil
        }
        return find(nodes) ?? id
    }

    public func stop() {
        viewers = []
        generation += 1
        evaluationGeneration += 1
        polling?.cancel()
        inputRead?.cancel()
        inputRead = nil
    }

    private func serialized(_ work: @escaping @MainActor () async -> Void) async {
        let previous = changes
        let next = Task { @MainActor in
            await previous?.value
            await work()
        }
        changes = next
        await next.value
    }

    private func apply(change: JSONValue? = nil, action: String? = nil) async {
        guard complete, isCurrent, answer == nil, !sending else { return }
        let previous = values
        generation += 1
        // A change the interpreter refuses leaves the block as it was; only a block that cannot be read says so.
        guard await evaluate(change: change, action: action, reportsFailure: false), previous != values else { return }
        resolvedLinks = [:]
        diffs = [:]
        guard !queries.isEmpty else { return }
        queryInputsDirty = true
        inputRead?.cancel()
        inputRead = Task { [weak self, inputSettle] in
            do { try await Task.sleep(for: inputSettle) } catch { return }
            while self?.reading == true {
                do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
            }
            guard let self, !Task.isCancelled else { return }
            self.lastRead = nil
            await self.refresh()
        }
    }

    @discardableResult
    private func evaluate(change: JSONValue? = nil, action: String? = nil, reportsFailure: Bool = true) async -> Bool {
        evaluationGeneration += 1
        let current = evaluationGeneration
        do {
            let result = try await interpreter.evaluate(
                block: block, values: values, queries: .object(queryValues), change: change, action: action)
            guard current == evaluationGeneration else { return false }
            self.result = result
            isCurrent = true
            values = result["values"] ?? .object([:])
            error = nil
            return true
        } catch is CancellationError {
            // A view that went away or a newer compile canceled this one; it says nothing about the block.
            return false
        } catch {
            guard current == evaluationGeneration, reportsFailure else { return false }
            if !isCurrent { result = .object([:]) }
            isCurrent = true
            self.error = String(describing: error)
            return false
        }
    }

    private static func declarations(in source: String) -> [String] {
        source.matches(of: /(\$[A-Za-z_][A-Za-z0-9_]*)\s*=\s*@Query\b/).map { String($0.output.1) }
    }

    private static func node(_ id: String, in nodes: [JSONValue]) -> JSONValue? {
        for node in nodes {
            if node["id"]?.stringValue == id { return node }
            if let found = Self.node(id, in: node["children"]?.arrayValue ?? []) { return found }
        }
        return nil
    }

    private func payload(_ extra: [String: JSONValue]) -> JSONValue {
        .object(
            extra.merging(
                [
                    "chatId": .string(chatID), "itemId": .string(itemID), "blockId": block["id"] ?? .null,
                    "revision": block["revision"] ?? .null, "values": values, "reads": .object(readTickets),
                ], uniquingKeysWith: { _, identity in identity }))
    }

    private func schedulePolling() {
        let previous = polling
        previous?.cancel()
        guard visible, connected, complete, !queries.isEmpty, let pollInterval else { return }
        polling = Task { [weak self] in
            // Until the canceled read has ended, a refresh is refused because one is under way.
            await previous?.value
            while !Task.isCancelled {
                guard let self else { return }
                await self.refresh()
                do { try await Task.sleep(for: pollInterval) } catch { return }
            }
        }
    }
}
