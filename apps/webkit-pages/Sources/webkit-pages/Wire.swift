import Foundation

/// Why a command did not do what it says. `script` is a script of the page that threw, `cancelled` a load another took over.
struct Refusal: Error {
    let code: String
    let message: String

    init(_ code: String, _ message: String) {
        self.code = code
        self.message = message
    }
}

/// One command of the daemon, a line of JSON on stdin.
struct Command {
    let id: Int
    let method: String
    let params: [String: Any]

    init?(line: Data) {
        guard let object = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
            let id = object["id"] as? Int, let method = object["method"] as? String
        else {
            return nil
        }
        self.id = id
        self.method = method
        params = object["params"] as? [String: Any] ?? [:]
    }

    func text(_ name: String) throws -> String {
        guard let value = params[name] as? String else {
            throw Refusal("bad-command", "\(method) needs \(name)")
        }
        return value
    }

    func number(_ name: String) throws -> Double {
        guard let value = params[name] as? NSNumber else {
            throw Refusal("bad-command", "\(method) needs \(name)")
        }
        return value.doubleValue
    }
}

/// Lines of JSON to the daemon. A write blocks on a daemon that reads slowly, which is what keeps pictures from piling up.
@MainActor
enum Wire {
    static func answer(_ id: Int, _ result: Any?) {
        write(["id": id, "result": result ?? NSNull()])
    }

    static func refuse(_ id: Int, _ refusal: Refusal) {
        write(["id": id, "error": ["code": refusal.code, "message": refusal.message]])
    }

    static func tell(_ page: String, _ method: String, _ params: [String: Any] = [:]) {
        write(["page": page, "method": method, "params": params])
    }

    private static func write(_ message: [String: Any]) {
        guard var line = try? JSONSerialization.data(withJSONObject: message) else {
            return
        }
        line.append(0x0a)
        try? FileHandle.standardOutput.write(contentsOf: line)
    }
}
