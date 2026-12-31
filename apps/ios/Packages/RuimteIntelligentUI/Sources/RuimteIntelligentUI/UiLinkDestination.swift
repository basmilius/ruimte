import Foundation
import RuimtePulsar

public enum UiLinkDestination: Equatable, Sendable {
    case file(path: String, line: Int?)
    case diff(cwd: String, path: String, staged: Bool, conflicted: Bool)
    case commit(cwd: String, sha: String)
    case node(projectID: String, viewID: String, nodeID: String)

    /// `nodesAnywhere` takes a Node of any project the machine names, as a card on Home stands in none. Everything else
    /// has to lie in `projectID`.
    public static func parse(_ reading: JSONValue, projectID: String?, nodesAnywhere: Bool = false) -> Self? {
        guard reading["state"] == .string("chip"), let target = reading["target"],
            let place = reading["projectId"]?.stringValue, !place.isEmpty,
            place == projectID || (nodesAnywhere && target["type"] == .string("Node"))
        else { return nil }
        switch target["type"]?.stringValue {
        case "File":
            guard let path = target["path"]?.stringValue, !path.isEmpty else { return nil }
            var line: Int?
            if let value = target["line"]?.numberValue {
                guard value.isFinite, value > 0, value < Double(Int.max), value.rounded() == value else { return nil }
                line = Int(value)
            }
            return .file(path: path, line: line)
        case "Diff":
            guard let cwd = reading["cwd"]?.stringValue, !cwd.isEmpty,
                let path = reading["relativePath"]?.stringValue, !path.isEmpty
            else { return nil }
            return .diff(
                cwd: cwd, path: path, staged: reading["staged"]?.boolValue == true,
                conflicted: reading["conflicted"]?.boolValue == true)
        case "Commit":
            guard let cwd = reading["cwd"]?.stringValue, !cwd.isEmpty,
                let sha = target["sha"]?.stringValue,
                sha.range(of: "^[a-fA-F0-9]{7,64}$", options: .regularExpression) != nil
            else { return nil }
            return .commit(cwd: cwd, sha: sha)
        case "Node":
            guard let nodeID = target["id"]?.stringValue, !nodeID.isEmpty else { return nil }
            // A view that stands in no other view comes without one.
            let viewID = reading["viewId"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } ?? nodeID
            return .node(projectID: place, viewID: viewID, nodeID: nodeID)
        default: return nil
        }
    }

    public static func externalURL(_ address: String) -> URL? {
        guard address.utf8.count <= 16384, let url = URL(string: address),
            ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host?.isEmpty == false
        else { return nil }
        return url
    }
}
