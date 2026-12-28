import ComputerUseCore
import CoreGraphics
import Foundation
import Testing

struct WindowStackTests {
    private let helper: Int32 = 99

    @Test func aClickLandsOnTheFrontWindowUnderIt() {
        let windows = [
            StackedWindow(id: 1, pid: helper, layer: 1000, frame: CGRect(x: 0, y: 0, width: 2000, height: 1200)),
            StackedWindow(id: 2, pid: 10, layer: 0, frame: CGRect(x: 100, y: 100, width: 300, height: 300)),
            StackedWindow(id: 3, pid: 20, layer: 0, frame: CGRect(x: 0, y: 0, width: 800, height: 600)),
        ]
        #expect(WindowStack.owner(at: CGPoint(x: 200, y: 200), in: windows, ignoring: helper) == 10)
        #expect(WindowStack.owner(at: CGPoint(x: 600, y: 500), in: windows, ignoring: helper) == 20)
        #expect(WindowStack.owner(at: CGPoint(x: 1500, y: 900), in: windows, ignoring: helper) == nil)
    }

    @Test func aSentClickGoesToTheAppsOwnWindowAtThePoint() {
        let other = StackedWindow(id: 1, pid: 10, layer: 0, frame: CGRect(x: 0, y: 0, width: 900, height: 900))
        let menu = StackedWindow(id: 2, pid: 20, layer: 101, frame: CGRect(x: 100, y: 100, width: 50, height: 50))
        let sheet = StackedWindow(id: 3, pid: 20, layer: 0, frame: CGRect(x: 100, y: 100, width: 200, height: 100))
        let root = StackedWindow(id: 4, pid: 20, layer: 0, frame: CGRect(x: 50, y: 50, width: 400, height: 400))
        let below = StackedWindow(id: 5, pid: 20, layer: 0, frame: CGRect(x: 0, y: 0, width: 900, height: 900))
        let windows = [other, menu, sheet, root, below]
        #expect(WindowStack.clickTarget(at: CGPoint(x: 400, y: 400), root: 4, in: windows)?.id == 4)
        #expect(WindowStack.clickTarget(at: CGPoint(x: 250, y: 150), root: 4, in: windows)?.id == 3)
        #expect(WindowStack.clickTarget(at: CGPoint(x: 120, y: 120), root: 4, in: windows) == nil)
        #expect(WindowStack.clickTarget(at: CGPoint(x: 800, y: 800), root: 4, in: windows) == nil)
        #expect(WindowStack.clickTarget(at: CGPoint(x: 400, y: 400), root: 9, in: windows) == nil)
    }

    @Test func anAgentStaysWithItsWindowWhenThePersonHidesItsSpace() {
        #expect(WindowStack.staysWithWindow(onScreen: false, spaceChanged: true, key: 2, keyBefore: 1))
        // The next state finds the same other window as the key one.
        #expect(WindowStack.staysWithWindow(onScreen: false, spaceChanged: false, key: 2, keyBefore: 2))
        // The agent opened a window from the hidden one.
        #expect(!WindowStack.staysWithWindow(onScreen: false, spaceChanged: false, key: 3, keyBefore: 2))
        #expect(!WindowStack.staysWithWindow(onScreen: true, spaceChanged: true, key: 2, keyBefore: 1))
    }

    @Test func aWindowIsCoveredOnlyWhenOtherAppsHideAllOfIt() {
        let target = StackedWindow(id: 7, pid: 20, layer: 0, frame: CGRect(x: 100, y: 100, width: 400, height: 300))
        let left = StackedWindow(id: 1, pid: 10, layer: 0, frame: CGRect(x: 0, y: 0, width: 300, height: 500))
        let right = StackedWindow(id: 2, pid: 11, layer: 0, frame: CGRect(x: 300, y: 50, width: 300, height: 450))
        #expect(WindowStack.isCovered(7, in: [left, right, target]))
        #expect(!WindowStack.isCovered(7, in: [left, target]))
        #expect(!WindowStack.isCovered(7, in: [target, left, right]))
    }

    @Test func itsOwnWindowsAndPanelsAboveTheNormalLayerDoNotCover() {
        let target = StackedWindow(id: 7, pid: 20, layer: 0, frame: CGRect(x: 100, y: 100, width: 400, height: 300))
        let own = StackedWindow(id: 1, pid: 20, layer: 0, frame: CGRect(x: 0, y: 0, width: 800, height: 800))
        let panel = StackedWindow(id: 2, pid: 11, layer: 25, frame: CGRect(x: 0, y: 0, width: 800, height: 800))
        let clear = StackedWindow(id: 3, pid: 12, layer: 0, frame: CGRect(x: 0, y: 0, width: 800, height: 800), alpha: 0)
        #expect(!WindowStack.isCovered(7, in: [own, panel, clear, target]))
    }

    @Test func aSliverUnderAPointStillCountsAsCovered() {
        let frame = CGRect(x: 0, y: 0, width: 100, height: 100)
        #expect(WindowStack.isCovered(frame, by: [CGRect(x: 0, y: 0, width: 100, height: 99.5)]))
        #expect(!WindowStack.isCovered(frame, by: [CGRect(x: 0, y: 0, width: 100, height: 90)]))
    }

