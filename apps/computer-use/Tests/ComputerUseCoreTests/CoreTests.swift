import ComputerUseCore
import CoreGraphics
import Foundation
import Testing

struct MenuPathTests {
    @Test func splitsAndTrimsSteps() {
        #expect(MenuPath.steps("File > Save As…") == ["File", "Save As…"])
        #expect(MenuPath.steps(" Edit >> Find > ") == ["Edit", "Find"])
        #expect(MenuPath.steps(" > ").isEmpty)
    }

    @Test func matchesWithoutCaseEllipsisOrFormatCharacters() {
        #expect(MenuPath.matches("Save As…", "save as"))
        #expect(MenuPath.matches("Export...", "Export"))
        #expect(MenuPath.matches("Hy\u{00AD}phen", "hyphen"))
        #expect(!MenuPath.matches("Save", "Save As"))
    }
}

struct CaptureResultTests {
    @Test func mapsPixelsToScreenPoints() {
        let capture = CaptureResult(path: "", pixelWidth: 1280, pixelHeight: 800, origin: CGPoint(x: 100, y: 50), pointSize: CGSize(width: 640, height: 400))
        #expect(capture.scale == 2)
        #expect(capture.screenPoint(pixelX: 0, pixelY: 0) == CGPoint(x: 100, y: 50))
        #expect(capture.screenPoint(pixelX: 640, pixelY: 200) == CGPoint(x: 420, y: 150))
    }

    @Test func downscaledCaptureStretchesBack() {
        let capture = CaptureResult(path: "", pixelWidth: 1280, pixelHeight: 720, origin: CGPoint(x: -1920, y: 0), pointSize: CGSize(width: 1920, height: 1080))
        let point = capture.screenPoint(pixelX: 1280, pixelY: 720)
        #expect(abs(point.x - 0) < 0.0001)
        #expect(abs(point.y - 1080) < 0.0001)
    }
}

struct OverlayConfigTests {
    @Test func defaultsAreEnglish() {
        let config = OverlayConfig()
        #expect(config.menuTitle == "Ruimte is using this Mac")
        #expect(OverlayConfig.load(from: "/nonexistent/overlay.json") == config)
    }

    @Test func readsTranslatedWordsAndKeepsDefaultsForTheRest() throws {
        let data = Data(#"{"menuTitle": "Ruimte gebruikt deze Mac", "pause": ""}"#.utf8)
        let config = try JSONDecoder().decode(OverlayConfig.self, from: data)
        #expect(config.menuTitle == "Ruimte gebruikt deze Mac")
        #expect(config.pause == "Pause")
    }

    @Test func fillsTheTargetIntoASteps() {
        let config = OverlayConfig()
        #expect(config.step(for: .click, target: "Export") == "Clicking Export")
        #expect(config.step(for: .click, target: nil) == "Clicking")
        #expect(config.step(for: .think, target: "Export") == "Deciding what to do next")
    }
}

struct SessionControlTests {
    @Test func pausingHoldsTheClockAndRefuses() {
        var control = SessionControl()
        control.begin(at: 100)
        control.show(.click)
        #expect(control.refusal == nil)
        control.pause(at: 110)
        #expect(control.shownState == .paused)
        #expect(control.refusal?.message == AgentError.paused.message)
        #expect(control.elapsed(at: 200) == 10)
        control.resume(at: 200)
        #expect(control.shownState == .click)
        #expect(control.elapsed(at: 205) == 15)
    }

    @Test func takingOverRefusesWithItsOwnMessage() {
        var control = SessionControl()
        control.begin(at: 0)
        #expect(control.acceptsTakeover)
        control.takeOver(at: 5)
        #expect(control.shownState == .takeover)
        #expect(control.refusal?.message == AgentError.takenOver.message)
        #expect(!control.acceptsTakeover)
        control.togglePause(at: 6)
        #expect(control.mode == .running)
    }

    @Test func aTakeOverGoesBackOnceThePersonLetsGo() {
        var control = SessionControl()
        control.begin(at: 0)
        control.takeOver(at: 10)
        control.personActed(at: 13)
        let tooSoon = control.handBackIfQuiet(at: 17, holding: false)
        let stillTheirs = control.handBackIfQuiet(at: 30, holding: true)
        let handedBack = control.handBackIfQuiet(at: 30, holding: false)
        #expect(!tooSoon && !stillTheirs && handedBack)
        #expect(control.mode == .running)
        #expect(control.refusal == nil)
    }

    @Test func aPauseNeverGoesBackOnItsOwn() {
        var control = SessionControl()
        control.begin(at: 0)
        control.pause(at: 10)
        let handedBack = control.handBackIfQuiet(at: 100, holding: false)
        #expect(!handedBack)
        #expect(control.mode == .paused)
    }

