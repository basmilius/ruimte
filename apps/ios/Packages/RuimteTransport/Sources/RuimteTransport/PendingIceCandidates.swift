import Foundation
import RuimtePulsar

struct PendingIceCandidates {
    /// Every signal counts against the broker's limit for this device's key, which all its machines share.
    static let lateLimit = 4

    private var local: [JSONValue] = []
    private var remote: [JSONValue] = []
    private var answered = false
    private var known = Set<String>()
    private var sentTypes: [String] = []

    static func hasInitialRoute(_ sdp: String, relayOnly: Bool) -> Bool {
        candidateLines(sdp).contains { line in
            let fields = line.split(whereSeparator: { $0.isWhitespace })
            return fields.count >= 8 && fields[6] == "typ" && (!relayOnly || fields[7] == "relay")
        }
    }

    /// Whether an offer has a route of every kind these servers can give, so nothing worth waiting for is still out.
    static func hasEveryRoute(_ sdp: String, serverURLs: [String]) -> Bool {
        let wanted = [("srflx", ["stun:", "stuns:"]), ("relay", ["turn:", "turns:"])]
            .filter { _, schemes in serverURLs.contains { url in schemes.contains { url.hasPrefix($0) } } }
            .map(\.0)
        let found = candidateLines(sdp).map { $0.split(whereSeparator: { $0.isWhitespace }) }
        return !wanted.isEmpty
            && wanted.allSatisfy { type in found.contains { $0.count >= 8 && $0[6] == "typ" && $0[7] == type } }
    }

    mutating func offered(_ sdp: String) {
        // Replaying routes already in the SDP can exhaust the broker limit before ICE connects.
        let included = Set(Self.candidateLines(sdp).map { Self.identity(String($0.dropFirst(2))) })
        known.formUnion(included)
        local.removeAll { included.contains(Self.identity($0["candidate"]?.stringValue ?? "")) }
    }

    mutating func generated(_ candidate: JSONValue) {
        let route = Self.identity(candidate["candidate"]?.stringValue ?? "")
        guard !route.isEmpty, known.insert(route).inserted else { return }
        local.append(candidate)
    }

    /// The next route to tell the machine of, each once and at most `lateLimit`. The first relay goes before anything
    /// else, then reflexive and relay routes take turns, and host routes come last, since those only help on the network
    /// both sides are on.
    mutating func nextLate(gathering: Bool) -> JSONValue? {
        // The daemon may still be authorizing the offer before it replies. Earlier candidates can be dropped.
        guard answered, sentTypes.count < Self.lateLimit else { return nil }
        let ranks = local.map { candidate in
            let type = Self.type(candidate)
            let sent = sentTypes.count { $0 == type }
            return type == "relay" && sent == 0 ? -1 : type == "host" ? Self.lateLimit : sent
        }
        guard let lowest = ranks.min(), let index = ranks.firstIndex(of: lowest) else { return nil }
        let type = Self.type(local[index])
        // A relay takes longest to find and is often the only route that works, so the last turn waits for one.
        if gathering, sentTypes.count == Self.lateLimit - 1, type != "relay", !sentTypes.contains("relay") {
            return nil
        }
        sentTypes.append(type)
        return local.remove(at: index)
    }

    mutating func received(_ candidate: JSONValue) -> JSONValue? {
        // A route may arrive while libwebrtc is still applying the machine's answer.
        if answered { return candidate }
        remote.append(candidate)
        return nil
    }

    /// The machine's routes that waited for its answer.
    mutating func answerApplied() -> [JSONValue] {
        answered = true
        defer { remote.removeAll() }
        return remote
    }

    private static func type(_ candidate: JSONValue) -> String {
        let fields = (candidate["candidate"]?.stringValue ?? "").split(whereSeparator: { $0.isWhitespace })
        return fields.count >= 8 ? String(fields[7]) : ""
    }

    private static func candidateLines(_ sdp: String) -> [String] {
        sdp.components(separatedBy: .newlines).filter { $0.hasPrefix("a=candidate:") }
    }

    private static func identity(_ candidate: String) -> String {
        // SDP and delegate candidates can differ in optional generation, ufrag and network-cost extensions.
        let fields = candidate.split(whereSeparator: { $0.isWhitespace })
        var key = fields.prefix(8).joined(separator: " ")
        if let index = fields.firstIndex(of: "tcptype"), fields.indices.contains(index + 1) {
            key += " tcptype " + fields[index + 1]
        }
        return key
    }
}
