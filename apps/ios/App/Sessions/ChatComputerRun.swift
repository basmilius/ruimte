import Foundation
import RuimtePulsar

/// What an agent does in the apps of a Mac, in the words a person would use, as `computer/actions.ts` on the desktop.
enum ComputerVerb: String, CaseIterable {
    case look, apps, open, click, type, key, setValue, scroll, drag, menu, read, wait, fill

    /// What each tool does, without `computer_act`, whose input says it.
    fileprivate static let tools: [String: ComputerVerb] = [
        "computer_state": .look, "computer_apps": .apps, "computer_open": .open, "computer_menu": .menu,
        "computer_read": .read, "computer_wait": .wait, "computer_sequence": .fill,
    ]
    fileprivate static let acts: [String: ComputerVerb] = [
        "click": .click, "type": .type, "key": .key, "set-value": .setValue, "scroll": .scroll, "drag": .drag,
    ]

    /// Whether the words name what it was aimed at.
    var aims: Bool {
        switch self {
        case .open, .click, .type, .key, .setValue, .drag, .menu, .read: true
        case .look, .apps, .scroll, .wait, .fill: false
        }
    }
}

struct ComputerApp: Hashable {
    let name: String
    /// Nil while no call named it, such as an app the agent only opened by name.
    let bundleID: String?
}

struct ComputerAction: Identifiable, Equatable {
    enum State {
        case running, done
        /// A call the agent may simply make again, such as one that waited for the person.
        case held
        case failed
    }

    let id: String
    let verb: ComputerVerb
    /// What it was aimed at, in the words of the app; nil when the call does not say, or only typed text would.
    let object: String?
    let app: ComputerApp?
    let state: State
    /// The code of the refusal; nil for a failure that names none.
    let code: String?

    /// The desktop went away under the agent, by a lock or another person at the Mac.
    var lostDesktop: Bool { code == "desktop-unavailable" || code == "desktop-changed" }
}

enum ChatComputerRun {
    static func rowID(_ firstCall: String) -> String { "computer-\(firstCall)" }

    /// The key of a card closed over this call and those before it. A call opened later opens the card again.
    static func closedKey(_ rowID: String, call: String) -> String { "\(rowID):\(call):closed" }

    /// The key of a call that was folded while it kept the card open, which stays as it is.
    static func heldKey(_ rowID: String, call: String) -> String { "\(rowID):\(call):held" }

    static func takes(_ tool: ChatToolItem) -> Bool { call(of: tool) != nil }

    /// `typed` is what the agent typed before this run, which the words of it never tell either.
    static func actions(_ tools: [ChatToolItem], typed: [String] = []) -> [ComputerAction] {
        let calls = tools.compactMap { tool in
            call(of: tool).map { ComputerCall(id: tool.id, state: tool.state, call: $0) }
        }
        var reader = ComputerRunReader(calls, typed: typed)
        return calls.map { reader.read($0) }
    }

    /// Hands every card what the agent typed before it, since a title typed in one run may be chosen from a menu in a
    /// later one. Only what came before, so a finished card stays the row it was.
    @MainActor static func rememberTyped(_ rows: inout [ChatTimelineEntry], of items: [ChatItemState]) {
        let cards = Dictionary(
            rows.indices.filter { rows[$0].kind == .computer }.compactMap { index in
                rows[index].items.first.map { ($0.id, index) }
            }, uniquingKeysWith: { first, _ in first })
        guard !cards.isEmpty else { return }
        var typed: [String] = []
        for item in items {
            if let index = cards[item.id] { rows[index].typedBefore = typed }
            guard let tool = item.item.toolItem, let call = call(of: tool) else { continue }
            typed += ComputerCall(id: tool.id, state: tool.state, call: call).typed
        }
    }

    /// The apps of a run by name, in the order the agent came to them.
    static func apps(_ actions: [ComputerAction]) -> [ComputerApp] {
        var apps: [ComputerApp] = []
        for app in actions.compactMap(\.app) {
            if let index = apps.firstIndex(where: { $0.name == app.name }) {
                if app.bundleID != nil { apps[index] = app }
            } else {
                apps.append(app)
            }
        }
        return apps
    }

