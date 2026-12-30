import RuimteIntelligentUI
import RuimtePulsar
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

    func testALumpTakesTheTimeItsLengthNeeds() {
        for (count, longest) in [(200, 0.4), (600, 0.65), (2000, 0.8), (10000, 0.87)] {
            for finished in [false, true] {
                var reveal = ChatReveal(position: 0)
                var now = 0.0
                var largest = 0
                while reveal.position < count, now < 5 {
                    let before = reveal.position
                    reveal.advance(to: count, now: now, finished: finished)
                    largest = max(largest, reveal.position - before)
                    now += ChatReveal.step
                }
                XCTAssertLessThanOrEqual(now, longest + 0.001, "\(count) characters")
                XCTAssertGreaterThan(now, longest / 2, "\(count) characters are seen being written")
                XCTAssertLessThan(largest, count / 3, "\(count) characters")
            }
        }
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

    func testManyWordsAtOnceFadeInAsAFewGroups() {
        var arrivals = ChatWordArrivals()
        arrivals.read("One ", arriving: true, now: 0)
        arrivals.read("One " + String(repeating: "word ", count: 30), arriving: true, now: 1)
        XCTAssertEqual(arrivals.begins.keys.sorted(), [1, 5, 9, 13, 17, 21, 25, 29])
        XCTAssertEqual(arrivals.begins[1] ?? 0, 1, accuracy: 0.0001)
        XCTAssertLessThan(arrivals.begins[29] ?? 2, 1 + ChatReveal.step)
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

    @MainActor func testALumpThatIsThereAtTheFirstDrawIsWrittenFromItsFirstWord() {
        let writer = ChatWriter()
        writer.receive("", at: 0)
        writer.receive(ChatWriter.lump, at: 0.012)
        writer.draw(at: 0.02)
        XCTAssertFalse(writer.shown.isEmpty, "The first words are in the first frame")
        XCTAssertLessThan(writer.shown.count, ChatWriter.lump.count / 5)
        writer.run(until: 0.9)
        XCTAssertEqual(writer.shown, String(ChatWriter.lump.dropLast("list.".count)), "The last word may still grow")
    }

    @MainActor func testAnAnswerThatIsDoneAtTheFirstDrawIsWrittenToItsEnd() {
        let writer = ChatWriter()
        writer.receive("All forty samples pass", streaming: false, at: 0)
        writer.draw(at: 0.02)
        XCTAssertTrue(writer.pacer.arriving)
        writer.run(until: 0.3)
        XCTAssertEqual(writer.shown, "All forty samples pass")

        let long = ChatWriter()
        long.receive(ChatWriter.lump, streaming: false, at: 0)
        long.draw(at: 0.02)
        XCTAssertLessThan(long.shown.count, ChatWriter.lump.count / 5)
        long.run(until: 0.9)
        XCTAssertEqual(long.shown, ChatWriter.lump)
    }

    /// As Claude sent one answer: the item, 2,090 characters 12 ms later and the last 694 in 22 deltas over 2.2 s.
    @MainActor func testAnAnswerThatStartsWithALumpGoesOnWithWhatStreamsAfterIt() {
        let text = String(Array(repeating: ChatWriter.lump, count: 2).joined(separator: "\n\n").prefix(2784))
        let writer = ChatWriter()
        writer.receive("", at: 0)
        writer.receive(String(text.prefix(2090)), at: 0.012)
        writer.draw(at: 0.016)
        var steps: [Int] = []
        for delta in 1...22 {
            let before = writer.shown.count
            writer.run(until: 0.012 + Double(delta) * 0.1)
            steps.append(writer.shown.count - before)
            let sent = 2090 + 694 * delta / 22
            if delta == 8 { XCTAssertGreaterThan(writer.shown.count, 2090, "The lump is written after 0.8 s") }
            if delta > 10 {
                XCTAssertLessThan(2090 + 694 * (delta - 1) / 22 - writer.shown.count, 32 + 12, "delta \(delta)")
            }
            writer.receive(String(text.prefix(sent)), streaming: delta < 22, at: 0.012 + Double(delta) * 0.1)
        }
        XCTAssertTrue(steps.prefix(7).allSatisfy { $0 > 100 && $0 < 500 }, "\(steps)")
        writer.run(until: 2.6)
        XCTAssertEqual(writer.shown, text)
    }

    @MainActor func testARowThatScrollsBackAndAReopenedChatWriteNothingAgain() {
        let writer = ChatWriter()
        writer.receive(ChatWriter.lump, at: 0)
        writer.draw(at: 0)
        writer.run(until: 0.2)
        XCTAssertLessThan(writer.shown.count, ChatWriter.lump.count)
        writer.pacer.leave()
        writer.draw(at: 0.4)
        XCTAssertEqual(writer.shown, ChatWriter.lump)
        XCTAssertFalse(writer.pacer.arriving)
        XCTAssertFalse(writer.pacer.isFresh)

        let items = writer.presentation.values
        writer.presentation.replace(items, info: nil)
        writer.draw(at: 0.5)
        XCTAssertEqual(writer.shown, ChatWriter.lump)
        XCTAssertFalse(writer.pacer.arriving)
    }

    @MainActor func testOnlyWhatBeganOnScreenIsWritten() {
        let reattached = ChatWriter()
        reattached.presentation.batch { reattached.receive(ChatWriter.lump, at: 0) }
        reattached.draw(at: 0)
        XCTAssertEqual(reattached.shown, ChatWriter.lump)

        let missed = ChatWriter()
        missed.receive("The first words ", at: 0)
        missed.draw(at: 0)
        missed.presentation.batch { missed.receive("The first words " + ChatWriter.lump, at: 3) }
        XCTAssertEqual(missed.shown, "The first words " + ChatWriter.lump)
        XCTAssertFalse(missed.pacer.arriving)

        let below = ChatWriter()
        below.receive(ChatWriter.lump, at: 0)
        below.draw(at: 4)
        XCTAssertEqual(below.shown, ChatWriter.lump, "A reader scrolled down to it later")
        XCTAssertFalse(below.pacer.arriving)
    }

    @MainActor func testTheSourceOfABlockLeavesTheProseWhereItIsWritten() {
        let prose = String(repeating: "The slow part was the sort. ", count: 20) + "\n\n"
        let fence = "```ruimte-ui\nCard\n```\n"
        let writer = ChatWriter()
        writer.receive(prose, at: 0)
        writer.draw(at: 0)
        writer.run(until: 0.15)
        let before = writer.shown
        XCTAssertLessThan(before.count, prose.count)
        let block = (prose.utf16.count, fence.utf16.count)
        writer.receive(prose + fence, at: 0.15, block: block)
        XCTAssertEqual(writer.shown, before)
        writer.receive(prose + fence + "And then it went on.", streaming: false, at: 0.16, block: block)
        writer.run(until: 1.2)
        XCTAssertEqual(writer.shown, prose + "And then it went on.")

        let late = ChatWriter()
        late.receive(prose + fence, at: 0)
        late.draw(at: 0)
        late.run(until: 1.2)
        XCTAssertTrue(late.shown.contains("ruimte-ui"))
        late.receive(prose + fence + "More ", at: 1.2, block: block)
        XCTAssertEqual(late.shown, prose, "Its source goes and nothing is written again")
        XCTAssertTrue(late.pacer.isBehind)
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
        let pacer = ChatPacer(text: "The first", live: true, began: 0)
        XCTAssertEqual(pacer.shown, "")
        pacer.resume(now: 0)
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
        let pacer = ChatPacer(text: "The first", live: true, began: 0)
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

    /// What covers the words has their layout worked out again each time the answer grows, so it goes once they stand
    /// there. The text itself is not built anew for that, or VoiceOver loses its place in it.
    @MainActor func testAParagraphThatFadedInKeepsItsElementAndNotItsCovers() async throws {
        try NativePresentationProbe.enableAccessibility()
        let stage = try await ChatStage()
        defer { stage.close() }
        func covers() -> Int {
            NativePresentationProbe.elements(in: stage.window).filter { "\(type(of: $0))" == "ChatVeilView" }.count
        }
        func paragraph() throws -> NSObject {
            try XCTUnwrap(
                NativePresentationProbe.elements(in: stage.window).first {
                    $0.accessibilityLabel?.hasPrefix("The slow part") == true
                })
        }
        var text = "The slow part "
        stage.receive(text, streaming: true)
        for _ in 0..<60 where covers() == 0 { await displayFrames(1) }
        XCTAssertEqual(covers(), 1)
        let element = try paragraph()
        for more in ["was the sort. ", "\n\nIt ran on every key press. "] {
            text += more
            stage.receive(text, streaming: true, textOnly: true)
            for _ in 0..<60 where stage.pacer.isBehind { await displayFrames(1) }
            for _ in 0..<120 where covers() > 0 { await displayFrames(1) }
            XCTAssertEqual(covers(), 0)
            XCTAssertIdentical(try paragraph(), element)
        }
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

    @MainActor func testALumpThatIsThereAtTheFirstDrawIsWritten() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        stage.receive("", streaming: true)
        stage.receive(ChatWriter.lump, streaming: true, textOnly: true)
        let words = await stage.mostFading()
        XCTAssertGreaterThan(words, 5)
    }

    @MainActor func testAnAnswerThatIsDoneAtTheFirstDrawIsWritten() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        stage.receive(ChatWriter.lump, streaming: false)
        let words = await stage.mostFading()
        XCTAssertGreaterThan(words, 5)
    }

    @MainActor func testALumpInARowThatWaitsForItsFirstWordsIsWritten() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        stage.receive("", streaming: true)
        await displayFrames(20)
        stage.receive(ChatWriter.lump, streaming: true, textOnly: true)
        let words = await stage.mostFading()
        XCTAssertGreaterThan(words, 5)
    }

    /// SwiftUI leaves out a change of `task(id:)` after the second in a frame, so the last text of a long frame, during
    /// which the writing caught up, once stayed unwritten for good.
    @MainActor func testTextThatComesInRightAfterTheWritingCaughtUpInTheSameFrameIsWritten() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        var text = "The slow part was the sort. "
        stage.receive(text, streaming: true)
        for _ in 0..<100 where stage.pacer.shown != text { await displayFrames(1) }
        await displayFrames(10)
        for word in ["It ", "ran ", "on ", "every ", "key ", "press. "] {
            text += word
            stage.receive(text, streaming: true, textOnly: true)
            for _ in 0..<20 { await Task.yield() }
        }
        await displayFrames(60)
        XCTAssertEqual(stage.pacer.shown, text)
        stage.receive(text + "Done", streaming: false)
        await displayFrames(60)
        XCTAssertEqual(stage.pacer.shown, text + "Done")
    }

    @MainActor func testMarkdownThatChangesManyTimesInOneFrameDrawsTheLast() async throws {
        let paragraph = "The slow part was the sort, which ran on every keystroke."
        func text(_ count: Int) -> String { Array(repeating: paragraph, count: count).joined(separator: "\n\n") }
        func shown(_ text: String, then more: [String] = []) async -> CGFloat {
            let source = ChatTextSource(text: text)
            let host = UIHostingController(rootView: ChatTextSourceView(source: source))
            let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
            defer { window.close() }
            await displayFrames(10)
            for text in more {
                source.text = text
                for _ in 0..<20 { await Task.yield() }
            }
            await displayFrames(20)
            return host.sizeThatFits(in: CGSize(width: 390, height: CGFloat.greatestFiniteMagnitude)).height
        }
        let grown = await shown(text(1), then: (2...7).map(text))
        let whole = await shown(text(7))
        XCTAssertEqual(grown, whole, accuracy: 1)
    }

    @MainActor func testAnAnswerThatNoRowComesForIsWholeAfterAWhile() async throws {
        let pacer = ChatPacer(text: "It ran on every keystroke.", live: true, began: CACurrentMediaTime())
        for _ in 0..<300 where pacer.isBehind { await displayFrames(1) }
        XCTAssertEqual(pacer.shown, "It ran on every keystroke.")
    }

    /// The cell takes the height of a row a pass after the row grew, and a frame can come in between.
    @MainActor func testARowStandsAtTheTopOfACellThatHasAnotherHeight() async throws {
        let parent = UIViewController()
        let window = UIWindow.showing(parent, size: CGSize(width: 390, height: 700))
        defer { window.close() }
        let cell = ChatHostingCell(frame: CGRect(x: 0, y: 100, width: 390, height: 100))
        parent.view.addSubview(cell)
        let mark = UIView()
        cell.host(in: parent) { ChatMark(view: mark).frame(height: 100) }
        for height in [100.0, 76, 124] {
            cell.frame.size.height = height
            await displayFrames(4)
            XCTAssertEqual(mark.convert(mark.bounds, to: cell).minY, 0, accuracy: 0.5, "\(height)")
            XCTAssertEqual(mark.bounds.height, 100, accuracy: 0.5, "\(height)")
        }
    }

    @MainActor func testNothingMovesWhileTheChatFitsAndOnlyTheAnswerClosesTheGapAtItsEnd() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        func turn(_ state: String) -> ChatItem {
            ChatWire.item("t1", "turn", turn: "t1", at: 0, ["state": .string(state)]).chatItem
        }
        stage.presentation.upsert(turn("running"))
        await displayFrames(20)
        let question = try XCTUnwrap(stage.top(of: "asked"))
        var text = ""
        var answer: CGFloat?
        for _ in 0..<20 {
            text += "It ran on every keystroke. "
            stage.receive(text, streaming: true, textOnly: answer != nil)
            for _ in 0..<3 {
                await displayFrames(1)
                XCTAssertEqual(try XCTUnwrap(stage.top(of: "asked")), question, accuracy: 0.5)
                guard let top = stage.top(of: "answer") else { continue }
                XCTAssertEqual(top, answer ?? top, accuracy: 0.5)
                answer = top
            }
        }
        stage.receive(text, streaming: false)
        stage.presentation.upsert(turn("done"))
        stage.presentation.setInfo(ChatWire.info([:]).chatInfo)
        var last = try XCTUnwrap(answer)
        var steps: [CGFloat] = []
        for _ in 0..<40 {
            await displayFrames(1)
            XCTAssertEqual(try XCTUnwrap(stage.top(of: "asked")), question, accuracy: 0.5)
            let top = try XCTUnwrap(stage.top(of: "answer"))
            steps.append(last - top)
            last = top
        }
        XCTAssertGreaterThan(try XCTUnwrap(answer) - last, 30, "The line of the running turn is gone")
        XCTAssertGreaterThan(steps.min() ?? 0, -0.5)
        XCTAssertLessThan(steps.max() ?? 0, 30)
    }

    @MainActor func testARowThatScrollsBackHalfwayFadesNothingInAgain() async throws {
        let stage = try await ChatStage(earlier: ChatWriter.lump + "\n\n" + ChatWriter.lump)
        defer { stage.close() }
        stage.receive(ChatWriter.lump, streaming: false)
        let words = await stage.mostFading(frames: 8)
        XCTAssertGreaterThan(words, 5)
        let list = try XCTUnwrap(stage.window.descendant(of: ChatTimelineCollection.self))
        list.beginUserScroll()
        list.contentOffset.y = 0
        list.finishUserScroll()
        await displayFrames(6)
        XCTAssertFalse(stage.pacer.isFresh)
        list.goToLatest()
        let again = await stage.mostFading(frames: 20)
        XCTAssertEqual(again, 0)
        XCTAssertEqual(stage.pacer.shown, ChatWriter.lump)
    }

    @MainActor func testAChatThatIsOpenedAgainHalfwayAnAnswerFadesNothingIn() async throws {
        let stage = try await ChatStage()
        stage.receive(ChatWriter.lump, streaming: false)
        let words = await stage.mostFading(frames: 8)
        XCTAssertGreaterThan(words, 5)
        stage.close()
        await displayFrames(4)
        let again = try await ChatStage(presentation: stage.presentation, frames: 1)
        defer { again.close() }
        let more = await again.mostFading()
        XCTAssertEqual(more, 0)
        XCTAssertEqual(again.pacer.shown, ChatWriter.lump)
    }

    @MainActor func testABlockThatArrivesLeavesTheProseBeforeItBeingWritten() async throws {
        let stage = try await ChatStage()
        defer { stage.close() }
        stage.receive("The ", streaming: true)
        await displayFrames(20)
        let prose = "The " + String(repeating: "slow part was the sort, ", count: 8) + "\n\n"
        stage.receive(prose, streaming: true, textOnly: true)
        for _ in 0..<20 where ChatStage.fades(stage.window.layer) == 0 { await displayFrames(1) }
        XCTAssertGreaterThan(ChatStage.fades(stage.window.layer), 0)
        let fence = "```ruimte-ui\nCard\n"
        stage.receive(prose + fence, streaming: true, textOnly: true, block: (prose.utf16.count, fence.utf16.count))
        await displayFrames(2)
        XCTAssertGreaterThan(ChatStage.fades(stage.window.layer), 0)
    }

    @MainActor func testAnAnswerThatWaitsUntilItIsCompleteShowsOnlyTheWritingLine() async throws {
        let stage = try ChatReplyStage(.whole)
        defer { stage.close() }
        await stage.show("Before the card\n\n", card: stage.card(complete: true), "\n\nAfter the card", streaming: true)
        XCTAssertEqual(stage.words, ["Writing…"])
        await stage.show(
            "Before the card\n\n", card: stage.card(complete: true), "\n\nAfter the card", streaming: false)
        XCTAssertFalse(stage.shows("Writing…"))
        for words in ["Before the card", "Four suites pass", "After the card"] {
            XCTAssertTrue(stage.shows(words), words)
        }
    }

    @MainActor func testACardThatIsStillWrittenFailsNothing() async throws {
        for mode in [ChatStreamingMode.words, .blocks] {
            let stage = try ChatReplyStage(mode)
            defer { stage.close() }
            let failed = String(localized: "Could not show this part")
            await stage.show("Before\n\n", card: stage.card(complete: false), "", streaming: true)
            XCTAssertTrue(stage.shows("Four suites pass"))
            XCTAssertFalse(stage.shows(failed) || stage.shows("<Tab") || stage.shows("Tab"), "\(stage.words)")
            await stage.show("Before\n\n", card: stage.card(complete: false), "", streaming: false)
            XCTAssertTrue(stage.shows("<Tab"), "\(stage.words)")
        }
    }

    /// The parse of new Markdown is done beside the main thread, which stood empty meanwhile.
    @MainActor func testAnotherWayToShowRepliesLeavesNoRowEmpty() async throws {
        let stage = try ChatReplyStage(.words)
        defer { stage.close() }
        await stage.show("The first part\n\nThe second part", card: nil, "", streaming: false)
        XCTAssertTrue(stage.shows("The first part"))
        for mode in [ChatStreamingMode.blocks, .whole, .words] {
            stage.change(to: mode)
            XCTAssertTrue(stage.shows("The first part") && stage.shows("The second part"), mode.rawValue)
            await displayFrames(4)
        }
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

/// One reply as its row draws it, with a card in it, in one of the ways to show replies.
@MainActor private final class ChatReplyStage {
    @MainActor @Observable final class Source {
        var item: ChatAssistantItem?
    }

    private struct Reply: View {
        let source: Source
        let cache: UiBlockModelCache

        var body: some View {
            if let item = source.item {
                UiReplyView(item: item, trees: UiReplyTrees(item), pacer: nil) { block in
                    cache.model(itemID: item.id, block: block)
                }
            }
        }
    }

    private let domain = "chat-reply-\(UUID().uuidString)"
    private let defaults: UserDefaults
    private let source = Source()
    private let window: UIWindow
    private let host: UIViewController

    init(_ mode: ChatStreamingMode) throws {
        try NativePresentationProbe.enableAccessibility()
        defaults = try XCTUnwrap(UserDefaults(suiteName: domain))
        defaults.set(mode.rawValue, forKey: Settings.chatStreaming.name)
        let cache = UiBlockModelCache { itemID, block in
            UiBlockModel(chatID: "stage", itemID: itemID, block: block) { _, _ in .object([:]) }
        }
        host = UIHostingController(
            rootView: Reply(source: source, cache: cache).defaultAppStorage(defaults)
                .environment(\.scenePhase, .active))
        window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
    }

    func close() {
        window.close()
        defaults.removePersistentDomain(forName: domain)
    }

    /// A card whose table nobody can read.
    func card(complete: Bool) -> [String: JSONValue] {
        guard case .object(var table) = UiWire.node("table", "Tab", [:]) else { return [:] }
        table["fallback"] = .string("<Tab")
        var card: [String: JSONValue] = [
            "id": .string("card"), "catalogVersion": .number(1), "complete": .bool(complete),
            "nodes": .array([
                UiWire.node(
                    "head", "Summary", [:], [UiWire.node("words", "$text", ["text": .string("Four suites pass")])]),
                .object(table),
            ]),
            "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]), "fallback": .string("Card"),
        ]
        if complete { card["revision"] = .string("1") }
        return card
    }

    func show(_ before: String, card: [String: JSONValue]?, _ after: String, streaming: Bool) async {
        let fence = card == nil ? "" : "```ruimte-ui\ncard\n```"
        var fields: [String: JSONValue] = [
            "text": .string(before + fence + after), "streaming": .bool(streaming),
        ]
        if var card {
            card["start"] = .number(Double(before.utf16.count))
            card["end"] = .number(Double((before + fence).utf16.count))
            fields["ui"] = .array([.object(card)])
        }
        source.item = ChatWire.item("answer", "assistant", at: 2, fields).chatItem.assistantItem
        await displayFrames(30)
    }

    /// Draws it in the same turn of the main thread, before anything beside it is done.
    func change(to mode: ChatStreamingMode) {
        defaults.set(mode.rawValue, forKey: Settings.chatStreaming.name)
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()
    }

    var words: [String] { NativePresentationProbe.labels(in: host.view).filter { !$0.isEmpty } }

    func shows(_ text: String) -> Bool { words.contains { $0.contains(text) } }
}

/// Writes an answer as its row does, on a clock of its own.
@MainActor @Observable private final class ChatTextSource {
    var text: String

    init(text: String) { self.text = text }
}

private struct ChatTextSourceView: View {
    let source: ChatTextSource

    var body: some View { MarkdownMessage(text: source.text, streaming: true) }
}

private struct ChatMark: UIViewRepresentable {
    let view: UIView

    func makeUIView(context: Context) -> UIView { view }

    func updateUIView(_ view: UIView, context: Context) {}
}

@MainActor private final class ChatWriter {
    static let lump = Array(
        repeating: "The slow part was the sort, which ran on every keystroke over the whole list.", count: 26
    ).joined(separator: "\n\n")

    let presentation = ChatPresentation()
    private var now = 0.0
    private var writesAt = 0.0

    init() { presentation.clock = { [unowned self] in now } }

    var pacer: ChatPacer { presentation.entries.first { $0.id == "answer" }!.items[0].pacer }
    var shown: String { pacer.shown }

    func receive(_ text: String, streaming: Bool = true, at time: Double, block: (start: Int, length: Int)? = nil) {
        now = time
        presentation.upsert(ChatWire.answer(text, streaming: streaming, block: block))
    }

    func draw(at time: Double) {
        now = time
        writesAt = time + ChatReveal.step
        pacer.resume(now: time)
    }

    func run(until end: Double) {
        while writesAt <= end {
            now = writesAt
            pacer.write(now: now)
            writesAt += ChatReveal.step
        }
        now = end
    }
}

extension ChatWire {
    /// `block` is where a block of UI starts in the text, and how long its source is.
    fileprivate static func answer(
        _ text: String, streaming: Bool, block: (start: Int, length: Int)? = nil
    ) -> ChatItem {
        var fields: [String: JSONValue] = ["text": .string(text), "streaming": .bool(streaming)]
        if let block {
            fields["ui"] = .array([
                .object([
                    "id": .string("card"), "catalogVersion": .number(1), "complete": .bool(true),
                    "revision": .string("1"),
                    "nodes": .array([UiWire.node("words", "$text", ["text": .string("Card")])]),
                    "defaults": .object([:]), "queries": .object([:]), "diagnostics": .array([]),
                    "fallback": .string("Card"), "start": .number(Double(block.start)),
                    "end": .number(Double(block.start + block.length)),
                ])
            ])
        }
        return item("answer", "assistant", at: 2, fields).chatItem
    }
}

/// A chat on screen with one question, whose answer comes in as events.
@MainActor private final class ChatStage {
    let presentation: ChatPresentation
    let window: UIWindow
    private let model = ChatModel(client: ScriptedMachine([:]), chatID: "chat")

    var pacer: ChatPacer { presentation.entries.first { $0.id == "answer" }!.items[0].pacer }

    convenience init(earlier: String? = nil) async throws {
        let presentation = ChatPresentation()
        presentation.ownThread = true
        presentation.replace(
            (earlier.map { [ChatWire.item("earlier", "assistant", turn: "t0", at: 0, ["text": .string($0)])] } ?? [])
                .map(\.chatItem)
                + [ChatWire.item("asked", "user", at: 1, ["text": .string("What did you change?")]).chatItem],
            info: ChatWire.info(["activeTurnId": .string("t1")]).chatInfo)
        presentation.setConnected(true)
        try await self.init(presentation: presentation, frames: 20)
    }

    init(presentation: ChatPresentation, frames: Int) async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled)
        self.presentation = presentation
        let host = UIHostingController(
            rootView: ChatTimeline(
                presentation: presentation, client: ScriptedMachine([:]), chatID: "chat", uiModels: model.uiModels
            )
            .environment(\.scenePhase, .active))
        window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
        await displayFrames(frames)
    }

    func close() { window.close() }

    /// Where a row is drawn in the window now.
    func top(of id: String) -> CGFloat? {
        guard let list = window.rootViewController?.view.descendant(of: ChatTimelineCollection.self),
            let cell = list.visibleCells.first(where: { ($0 as? ChatHostingCell)?.entryID == id }),
            let drawn = cell.layer.presentation(), let root = window.layer.presentation()
        else { return nil }
        return drawn.convert(drawn.bounds, to: root).minY
    }

    func receive(_ text: String, streaming: Bool, textOnly: Bool = false, block: (start: Int, length: Int)? = nil) {
        presentation.upsert(ChatWire.answer(text, streaming: streaming, block: block), textOnly: textOnly)
    }

    /// The most words that fade in at once over the next frames.
    func mostFading(frames: Int = 20) async -> Int {
        var most = 0
        for _ in 0..<frames {
            await displayFrames(1)
            most = max(most, Self.fades(window.layer))
        }
        return most
    }

    static func fades(_ layer: CALayer) -> Int {
        (layer.animation(forKey: "fade") == nil ? 0 : 1) + (layer.sublayers ?? []).reduce(0) { $0 + fades($1) }
    }
}
