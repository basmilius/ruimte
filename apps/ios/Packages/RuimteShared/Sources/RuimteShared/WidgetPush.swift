import Foundation
import RuimtePulsar

/// Writes what a machine told in a push for the widgets, from the app and from the notification extension alike.
public enum WidgetPush {
    /// The kinds of the widgets that have to draw again.
    public static func apply(_ state: PushWidgetState, machineID: String) -> [String] {
        // Without a first write of the app there are no names, and nobody knows what the other machines do.
        guard let current = NeedsYouWidgetStore.snapshot() else { return [] }
        let projects = ProjectWidgetStore.snapshot()
        let names = Dictionary(
            (projects?.projects ?? []).filter { $0.machineID == machineID }.map { ($0.projectID, $0.name) }
        ) { first, _ in first }
        guard let next = current.applying(state, machineID: machineID, projectNames: names) else { return [] }
        NeedsYouWidgetStore.save(next)
        var kinds: [String] = []
        if !current.says(next) || next.updatedAt.timeIntervalSince(current.updatedAt) >= WidgetAge.old / 4 {
            kinds += [NeedsYouWidgetStore.countKind, NeedsYouWidgetStore.listKind]
        }
        if let projects {
            let views = projects.applying(state, machineID: machineID)
            if !projects.says(views) {
                ProjectWidgetStore.save(views)
                kinds.append(ProjectWidgetStore.kind)
            }
        }
        return kinds
    }
}

extension PushWidgetState {
    /// Since when an agent works in each view that says so.
    var since: [String: Date] {
        Dictionary(
            projects.flatMap(\.working).compactMap { entry in
                entry.since.map { (entry.viewId, Date(timeIntervalSince1970: Double($0) / 1000)) }
            }, uniquingKeysWith: min)
    }
}

/// What an agent asks, in the words the app has for it (`WaitingAsk.line`).
enum WidgetAskLine {
    static func text(_ ask: PushWidgetAsk?, target: PushWidgetProjectWaitingItemTarget) -> String {
        guard let ask, let line = line(ask) else {
            return target == .terminal
                ? String(localized: "Waiting in the terminal", bundle: .module)
                : String(localized: "Waiting for your answer", bundle: .module)
        }
        guard let more = ask.more else { return line }
        return String(localized: "\(line), and \(Int(more)) more", bundle: .module)
    }

    /// Nil for a kind a newer machine added.
    private static func line(_ ask: PushWidgetAsk) -> String? {
        switch ask.kind {
        case "command": String(localized: "Wants to run a command", bundle: .module)
        case "edit": String(localized: "Wants to edit a file", bundle: .module)
        case "question": String(localized: "Asks a question", bundle: .module)
        case "tool": ask.tool.map { String(localized: "Wants to use \($0)", bundle: .module) }
        case "merge":
            ask.hooks.map { String(localized: "Wants to merge, runs \(Int($0)) hooks", bundle: .module) }
                ?? String(localized: "Wants to merge a branch", bundle: .module)
        case "launch": String(localized: "Wants to start a launch", bundle: .module)
        case "secret": String(localized: "Asks for a secret", bundle: .module)
        case "address": String(localized: "Wants to open a public address", bundle: .module)
        case "tunnel": String(localized: "Wants to change a tunnel", bundle: .module)
        case "project": String(localized: "Suggests a project", bundle: .module)
        default: nil
        }
    }
}