    /// The app an action moved to, when the one before it was in another.
    static func switched(_ actions: [ComputerAction], at index: Int) -> ComputerApp? {
        guard let app = actions[index].app, let before = actions[..<index].last(where: { $0.app != nil })?.app,
            before.name != app.name
        else { return nil }
        return app
    }

    private static func call(of tool: ChatToolItem) -> ChatMcpCall? {
        guard let call = ChatMcpCall.of(tool, servers: [RuimteCommandLook.server]),
            call.tool == "computer_act" || ComputerVerb.tools[call.tool] != nil
        else { return nil }
        return call
    }
}

private struct ComputerCall {
    let id: String
    let state: ChatToolState
    let tool: String
    let input: [String: JSONValue]
    let output: String
    /// The answer, a line of words between tabs each.
    let lines: [[String]]

    init(id: String, state: ChatToolState, call: ChatMcpCall) {
        self.id = id
        self.state = state
        tool = call.tool
        input = call.input
        output = call.output ?? ""
        lines = output.components(separatedBy: "\n").map { $0.components(separatedBy: "\t") }
    }

    var verb: ComputerVerb {
        ComputerVerb.tools[tool] ?? input["action"]?.stringValue.flatMap { ComputerVerb.acts[$0] } ?? .click
    }

    /// The text it types, in lowercase.
    var typed: [String] {
        let filled = input["steps"]?.arrayValue?.map { $0["value"] } ?? []
        return ([input["text"], input["value"]] + filled).compactMap { given in
            let text = given?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return text.isEmpty ? nil : text.lowercased()
        }
    }

    func text(_ field: String) -> String? {
        switch input[field] {
        case .string(let text)?: text.isEmpty ? nil : text
        case .number(let number)?: Int(exactly: number).map(String.init) ?? String(number)
        default: nil
        }
    }

    func word(_ index: Int, after lead: String) -> String? {
        guard let line = lines.first(where: { $0.first == lead }), index < line.count else { return nil }
        return line[index]
    }

    /// The app a call says it worked in.
    var answeredName: String? {
        let name = word(2, after: "done") ?? word(1, after: "app")
        return name.flatMap { $0.isEmpty || $0 == "-" ? nil : $0 }
    }
}

/// Reads the calls in order, since a later one may name an element only by the number an earlier one gave it.
private struct ComputerRunReader {
    /// Refusals the agent reads and goes on from by itself, or that only say the person has the Mac.
    private static let held: Set<String> = [
        "awaiting-approval", "busy", "paused", "taken-over", "stopped", "stale-state", "desktop-unavailable",
        "desktop-changed", "not-in-session",
    ]
    /// So short a text sits in half the labels of an app, and tells nothing in one.
    private static let tellingCharacters = 3

    private var apps: [String: ComputerApp] = [:]
    /// What the agent calls an app, by the name the Mac answered with: "Calculator" is "Rekenmachine" on a Dutch one.
    private var names: [String: String] = [:]
    private var labels: [String: [String: String]] = [:]
    private var menuItems: [String: [String: String]] = [:]
    private var typed: [String]

    /// Learns from the whole run first, so an app does not change its name between a call and its answer.
    init(_ calls: [ComputerCall], typed: [String]) {
        self.typed = typed
        for call in calls {
            learnApps(call.lines)
            if call.tool != "computer_apps", let asked = call.text("app"), let answered = call.answeredName {
                names[asked.lowercased()] = answered
            }
        }
    }

    mutating func read(_ call: ComputerCall) -> ComputerAction {
        typed += call.typed
        let verb = call.verb
        let app = verb == .apps ? nil : app(of: call)
        let object = object(of: call, verb: verb, app: app)
        learnLabels(app, call.lines)
        let (state, code) = Self.outcome(of: call)
        return ComputerAction(id: call.id, verb: verb, object: object, app: app, state: state, code: code)
    }

    private mutating func learnApps(_ lines: [[String]]) {
        for line in lines where line.count > 1 && line[0] == "app" && !line[1].isEmpty {
            let bundleID = line.count > 2 && line[2] != "-" ? line[2] : nil
            let app = ComputerApp(name: line[1], bundleID: bundleID)
            for key in line[1...].prefix(3) where key != "-" { apps[key.lowercased()] = app }
        }
    }

    private func app(of call: ComputerCall) -> ComputerApp? {
        let asked = call.text("app")
        guard let name = call.answeredName ?? asked.map({ names[$0.lowercased()] ?? $0 }) else { return nil }
        return apps[name.lowercased()] ?? Self.askedFor(name)
    }