    @Test func waitingOnThePersonIsNotTakingOver() {
        var control = SessionControl()
        control.begin(at: 0)
        control.show(.waiting)
        #expect(!control.acceptsTakeover)
        control.show(.think)
        #expect(control.acceptsTakeover)
    }

    @Test func stopEndsTheSessionUntilCleared() {
        var control = SessionControl()
        control.begin(at: 0)
        control.stop(at: 3)
        #expect(!control.isActive)
        #expect(control.refusal?.message == AgentError.stopped.message)
        control.clearStop()
        #expect(control.refusal == nil)
    }

    @Test func refusalsCarryAStableCode() {
        #expect(AgentError.paused.code == "paused")
        #expect(AgentError.takenOver.code == "taken-over")
        #expect(AgentError.stopped.code == "stopped")
        #expect(AgentError("element 3 is gone").code == nil)
    }

    @Test func summarizesTheSessionForDoctor() {
        var control = SessionControl()
        #expect(control.summary["active"] as? Bool == false)
        control.begin(at: 0)
        control.takeOver(at: 1)
        #expect(control.summary["active"] as? Bool == true)
        #expect(control.summary["mode"] as? String == "takenOver")
        control.stop(at: 2)
        #expect(control.summary["stopped"] as? Bool == true)
        #expect(control.summary["mode"] as? String == "running")
    }

    @Test func sessionActionsApplyOnlyWhereTheyChangeSomething() {
        var control = SessionControl()
        #expect(!SessionAction.stop.applies(to: control))
        control.begin(at: 0)
        #expect(SessionAction.pause.applies(to: control))
        #expect(!SessionAction.resume.applies(to: control))
        control.pause(at: 1)
        #expect(!SessionAction.pause.applies(to: control))
        #expect(SessionAction.resume.applies(to: control))
        #expect(SessionAction.takeOver.applies(to: control))
        control.resume(at: 2)
        #expect(SessionAction.takeOver.applies(to: control))
        control.takeOver(at: 3)
        #expect(!SessionAction.takeOver.applies(to: control))
        #expect(SessionAction.resume.applies(to: control))
        #expect(SessionAction.stop.applies(to: control))
    }

    @Test func presenceShowsAStateOrEndsTheSession() {
        #expect(PresenceRequest("end") == .end)
        #expect(PresenceRequest("think") == .show(.think))
        #expect(PresenceRequest("done") == .show(.done))
        #expect(PresenceRequest("idle") == nil)
        #expect(PresenceRequest("click") == nil)
        #expect(PresenceRequest(nil) == nil)
        #expect(PresenceRequest.names == ["think", "waiting", "permission", "error", "done", "end"])
    }

    @Test func formatsTheClock() {
        #expect(SessionControl.clock(134) == "2:14")
        #expect(SessionControl.clock(3725) == "1:02:05")
        #expect(SessionControl.clock(-4) == "0:00")
    }
}

struct TakeoverTests {
    /// The answer for each event in turn: (press, distance, inside, time).
    private func notes(_ events: [(Bool, CGFloat, Bool, TimeInterval)]) -> [Bool] {
        var detector = TakeoverDetector()
        return events.map { detector.note(press: $0.0, distance: $0.1, inside: $0.2, at: $0.3) }
    }

    @Test func aClickAnywhereTakesOver() {
        #expect(notes([(true, 0, false, 0)]) == [true])
    }

    @Test func movementTakesOverOnlyInsideTheAppAndWithinHalfASecond() {
        #expect(notes([(false, 30, false, 0), (false, 8, true, 1), (false, 8, true, 1.3)]) == [false, false, true])
    }

    @Test func aQuietMomentStartsTheCountOver() {
        #expect(notes([(false, 8, true, 0), (false, 8, true, 0.6), (false, 3, true, 0.7)]) == [false, false, false])
    }
}

struct HomeTests {
    @Test func explicitThenEnvironmentThenDefault() {
        let environment = ["RUIMTE_HOME": "/tmp/from-env"]
        #expect(Home.resolve(explicit: "/tmp/explicit", environment: environment, development: false, userHome: "/Users/x").path == "/tmp/explicit")
        #expect(Home.resolve(explicit: nil, environment: environment, development: true, userHome: "/Users/x").path == "/tmp/from-env")
        #expect(Home.resolve(explicit: nil, environment: [:], development: false, userHome: "/Users/x").path == "/Users/x/.ruimte")
        #expect(Home.resolve(explicit: "", environment: [:], development: true, userHome: "/Users/x").path == "/Users/x/.ruimte-dev")
    }

