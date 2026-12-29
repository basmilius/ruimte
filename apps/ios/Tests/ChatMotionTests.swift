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

    func testUnevenBurstsAreWrittenAtAnEvenPaceWithoutFallingBehind() {
        var reveal = ChatReveal(position: 0)
        var target = 0
        var written: [Int] = []
        for step in 0..<100 {
            if step % 5 == 0 { target += 60 }
            let before = reveal.position
            reveal.advance(to: target, now: Double(step) * ChatReveal.step, finished: false)
            written.append(reveal.position - before)
            XCTAssertLessThan(target - reveal.position, 70, "behind at step \(step)")
        }
        let settled = written.dropFirst(20)
        XCTAssertEqual(Double(settled.reduce(0, +)) / Double(settled.count), 12, accuracy: 1)
        XCTAssertGreaterThanOrEqual(settled.min() ?? 0, 6)
        XCTAssertLessThanOrEqual(settled.max() ?? .max, 18)
    }

    func testAFinishedAnswerIsWrittenOutWithinASecondAndAHalf() {
        var reveal = ChatReveal(position: 0)
        var now = 0.0
        while reveal.position < 400 {
            reveal.advance(to: 400, now: now, finished: true)
            now += ChatReveal.step
        }
        XCTAssertLessThan(now, 1.5)
    }

    func testWordsOfAStepFadeInOneAfterAnotherAndTheNextStepGoesOnFromThere() {
        var arrivals = ChatWordArrivals()
        arrivals.read("Already here ", arriving: false, now: 0)
        XCTAssertTrue(arrivals.begins.isEmpty)
        arrivals.read("Already here one four ", arriving: true, now: 1)
        XCTAssertEqual(arrivals.begins.keys.sorted(), [2, 3])
        XCTAssertEqual(arrivals.begins[2] ?? 0, 1, accuracy: 0.0001)
        XCTAssertEqual(arrivals.begins[3] ?? 0, 1 + 0.1 * 4 / 9, accuracy: 0.0001)
        arrivals.read("Already here one four next ", arriving: true, now: 1.05)
        XCTAssertEqual(arrivals.begins[4] ?? 0, 1.1, accuracy: 0.0001)
        arrivals.read("Already here one four next ", arriving: true, now: 1.32)
        XCTAssertEqual(arrivals.begins.keys.sorted(), [3, 4], "A word that faded in is a word like any other")
    }

    func testTheFirstWordsOfATextThatJustCameInFadeInToo() {
        var arrivals = ChatWordArrivals()
        arrivals.read("New item", arriving: true, now: 2)
        XCTAssertEqual(arrivals.begins.count, 2)
    }

    func testTheListFollowsLinesInSmallStepsThatNeverGoBack() {
        var follow = ChatFollow()
        var end = 0.0
        var shown: [Double] = []
        for frame in 0..<600 {
            let now = Double(frame) / 120
            if frame % 60 == 0, frame < 480 {
                end += 24
                XCTAssertNil(follow.go(to: end, shift: 0, lead: 100, now: now))
                XCTAssertEqual(follow.position, end)
            }
            shown.append(follow.shown(at: now))
        }
        let steps = zip(shown, shown.dropFirst()).map { $1 - $0 }
        XCTAssertGreaterThanOrEqual(steps.min() ?? -1, 0)
        XCTAssertLessThan(steps.max() ?? 1, 0.6)
        XCTAssertGreaterThan(steps[180..<480].min() ?? 0, 0.2, "It flows on between two lines")
        XCTAssertEqual(shown.last ?? 0, end, accuracy: 0.1)
    }

    func testAShortDropOfTheEndIsWaitedOutAndOneThatStaysIsFollowed() {
        var follow = ChatFollow()
        follow.rest(at: 100)
        XCTAssertEqual(follow.go(to: 60, shift: 0, lead: 100, now: 0) ?? 0, 0.5, accuracy: 0.001)
        XCTAssertEqual(follow.shown(at: 0.2), 100)
        XCTAssertNil(follow.go(to: 120, shift: 0, lead: 100, now: 0.3))
        XCTAssertEqual(follow.shown(at: 0.3), 100)
        let shown = follow.shown(at: 1)
        XCTAssertGreaterThan(shown, 110)
        XCTAssertNotNil(follow.go(to: 60, shift: 0, lead: 100, now: 1))
        XCTAssertNil(follow.go(to: 60, shift: 0, lead: 100, now: 1.5))
        XCTAssertGreaterThan(follow.shown(at: 1.5), 110)
        XCTAssertEqual(follow.shown(at: 4), 60, accuracy: 0.1)
    }

    func testABlockThatArrivesAtOnceIsTakenInStretches() {
        var follow = ChatFollow()
        var now = 0.0
        var before = 0.0
        while let wait = follow.go(to: 400, shift: 0, lead: 100, now: now) {
            XCTAssertLessThanOrEqual(follow.position - follow.shown(at: now), 100.001)
            XCTAssertGreaterThanOrEqual(follow.shown(at: now), before)
            before = follow.shown(at: now)
            now += wait
        }
        XCTAssertEqual(follow.position, 400)
        XCTAssertLessThan(now, 2)
    }

    func testRowsThatMoveInTheListStayWhereTheyAreOnScreen() {
        var follow = ChatFollow()
        follow.rest(at: 500)
        _ = follow.go(to: 520, shift: 0, lead: 100, now: 0)
        let shown = follow.shown(at: 0.1)
        _ = follow.go(to: 420, shift: -100, lead: 100, now: 0.1)
        XCTAssertEqual(follow.shown(at: 0.1), shown - 100, accuracy: 0.001)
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

    @MainActor func testATextThatIsReplacedIsShownAsItIs() {
        let pacer = ChatPacer(text: String(repeating: "Before. ", count: 10), live: true)
        pacer.resume(now: 0)
        pacer.receive("After", live: true, now: 5)
        XCTAssertEqual(pacer.shown, "After")
    }
}
