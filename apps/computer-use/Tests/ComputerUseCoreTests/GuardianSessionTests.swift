import ComputerUseCore
import Foundation
import Testing

struct GuardianSessionTests {
    @Test func onlyTheExpectedAppCanCloseThePreviewWithoutStopping() {
        let url = URL(fileURLWithPath: "/Applications/Sample.app")
        let launch = GuardianActivation.launching(url, until: 20)
        let running = GuardianActivation.running(42, until: 20)
        #expect(launch.matches(pid: 42, bundle: url, now: 11, sinceClick: 3, sinceKey: 3))
        #expect(!launch.matches(pid: 42, bundle: nil, now: 11, sinceClick: 3, sinceKey: 3))
        #expect(!launch.matches(pid: 42, bundle: URL(fileURLWithPath: "/tmp/Sample.app"), now: 11, sinceClick: 3, sinceKey: 3))
        #expect(running.matches(pid: 42, bundle: nil, now: 11, sinceClick: 3, sinceKey: 3))
        #expect(!running.matches(pid: 43, bundle: url, now: 11, sinceClick: 3, sinceKey: 3))
        for target in [launch, running] {
            #expect(!target.matches(pid: 42, bundle: url, now: 20, sinceClick: 3, sinceKey: 3))
            #expect(!target.matches(pid: 42, bundle: url, now: 11, sinceClick: 0.1, sinceKey: 3))
            #expect(!target.matches(pid: 42, bundle: url, now: 11, sinceClick: 3, sinceKey: 0.1))
        }
    }

    @Test func aNewHelperSeesAnInterruptedPresentationUntilAcknowledged() throws {
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let home = Home(path: folder.path)
        try files.createDirectory(atPath: home.directory, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: folder) }
        let original = GuardianRecovery(home: home)
        #expect(!original.pending)
        try original.begin()
        let restarted = GuardianRecovery(home: home)
        #expect(restarted.pending)
        try restarted.finish()
        #expect(!original.pending)
        try restarted.finish()
    }

    private func start(_ config: OverlayConfig, turn: String? = "current", busy: Bool = false) -> GuardianSession? {
        var control = SessionControl()
        control.begin(at: 0)
        return GuardianSession(config: config, turn: turn, control: control, foregroundBusy: busy)
    }

    private func settings(_ fields: String) throws -> OverlayConfig {
        try JSONDecoder().decode(OverlayConfig.self, from: Data(fields.utf8))
    }

    @Test func oldOrInvalidConfigurationCannotOfferPresentation() throws {
        for json in ["{}", #"{"daemonPid":"42"}"#, #"{"daemonPid":-1}"#, #"{"daemonPid":1}"#] {
            #expect(start(try settings(json)) == nil)
        }
    }

    @Test func onlyAnActiveTurnCanOfferTheMenuChoice() throws {
        let config = try settings(#"{"daemonPid":42,"language":"nl"}"#)
        #expect(config.language == "nl")
        #expect(start(config) != nil)
        #expect(start(config, turn: nil) == nil)
        #expect(start(config, turn: "") == nil)
        #expect(start(config, busy: true) == nil)
        var control = SessionControl()
        func candidate() -> GuardianSession? {
            GuardianSession(config: config, turn: "current", control: control, foregroundBusy: false)
        }
        #expect(candidate() == nil)
        control.begin(at: 0)
        control.pause(at: 1)
        #expect(candidate() != nil)
        control.takeOver(at: 2)
        #expect(candidate() == nil)
        control.resume(at: 3)
        control.show(.done)
        #expect(candidate() == nil)
        control.stop(at: 4)
        #expect(candidate() == nil)
    }

    @Test func daemonChangesAndForegroundInputInterruptThePreview() throws {
        var config = try settings(#"{"daemonPid":42}"#)
        let session = try #require(start(config))
        #expect(session.stillAllowed(config))
        var request = Request(command: "state")
        request.sessionID = "current"
        try session.check(request)
        request.front = true
        #expect(throws: AgentError.self) { try session.check(request) }
        request.front = false
        request.sessionID = "another"
        #expect(throws: AgentError.self) { try session.check(request) }
        config.daemonPid = 43
        #expect(!session.stillAllowed(config))
        config.daemonPid = nil
        #expect(!session.stillAllowed(config))
    }
}