    @Test func filesSitInsideTheHome() {
        let home = Home(path: "/Users/x/.ruimte/")
        #expect(home.socketPath == "/Users/x/.ruimte/computer-use/agent.sock")
        #expect(home.secretPath == "/Users/x/.ruimte/local.key")
        #expect(home.overlayConfigPath == "/Users/x/.ruimte/computer-use/overlay.json")
    }

    @Test func findsTheHomeArgumentAmongOthers() {
        #expect(Home.argument(in: ["/app", "-psn_0_1", "--home", "/tmp/h"]) == "/tmp/h")
        #expect(Home.argument(in: ["/app", "--home=/tmp/h"]) == "/tmp/h")
        #expect(Home.argument(in: ["/app", "--home"]) == nil)
    }

    @Test func onlyTheDevelopmentBundleIsDevelopment() {
        #expect(Home.isDevelopment(bundleIdentifier: "app.ruimte.computer-use.dev"))
        #expect(!Home.isDevelopment(bundleIdentifier: "app.ruimte.computer-use"))
        #expect(!Home.isDevelopment(bundleIdentifier: nil))
    }
}

struct LocalSecretTests {
    @Test func comparesWholeSecrets() {
        #expect(LocalSecret.matches("abc", "abc"))
        #expect(!LocalSecret.matches("abc", "abd"))
        #expect(!LocalSecret.matches("", "abc"))
        #expect(!LocalSecret.matches("abc", "abcd"))
    }

    @Test func readsTheTrimmedFileAndNothingForAnEmptyOne() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer {
            try? FileManager.default.removeItem(at: directory)
        }
        let file = directory.appendingPathComponent("local.key")
        try "secret-value\n".write(to: file, atomically: true, encoding: .utf8)
        #expect(LocalSecret.read(at: file.path) == "secret-value")
        try "\n".write(to: file, atomically: true, encoding: .utf8)
        #expect(LocalSecret.read(at: file.path) == nil)
        #expect(LocalSecret.read(at: directory.appendingPathComponent("missing").path) == nil)
    }
}

struct AgentScreenPlanTests {
    private let laptop = CGRect(x: 0, y: 0, width: 1512, height: 982)
    private let wide = CGRect(x: 1512, y: -200, width: 3008, height: 1692)
    private let screen = CGRect(x: 4520, y: 1517, width: 1920, height: 1055)

    @Test func hangsFromTheCornerOfTheRightmostScreen() {
        #expect(AgentScreenPlan.origin(beside: [laptop, wide]) == CGPoint(x: 4520, y: 1492))
        #expect(AgentScreenPlan.origin(beside: [CGRect(x: 0, y: -900, width: 1512, height: 900), laptop]) == CGPoint(x: 1512, y: 982))
        #expect(AgentScreenPlan.origin(beside: []) == nil)
    }

    @Test func aSecondWindowGoesWhereItCoversTheLeast() {
        let first = AgentScreenPlan.place(CGSize(width: 900, height: 600), among: [], on: screen)
        #expect(first == CGRect(x: 4520, y: 1517, width: 900, height: 600))
        let second = AgentScreenPlan.place(CGSize(width: 900, height: 600), among: [first], on: screen)
        #expect(second.maxX == screen.maxX)
        #expect(second.intersection(first).isEmpty)
    }

    @Test func aWindowLargerThanTheScreenShrinksToIt() {
        #expect(AgentScreenPlan.place(CGSize(width: 3000, height: 1600), among: [], on: screen) == screen)
    }

    @Test func aWindowGoesHomeOrToTheFirstScreenWhenItsOwnIsGone() {
        let frame = CGRect(x: 2000, y: 100, width: 1000, height: 700)
        #expect(AgentScreenPlan.home(for: frame, on: [laptop, wide]) == frame)
        #expect(AgentScreenPlan.home(for: frame, on: [laptop]) == CGRect(x: 256, y: 141, width: 1000, height: 700))
    }

    @Test func whatMovedSurvivesOnDiskUntilNothingIsAway() throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).json").path
        let moved = MovedWindow(pid: 12, number: 34, launchedAt: Date(timeIntervalSince1970: 1000), frame: wide)
        try MovedWindow.save([moved], to: path)
        #expect(MovedWindow.load(from: path) == [moved])
        try MovedWindow.save([], to: path)
        #expect(!FileManager.default.fileExists(atPath: path))
        #expect(MovedWindow.load(from: path).isEmpty)
        #expect(moved.isFrom(launchedAt: Date(timeIntervalSince1970: 1000.2)))
        #expect(!moved.isFrom(launchedAt: Date(timeIntervalSince1970: 1200)))
    }
}
