import AppKit
import ComputerUseCore
import Darwin
import Foundation

/// This process never connects to a person's running helper or reads a machine's key.
@MainActor
final class TrialHelper {
    private static let app = GuardianTrial.companion(of: Bundle.main.bundleURL, named: GuardianTrial.helperName)
    private var instance: NSRunningApplication?
    private let home: Home
    private let secret = UUID().uuidString + UUID().uuidString
    private let session = UUID().uuidString
    private var element: Int?
    private var instanceID: String?
    private var closed = false

    init() throws {
        let directory = URL(fileURLWithPath: "/private/tmp").appendingPathComponent("ruimte-trial-" + UUID().uuidString)
        home = Home(path: directory.path)
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        do {
            guard files.createFile(atPath: home.secretPath, contents: Data(secret.utf8), attributes: [.posixPermissions: 0o600]) else {
                throw AgentError("Could not prepare the test.")
            }
        } catch {
            try? files.removeItem(at: directory)
            throw error
        }
    }

    /// Removing the key revokes pending connections and tells the private instance to exit.
    func stop() {
        guard !closed else { return }
        closed = true
        try? FileManager.default.removeItem(atPath: home.secretPath)
        try? FileManager.default.removeItem(atPath: home.path)
    }

    private func launch(requestAccess: Bool) async throws {
        // Launch a separate instance under the same app identity the person sees in
        // Accessibility. Never reuse the helper serving a running Ruimte.
        guard Bundle(url: Self.app)?.bundleIdentifier == GuardianTrial.helperIdentifier else {
            throw AgentError("The preview's helper is missing.", code: "missing-helper")
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        configuration.addsToRecentItems = false
        configuration.createsNewApplicationInstance = true
        configuration.arguments = ["--home", home.path, "--guardian-preview", String(getpid())]
        if requestAccess {
            configuration.arguments.append("--request-accessibility")
        }
        instance = try await NSWorkspace.shared.openApplication(at: Self.app, configuration: configuration)
        try Task.checkCancellation()
    }

    func requestAccessibility() async throws {
        try await launch(requestAccess: true)
        let deadline = ContinuousClock.now + .seconds(5)
        while instance?.isTerminated == false && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }
    }

    func inspect() async throws {
        try await launch(requestAccess: false)
        let deadline = ContinuousClock.now + .seconds(4)
        while instance?.isTerminated == false && !FileManager.default.fileExists(atPath: home.socketPath) && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }
        let status = try await request(Request(command: "doctor"))
        guard (status["accessibility"] as? [String: Any])?["granted"] as? Bool == true else {
            throw AgentError("Allow Ruimte Guardian Helper in macOS Accessibility to run the test.", code: "accessibility")
        }
        let state = try await request(Request(command: "state"))
        guard let id = status["instance"] as? String, !id.isEmpty,
              let app = state["app"] as? [String: Any], app["pid"] as? Int32 == getpid(),
              let number = state["sample"] as? Int else {
            throw AgentError("Keep the test field visible and try again.")
        }
        instanceID = id
        element = number
    }

    func lockReport() async throws -> GuardianLockReport {
        element = nil
        let report = try await request(Request(command: GuardianLockReport.command))
        guard let instanceID, report["instance"] as? String == instanceID,
              let phase = report["phase"] as? String, let result = GuardianLockReport(rawValue: phase) else {
            throw AgentError("The test helper changed during the lock check.")
        }
        return result
    }

    func reportAfterUnlock() async throws -> GuardianLockReport {
        // The helper can receive its unlock notification later than the preview.
        let deadline = ContinuousClock.now + .seconds(2)
        while ContinuousClock.now < deadline {
            let report = try await lockReport()
            if report == .returned || report == .interrupted { return report }
            try await Task.sleep(for: .milliseconds(100))
        }
        return .interrupted
    }

    func write(_ value: String) async throws -> String {
        guard let element else { throw AgentError("The sample field is missing.") }
        var input = Request(command: "set-value")
        input.element = element
        input.value = value
        let result = try await request(input)
        guard let target = result["target"] as? [String: Any], target["identifier"] as? String == GuardianTrial.field,
              let readback = result["value"] as? String else {
            throw AgentError("The helper could not confirm the sample value.")
        }
        return readback
    }

    private func request(_ input: Request) async throws -> [String: Any] {
        try Task.checkCancellation()
        guard instance?.isTerminated == false, !closed else { throw AgentError("The test helper stopped.") }
        var command = input
        command.app = String(getpid())
        command.sessionID = session
        command.secret = secret
        command.prompt = false
        command.screenshot = false
        let data = try JSONEncoder().encode(command)
        let path = home.socketPath
        // AX is about to call back into this app on the main thread.
        let reply = try await Task.detached {
            try Self.send(data, path: path)
        }.value
        try Task.checkCancellation()
        guard !closed, let object = try JSONSerialization.jsonObject(with: reply) as? [String: Any],
              object["ok"] as? Bool == true, let result = object["result"] as? [String: Any] else {
            throw AgentError("The helper could not finish this test. Check the sample field and try again.")
        }
        return result
    }

    private nonisolated static func send(_ body: Data, path: String) throws -> Data {
        guard let socket = UnixSocket.connect(to: path) else {
            throw AgentError("Could not reach the test helper.")
        }
        defer { close(socket) }
        let deadline = ContinuousClock.now + .seconds(4)
        guard UnixSocket.writeAll(socket, body, until: deadline), shutdown(socket, SHUT_WR) == 0,
              case .complete(let data) = UnixSocket.readAll(socket, maxBytes: 512 * 1024, until: deadline) else {
            throw AgentError("The test helper stopped responding.")
        }
        return data
    }
}
