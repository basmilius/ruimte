import SwiftUI
import XCTest

@testable import Ruimte

final class ChatMotionTests: XCTestCase {
    func testTheCurveIsTheSameAtEveryRefreshRateAndNeverOvershoots() {
        var slow = ChatSpring(position: 0)
        var fast = ChatSpring(position: 0)
        for _ in 0..<30 { slow.advance(to: 100, elapsed: 1.0 / 30) }
        for _ in 0..<120 {
            fast.advance(to: 100, elapsed: 1.0 / 120)
            XCTAssertLessThanOrEqual(fast.position, 100)
        }
        XCTAssertEqual(slow.position, fast.position, accuracy: 0.001)
        XCTAssertGreaterThan(slow.position, 95)
    }

    /// What the machine sends every 50 ms at 160 characters a second, and where the writing is on every frame.
    func testASteadyFlowIsNeverMoreThanATenthOfASecondOrSoBehind() {
        let rate = 160.0
        var reveal = ChatReveal(position: 0)
        var longest = 0.0
        var stepAt = 0.0
        var from = 0
        for frame in 0..<600 {
            let now = Double(frame) / 120
            let sent = floor(now / 0.05 + 0.001) * 0.05 * rate
            if frame % 8 == 0 {
                from = reveal.position
                stepAt = now
                reveal.advance(to: Int(sent), now: now, finished: false)
            }
            // The words of a step begin one after another over it.
            let written = Double(from) + Double(reveal.position - from) * min(1, (now - stepAt) / ChatReveal.step)
            if now > 1 { longest = max(longest, (sent - written) / rate) }
        }
        XCTAssertLessThan(longest, 0.12)
        XCTAssertGreaterThan(longest, 0)
    }

    func testAFinishedAnswerIsWrittenOutWithinAFifthOfASecond() {
        var reveal = ChatReveal(position: 0)
        var now = 0.0
        while reveal.position < 200 {
            reveal.advance(to: 200, now: now, finished: true)
            now += ChatReveal.step
        }
        XCTAssertLessThanOrEqual(now, 0.2 + 0.001)
    }

    func testWordsOfAStepFadeInOneAfterAnotherAndTheNextStepGoesOnFromThere() {
        var arrivals = ChatWordArrivals()
        arrivals.read("Already here ", arriving: false, now: 0)
        XCTAssertTrue(arrivals.begins.isEmpty)
        arrivals.read("Already here one four ", arriving: true, now: 1)
        XCTAssertEqual(arrivals.begins.keys.sorted(), [2, 3])
        XCTAssertEqual(arrivals.begins[2] ?? 0, 1, accuracy: 0.0001)
        XCTAssertEqual(arrivals.begins[3] ?? 0, 1 + ChatReveal.step * 4 / 9, accuracy: 0.0001)
        arrivals.read("Already here one four next ", arriving: true, now: 1.05)
        XCTAssertEqual(arrivals.begins[4] ?? 0, 1 + ChatReveal.step, accuracy: 0.0001)
        arrivals.read("Already here one four next ", arriving: true, now: 1.16)
        XCTAssertEqual(arrivals.begins.keys.sorted(), [3, 4], "A word that faded in is a word like any other")
    }

    func testTheFirstWordsOfATextThatJustCameInFadeInToo() {
        var arrivals = ChatWordArrivals()
        arrivals.read("New item", arriving: true, now: 2)
        XCTAssertEqual(arrivals.begins.count, 2)
    }

    func testTheListIsNeverMoreThanALineBehindAndNeverGoesBack() {
        var follow = ChatFollow()
        var end = 0.0
        var shown: [Double] = []
        for frame in 0..<600 {
            let now = Double(frame) / 120
            // A line every quarter of a second, about 160 characters a second on a phone.
            if frame % 30 == 0, frame < 480 {
                end += 24
                XCTAssertNil(follow.go(to: end, shift: 0, lead: 100, now: now))
                XCTAssertEqual(follow.position, end)
            }
            shown.append(follow.drawn(at: now).position)
            XCTAssertLessThan(end - shown[frame], 25)
            if frame % 30 == 15 { XCTAssertEqual(shown[frame], end, accuracy: 3, "There an eighth of a second later") }
        }
        XCTAssertGreaterThanOrEqual(zip(shown, shown.dropFirst()).map { $1 - $0 }.min() ?? -1, 0)
        XCTAssertEqual(shown.last ?? 0, end, accuracy: 0.1)
    }