    @Test func cursorNeedsANormalWindowWithTheRightOwnerAndBounds() {
        let panel = StackedWindow(id: 1, pid: 20, layer: 25, frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        let clear = StackedWindow(id: 2, pid: 20, layer: 0, frame: CGRect(x: 0, y: 0, width: 100, height: 100), alpha: 0)
        let other = StackedWindow(id: 3, pid: 30, layer: 0, frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        let normal = StackedWindow(id: 4, pid: 20, layer: 0, frame: CGRect(x: 0, y: 0, width: 100, height: 100))
        let sibling = StackedWindow(id: 5, pid: 20, layer: 0, frame: normal.frame.offsetBy(dx: 20, dy: 0))
        let windows = [panel, clear, other, sibling]
        #expect(WindowStack.cursorTarget(pid: 20, frame: normal.frame, in: windows) == nil)
        #expect(WindowStack.cursorTarget(pid: 20, frame: normal.frame.offsetBy(dx: 0.5, dy: -0.5), in: windows + [normal]) == normal)
        #expect(WindowStack.cursorTarget(pid: 20, frame: .zero, in: windows) == nil)
    }

    @Test func cursorDoesNotChooseBetweenIdenticalWindowsOnDifferentSpaces() {
        let frame = CGRect(x: -200, y: 120, width: 200, height: 100)
        let target = StackedWindow(id: 1, pid: 20, layer: 0, frame: frame, onScreen: false)
        let sibling = StackedWindow(id: 2, pid: 20, layer: 0, frame: frame)
        #expect(WindowStack.cursorTarget(pid: 20, frame: frame, in: [target])?.onScreen == false)
        #expect(WindowStack.cursorTarget(pid: 20, frame: frame, in: [sibling, target]) == nil)
    }
}

struct ValueMatchTests {
    @Test func textHasToMatchExactly() {
        #expect(ValueMatch.holds("hello", wanted: "hello", numeric: false))
        #expect(!ValueMatch.holds("hell", wanted: "hello", numeric: false))
        #expect(!ValueMatch.holds(nil, wanted: "", numeric: false))
    }

    @Test func numbersMatchByValue() {
        #expect(ValueMatch.holds("0.5", wanted: ".5", numeric: true))
        #expect(ValueMatch.holds("1", wanted: "on", numeric: true))
        #expect(ValueMatch.holds("0", wanted: "false", numeric: true))
        #expect(!ValueMatch.holds("40", wanted: "50", numeric: true))
        #expect(ValueMatch.holds("true", wanted: "on", numeric: true))
        #expect(!ValueMatch.holds("false", wanted: "on", numeric: true))
        #expect(ValueMatch.number("maybe") == nil)
    }
}

struct BackgroundWordsTests {
    @Test func editCommandsNeedTheKeyWindow() throws {
        for name in ["cmd+a", "cmd+c", "cmd+v", "cmd+x", "cmd+z", "cmd+shift+z"] {
            #expect(try KeyCombo.parse(name).editsFocusedText, "\(name)")
        }
        for name in ["cmd+shift+m", "cmd+n", "a", "return", "ctrl+a", "cmd+option+c", "shift+tab"] {
            #expect(try !KeyCombo.parse(name).editsFocusedText, "\(name)")
        }
    }

    @Test func needsFrontSaysHowToGoOn() {
        let error = AgentError.needsFront("A drag needs the real pointer, and so the app in front")
        #expect(error.code == "needs-front")
        #expect(error.message.hasPrefix("A drag needs the real pointer, and so the app in front. Call again with front"))
    }

    @Test func theMenuNamesTheAppInTheBackground() throws {
        let config = OverlayConfig()
        #expect(config.menuTitle(background: nil) == "Ruimte is using this Mac")
        #expect(config.menuTitle(background: "Notes") == "Ruimte is using Notes in the background")
        let dutch = try JSONDecoder().decode(OverlayConfig.self, from: Data(#"{"backgroundMenuTitle": "Ruimte gebruikt {app} op de achtergrond"}"#.utf8))
        #expect(dutch.menuTitle(background: "Notities") == "Ruimte gebruikt Notities op de achtergrond")
    }
}

@MainActor
struct KeysBehindTests {
    /// A terminal sends a key on and clears its field, so its value never changes.
    @Test func aFieldThatKeepsItsValueGetsEveryCharacterOnceAndNoRefusal() async throws {
        var sent: [Character] = []
        let note = try await KeysBehind.type("ls\r\n", before: "", send: { sent.append($0) }, after: { "" })
        #expect(sent == ["l", "s", "\n"])
        #expect(note == KeysBehind.keptValueNote)
    }

    @Test func aFieldThatTakesTheTextHasNoNote() async throws {
        var sent: [Character] = []
        let note = try await KeysBehind.type("hi", before: "", send: { sent.append($0) }, after: { "hi" })
        #expect(sent == ["h", "i"])
        #expect(note == nil)
    }

    @Test func aValueNobodyCanReadIsNeverAskedFor() async throws {
        var asked = false
        let note = try await KeysBehind.type("hi", before: nil, send: { _ in }, after: {
            asked = true
            return nil
        })
        #expect(note == nil)
        #expect(!asked)
    }

    @Test func aStopEndsTheTypingAtTheCharacterItCameOn() async throws {
        var sent: [Character] = []
        await #expect(throws: AgentError.self) {
            _ = try await KeysBehind.type("abc", before: "", send: { character in
                if character == "b" {
                    throw AgentError.stopped
                }
                sent.append(character)
            }, after: { "" })
        }
        #expect(sent == ["a"])
    }
}
