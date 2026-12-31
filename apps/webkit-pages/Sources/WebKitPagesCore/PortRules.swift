import Foundation

/// The content rules that keep a page from the ports Ruimte listens on.
///
/// WebKit goes to loopback past any proxy, so the gate behind the proxy never sees those connections and these rules
/// are what stands there. A rule takes a small part of regular expressions, without alternatives, so each way to write
/// this machine is a rule of its own.
public enum PortRules {
    private static let hosts = [#"localhost\.?"#, #"127\.[0-9.]+"#, #"0\.0\.0\.0"#, #"\[[0-9a-f:.]+\]"#]

    /// Everything but a document, which the daemon itself refuses (`loads`) and then knows why. A rule would stop that load without a word.
    private static let types = ["image", "style-sheet", "script", "font", "raw", "svg-document", "media", "popup", "ping", "fetch", "websocket", "other"]

    public static func json(refusing ports: [Int]) -> String {
        let rules = ports.flatMap { port in
            hosts.map { host -> [String: Any] in
                ["trigger": ["url-filter": "^[a-z]+://([^/]*@)?\(host):\(port)[/?#]", "resource-type": types], "action": ["type": "block"]]
            }
        }
        // An empty list does not compile.
        let list = rules.isEmpty ? [["trigger": ["url-filter": "^ruimte-none:"], "action": ["type": "block"]]] : rules
        let data = try! JSONSerialization.data(withJSONObject: list, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }
}