    func testAShortDropOfTheEndIsWaitedOutAndOneThatStaysIsFollowed() {
        var follow = ChatFollow()
        follow.rest(at: 100)
        XCTAssertEqual(follow.go(to: 60, shift: 0, lead: 100, now: 0) ?? 0, ChatFollow.patience, accuracy: 0.001)
        XCTAssertEqual(follow.drawn(at: 0.2).position, 100)
        XCTAssertNil(follow.go(to: 120, shift: 0, lead: 100, now: 0.2))
        XCTAssertEqual(follow.drawn(at: 0.2).position, 100)
        XCTAssertEqual(follow.drawn(at: 0.5).position, 120, accuracy: 0.1)
        XCTAssertNotNil(follow.go(to: 60, shift: 0, lead: 100, now: 1))
        XCTAssertNil(follow.go(to: 60, shift: 0, lead: 100, now: 1 + ChatFollow.patience))
        XCTAssertEqual(follow.drawn(at: 1 + ChatFollow.patience).position, 120, accuracy: 0.1)
        XCTAssertEqual(follow.drawn(at: 2).position, 60, accuracy: 0.1)
    }

    /// Whether the frames come on time or not, since the drawing does not wait for the list to go on.
    func testABlockThatArrivesAtOnceIsAtItsEndWithinAFifthOfASecond() {
        for late in [1.0, 4.0] {
            var follow = ChatFollow()
            var now = 0.0
            var before = 0.0
            while let wait = follow.go(to: 400, shift: 0, lead: 100, now: now) {
                XCTAssertLessThanOrEqual(follow.position - follow.drawn(at: now).position, 100.001)
                XCTAssertGreaterThanOrEqual(follow.drawn(at: now).position, before)
                before = follow.drawn(at: now).position
                now += wait * late
            }
            XCTAssertEqual(follow.position, 400)
            XCTAssertLessThan(now, 0.15)
            XCTAssertEqual(follow.drawn(at: 0.2).position, 400, accuracy: 8)
        }
    }

    func testRowsThatMoveInTheListStayWhereTheyAreOnScreen() {
        var follow = ChatFollow()
        follow.rest(at: 500)
        _ = follow.go(to: 520, shift: 0, lead: 100, now: 0)
        let shown = follow.drawn(at: 0.05).position
        XCTAssertLessThan(shown, 519)
        _ = follow.go(to: 420, shift: -100, lead: 100, now: 0.05)
        XCTAssertEqual(follow.drawn(at: 0.05).position, shown - 100, accuracy: 0.001)
    }

    @MainActor func testABurstOfManyLinesShowsWhole() {
        let pacer = ChatPacer(text: "The first ", live: true)
        pacer.resume(now: 0)
        pacer.write(now: 0)
        let burst = "The first " + String(repeating: "and more ", count: 220)
        pacer.receive(burst, live: true, now: 2)
        pacer.write(now: 2)
        XCTAssertEqual(pacer.shown, burst)
        XCTAssertFalse(pacer.isBehind)
    }

    @MainActor func testAnAnswerThatIsReopenedWhileItIsWrittenStandsThereWhole() {
        let text = "This answer was halfway when the chat was opened again."
        let pacer = ChatPacer(text: text, live: true)
        pacer.resume(now: 0)
        XCTAssertEqual(pacer.shown, text)
        XCTAssertFalse(pacer.arriving)
        XCTAssertFalse(pacer.isBehind)
        // The rest of what was missed comes in one piece right after it opens.
        let caughtUp = text + String(repeating: " More of it.", count: 30)
        pacer.receive(caughtUp, live: true, now: 0.5)
        XCTAssertEqual(pacer.shown, caughtUp)
        XCTAssertFalse(pacer.arriving)
        pacer.receive(caughtUp + " And now it goes on ", live: true, now: 3)
        XCTAssertTrue(pacer.isBehind)
        XCTAssertEqual(pacer.shown, caughtUp)
        pacer.write(now: 3)
        XCTAssertTrue(pacer.arriving)
    }