    /// Until the Mac answers, an app asked for by its bundle id goes by the last word of it.
    private static func askedFor(_ name: String) -> ComputerApp {
        guard let match = name.wholeMatch(of: /[\w-]+(?:\.[\w-]+)+\.([\w-]+)/) else {
            return ComputerApp(name: name, bundleID: nil)
        }
        return ComputerApp(name: String(match.1), bundleID: name)
    }

    private mutating func object(of call: ComputerCall, verb: ComputerVerb, app: ComputerApp?) -> String? {
        switch verb {
        case .open: return app?.name
        case .menu: return menuItem(of: call, app: app)
        case .key: return Self.shownKeys(call.input["combo"])
        case .click, .type, .setValue, .drag, .read:
            if let target = call.word(2, after: "target"), target != "-" { return withoutTyped(target) }
            guard let element = call.text("element") ?? call.text("from") else { return nil }
            return withoutTyped(labels[app?.name ?? ""]?[element])
        case .look, .apps, .scroll, .wait, .fill: return nil
        }
    }

    /// The path the Mac says it chose. An item asked for by its number in a listing goes by its title there until then.
    private mutating func menuItem(of call: ComputerCall, app: ComputerApp?) -> String? {
        // A listing line: `  [7] Save (cmd+s) checked disabled >`, with only its title sure to be there.
        let listed = /\s*\[(\d+)\] (.+?)(?: \([^)]*\))?(?: checked)?(?: disabled)?(?: >)?/
        for line in call.lines where line.count > 1 && line[0] == "menu" {
            guard let match = line[1].wholeMatch(of: listed) else { continue }
            menuItems[app?.name ?? "", default: [:]][String(match.1)] = String(match.2)
        }
        guard let asked = call.input["item"]?.arrayValue?.first?.stringValue, !asked.isEmpty else { return nil }
        let chosen = call.lines.first { $0.count > 2 && $0[0] == "detail" && $0[1] == "menu" && !$0[2].isEmpty }?[2]
        let path = chosen ?? (asked.wholeMatch(of: /\d+/) == nil ? asked : menuItems[app?.name ?? ""]?[asked])
        // The Window menu lists documents and messages by a title the agent may have typed, which stands last in the path.
        guard withoutTyped(path?.components(separatedBy: " > ").last) != nil else { return nil }
        return withoutTyped(path)
    }

    /// Keys as a person says them, unless they spell text.
    private static func shownKeys(_ keys: JSONValue?) -> String? {
        let combos = (keys?.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty }
        return combos.isEmpty || combos.contains { $0.count == 1 } ? nil : combos.joined(separator: ", ")
    }

    /// Some apps name a field after what is in it, and what an agent typed is never told in the list.
    private func withoutTyped(_ label: String?) -> String? {
        guard let label else { return nil }
        let shown = label.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let tells = typed.contains {
            $0.contains(shown) || $0.count >= Self.tellingCharacters && shown.contains($0)
        }
        return shown.isEmpty || tells ? nil : label
    }

    private mutating func learnLabels(_ app: ComputerApp?, _ lines: [[String]]) {
        // An element line of a state: `[12] Button "Send" (…)`, in a whole tree or in what changed of it.
        let element = /\[(\d+)\] [^\s"]+ "((?:[^"\\]|\\.)*)"/
        for line in lines where line.count > 1 && line[0] == "tree" {
            guard let match = line[1].firstMatch(of: element) else { continue }
            labels[app?.name ?? "", default: [:]][String(match.1)] = String(match.2).replacing(/\\(.)/) { $0.1 }
        }
    }

    private static func outcome(of call: ComputerCall) -> (ComputerAction.State, String?) {
        if call.state == .running { return (.running, nil) }
        let refusal = /refused[\t ]([a-z-]+)/
        for line in call.output.split(separator: "\n") {
            guard let code = line.prefixMatch(of: refusal).map({ String($0.1) }) else { continue }
            let waits = held.contains(code) || code == "timeout" && call.tool == "computer_wait"
            return (waits ? .held : .failed, code)
        }
        return (call.state == .error || call.lines.contains { $0.first == "stopped" } ? .failed : .done, nil)
    }
}
