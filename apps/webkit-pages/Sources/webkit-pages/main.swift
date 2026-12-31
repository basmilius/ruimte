import AppKit
import WebKit
import WebKitPagesCore

/// The pages of one session, driven over stdin and stdout. It ends when stdin does, so it never outlives its daemon.
@MainActor
final class Pages {
    private let store: WKContentRuleListStore
    private var rules: WKContentRuleList?
    private var pages: [String: Page] = [:]

    init(profile: URL) {
        store = WKContentRuleListStore(url: profile)
    }

    func run(_ command: Command) async {
        do {
            Wire.answer(command.id, try await result(of: command))
        } catch let refusal as Refusal {
            Wire.refuse(command.id, refusal)
        } catch {
            Wire.refuse(command.id, Refusal("failed", error.localizedDescription))
        }
    }

    private func result(of command: Command) async throws -> Any? {
        switch command.method {
        case "refuse":
            let ports = command.params["ports"] as? [Int] ?? []
            let compiled = try await store.compileContentRuleList(forIdentifier: "ports", encodedContentRuleList: PortRules.json(refusing: ports))
            rules = compiled
            if let compiled {
                pages.values.forEach { $0.use(compiled) }
            }
            return nil
        case "open":
            guard let rules else {
                throw Refusal("bad-command", "open comes after refuse")
            }
            let id = try command.text("page")
            let size = NSSize(width: try command.number("width"), height: try command.number("height"))
            pages[id] = Page(id: id, size: size, proxyPort: UInt16(try command.number("proxyPort")), rules: rules)
            return nil
        case "close":
            pages.removeValue(forKey: try command.text("page"))?.close()
            return nil
        default:
            guard let page = pages[try command.text("page")] else {
                throw Refusal("gone", "That page is closed")
            }
            return try await result(of: command, on: page)
        }
    }

    private func result(of command: Command, on page: Page) async throws -> Any? {
        let point = { NSPoint(x: try command.number("x"), y: try command.number("y")) }
        switch command.method {
        case "navigate":
            guard let url = URL(string: try command.text("url")) else {
                throw Refusal("load", "That is no address")
            }
            try await page.navigate(url)
        case "decide":
            page.decide(Int(try command.number("decision")), allow: command.params["allow"] as? Bool ?? false)
        case "evaluate":
            return try await page.evaluate(try command.text("script"))
        case "move":
            await page.move(to: try point())
        case "click":
            await page.click(at: try point(), button: try command.text("button"), count: Int(try command.number("count")))
        case "scroll":
            page.scroll(at: try point(), by: try command.number("deltaY"))
        case "key":
            await page.key(
                try command.text("key"), code: try command.text("code"), down: command.params["down"] as? Bool ?? true,
                modifiers: Int(try command.number("modifiers")))
        case "picture":
            let jpeg = command.params["jpeg"] as? Bool ?? false
            return try await page.picture(jpeg: jpeg, height: (command.params["height"] as? NSNumber)?.doubleValue).base64EncodedString()
        default:
            throw Refusal("bad-command", "\(command.method) is no command")
        }
        return nil
    }
}

let arguments = CommandLine.arguments
guard arguments.count == 3, arguments[1] == "--profile" else {
    FileHandle.standardError.write(Data("Usage: webkit-pages --profile <folder>\n".utf8))
    exit(64)
}

let app = NSApplication.shared
// No place in the Dock and never in front.
app.setActivationPolicy(.prohibited)
let pages = Pages(profile: URL(filePath: arguments[2], directoryHint: .isDirectory))
// macOS slows down a process without a window a person sees.
let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical], reason: "Runs the pages of an agent")

Thread.detachNewThread {
    while let line = readLine(strippingNewline: true) {
        guard let command = Command(line: Data(line.utf8)) else {
            continue
        }
        nonisolated(unsafe) let read = command
        // Commands start in the order they came, and a slow one holds up no other.
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                _ = Task {
                    await pages.run(read)
                }
            }
        }
    }
    exit(0)
}
app.run()