    @MainActor func testANewAnswerIsWrittenFromItsFirstWordAndStopsOnceItCaughtUp() {
        let pacer = ChatPacer(text: "The first", live: true)
        pacer.resume(now: 0)
        XCTAssertEqual(pacer.shown, "")
        XCTAssertTrue(pacer.arriving)
        var now = 0.0
        while pacer.isBehind, now < 5 {
            pacer.write(now: now)
            now += ChatReveal.step
        }
        XCTAssertEqual(pacer.shown, "The ", "The last word may still grow")
        XCTAssertFalse(pacer.isBehind)
        pacer.receive("The first", live: false, now: now)
        while pacer.isBehind, now < 5 {
            pacer.write(now: now)
            now += ChatReveal.step
        }
        XCTAssertEqual(pacer.shown, "The first")
    }

    @MainActor func testWhatComesInWhileTheAppIsAwayIsThereAtOnce() {
        let pacer = ChatPacer(text: "The first", live: true)
        pacer.resume(now: 0)
        pacer.pause()
        XCTAssertEqual(pacer.shown, "The first")
        pacer.receive("The first words and more", live: true, now: 1)
        XCTAssertEqual(pacer.shown, "The first words and more")
        XCTAssertFalse(pacer.isBehind)
        XCTAssertFalse(pacer.arriving)
        pacer.resume(now: 20)
        let missed = "The first words and more" + String(repeating: " that came in meanwhile", count: 10)
        pacer.receive(missed, live: true, now: 20.4)
        XCTAssertEqual(pacer.shown, missed, "The machine sends what was missed a moment after the return")
    }

    @MainActor func testASecondItemOfAListLeavesTheWordsOfTheFirstAlone() async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled)
        func message(_ text: String) -> MarkdownMessage { MarkdownMessage(text: text, streaming: true, isFresh: true) }
        let host = UIHostingController(rootView: message("- The queue holds one "))
        let window = UIWindow.showing(host, size: CGSize(width: 390, height: 400))
        defer { window.close() }
        func fading() -> Int { fades(host.view.layer) }
        for _ in 0..<60 where fading() == 0 { await displayFrames(1) }
        XCTAssertGreaterThan(fading(), 3, "Its marker and its words")
        for _ in 0..<120 where fading() > 0 { await displayFrames(1) }
        XCTAssertEqual(fading(), 0)
        host.rootView = message("- The queue holds one \n- ")
        var most = 0
        for _ in 0..<12 {
            await displayFrames(1)
            most = max(most, fading())
        }
        XCTAssertEqual(most, 1, "Only the marker of the second item")
    }

    @MainActor func testARowBuiltAnewHalfwayAnAnswerIsNotEmptyAtFirst() {
        let text = "A heading and\n\n- one item\n- another item"
        func height(streaming: Bool, _ text: String) -> CGFloat {
            UIHostingController(rootView: MarkdownMessage(text: text, streaming: streaming, arriving: false))
                .sizeThatFits(in: CGSize(width: 300, height: 1000)).height
        }
        // Until it is parsed a message is as tall as its source, in which the empty line counts.
        XCTAssertNotEqual(height(streaming: true, text), height(streaming: false, text))
    }

    @MainActor private func fades(_ layer: CALayer) -> Int {
        (layer.animation(forKey: "fade") == nil ? 0 : 1) + (layer.sublayers ?? []).reduce(0) { $0 + fades($1) }
    }

    @MainActor func testATextThatIsReplacedIsShownAsItIs() {
        let pacer = ChatPacer(text: String(repeating: "Before. ", count: 10), live: true)
        pacer.resume(now: 0)
        pacer.receive("After", live: true, now: 5)
        XCTAssertEqual(pacer.shown, "After")
    }
}
