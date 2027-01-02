import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

final class ChatScrollTests: XCTestCase {
    func testEarlierMessagesAreAskedForWithinOneAndAHalfScreensOfTheTop() {
        let geometry = ChatViewportGeometry(contentHeight: 2_000, height: 600, topInset: 80, bottomInset: 120)
        XCTAssertTrue(geometry.isNearTop(-80))
        XCTAssertTrue(geometry.isNearTop(0))
        XCTAssertTrue(geometry.isNearTop(819))
        XCTAssertFalse(geometry.isNearTop(820))
        XCTAssertFalse(geometry.isNearTop(1_400))
    }

    func testComposerThatFoldsWhileReadingBackDoesNotOpenAgainByItself() {
        let open = ChatViewportGeometry(contentHeight: 2_000, height: 600, topInset: 80, bottomInset: 120)
        XCTAssertFalse(open.readsBack(1_520, before: false))
        XCTAssertFalse(open.readsBack(1_400, before: false))
        XCTAssertTrue(open.readsBack(1_350, before: false))
        let folded = ChatViewportGeometry(contentHeight: 2_000, height: 600, topInset: 80, bottomInset: 70)
        XCTAssertTrue(folded.readsBack(1_400, before: true))
        XCTAssertFalse(folded.readsBack(1_470, before: true))
    }

    func testExpansionRevealsOnlyWhatIsOutsideTheReadableViewport() {
        let geometry = ChatViewportGeometry(contentHeight: 2000, height: 600, topInset: 80, bottomInset: 120)
        func offset(_ top: CGFloat, _ height: CGFloat) -> CGFloat {
            geometry.revealing(CGRect(x: 0, y: top, width: 320, height: height), from: 400)
        }
        XCTAssertEqual(offset(500, 200), 400)
        XCTAssertEqual(offset(800, 200), 528)
        XCTAssertEqual(offset(800, 900), 712)
        XCTAssertEqual(offset(350, 100), 262)
        XCTAssertEqual(offset(0, 900), -80)
    }

    @MainActor func testExpansionWaitsForMeasurementAndKeepsTheClickedHeaderVisible() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 400
        list.finishUserScroll()
        list.changeDisclosure(id: "message-6", expanding: true, headerOffset: 12, animated: false)
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 400, accuracy: 1)
        fixture.layout.heights[6] = 220
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 528, accuracy: 1)
        XCTAssertFalse(list.viewport.followsLatest)

        list.changeDisclosure(id: "message-6", expanding: true, headerOffset: 100, animated: false)
        fixture.layout.heights[6] = 600
        fixture.relayout()
        XCTAssertEqual(
            list.contentOffset.y, 692, accuracy: 1, "Reveal the nested header, not the start of its outer row")
        fixture.layout.heights[11] = 400
        fixture.relayout()
        XCTAssertEqual(
            list.contentOffset.y, 692, accuracy: 1, "Later streaming must leave the expanded content in place")
    }

    @MainActor func testTurnExpansionRevealsInsertedRowsAndDraggingCancelsPendingReveal() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 400
        list.finishUserScroll()
        list.changeDisclosure(
            id: "message-6", followingID: "message-7", expanding: true, headerOffset: 0, animated: false)
        fixture.ids.insert("expanded-work", at: 7)
        fixture.layout.heights.insert(400, at: 7)
        list.reloadData()
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 592, accuracy: 1)

        list.changeDisclosure(id: "message-6", expanding: true, headerOffset: 0, animated: false)
        list.beginUserScroll()
        list.contentOffset.y = 300
        fixture.layout.heights[6] = 600
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 300, accuracy: 1)
    }

    @MainActor func testGoingToLatestTakesOverInteractionAndIgnoresItsLateCompletion() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 200
        list.goToLatest()
        fixture.relayout()
        XCTAssertFalse(list.viewport.isInteracting)
        XCTAssertTrue(list.viewport.followsLatest)
        XCTAssertEqual(list.contentOffset.y, 900, accuracy: 1)
        fixture.layout.heights[11] = 300
        list.finishUserScroll()
        fixture.relayout()
        XCTAssertTrue(list.viewport.followsLatest)
        XCTAssertEqual(list.contentOffset.y, 1100, accuracy: 1)
    }

    @MainActor func testLastTurnExpansionRevealsWorkAppendedAfterItsHeader() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.changeDisclosure(id: "message-11", throughEnd: true, expanding: true, headerOffset: 0, animated: false)
        fixture.ids.append("expanded-work")
        fixture.layout.heights.append(500)
        list.reloadData()
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 1092, accuracy: 1)
        XCTAssertFalse(list.viewport.followsLatest)
    }

    @MainActor func testGoingToLatestCancelsAnActiveNativeScrollAnimation() async {
        let fixture = ChatHostingFixture()
        defer { fixture.close() }
        fixture.state.height = 1200
        await fixture.renderFrames()
        let list = fixture.list
        list.beginUserScroll()
        list.setContentOffset(.zero, animated: false)
        list.finishUserScroll()
        // Take over in the turn the animation starts; on a slow runner a few frames are enough to finish it.
        list.setContentOffset(CGPoint(x: 0, y: 400), animated: true)
        XCTAssertTrue(list.isScrollAnimating)
        list.goToLatest()
        XCTAssertFalse(list.isScrollAnimating)
        await fixture.renderFrames()
        XCTAssertEqual(list.contentOffset.y, list.geometry.bottom, accuracy: 1)
        XCTAssertTrue(list.viewport.followsLatest)
    }

    @MainActor func testHostedRowsResizeWithoutReconfigurationWhenContentGrowsAndCollapses() async throws {
        let fixture = ChatHostingFixture()
        defer { fixture.close() }
        for height in [80.0, 240, 60, 180] {
            fixture.state.height = height
            await fixture.renderFrames()
            let first = try XCTUnwrap(fixture.list.layoutAttributesForItem(at: IndexPath(item: 0, section: 0)))
            let next = try XCTUnwrap(fixture.list.layoutAttributesForItem(at: IndexPath(item: 1, section: 0)))
            XCTAssertEqual(first.frame.height, height, accuracy: 1)
            XCTAssertEqual(next.frame.minY, first.frame.maxY, accuracy: 1)
        }
        XCTAssertEqual(fixture.configurations, 2, "Content changes must resize existing cells without rebuilding them")
    }

    @MainActor func testWhatStandsAboveTheEndOfAnAnswerIsNotMeasuredAgainWhenThatGrows() async throws {
        let answer = ChatGrowingAnswer()
        let fixture = ChatHostingFixture(answer: answer)
        defer { fixture.close() }
        await fixture.renderFrames()
        let height = try fixture.firstCell().frame.height
        XCTAssertGreaterThan(answer.requests, 0)
        answer.requests = 0
        for _ in 0..<12 {
            answer.end += " It goes on with more words."
            await displayFrames(4)
        }
        XCTAssertGreaterThan(try fixture.firstCell().frame.height, height + 20)
        XCTAssertEqual(answer.requests, 0)
    }

    @MainActor func testAPictureThatLoadsAboveTheReaderGrowsUpwards() async throws {
        let fixture = ChatHostingFixture(followers: 30)
        defer { fixture.close() }
        await fixture.renderFrames()
        for scrolling in [true, false] {
            fixture.state.height = 80
            await fixture.renderFrames()
            fixture.list.beginUserScroll()
            fixture.list.contentOffset.y = 40
            if !scrolling { fixture.list.finishUserScroll() }
            await fixture.renderFrames()
            let before = try fixture.followerTop()
            try fixture.firstCell().pictureWillDraw(top: 10)
            fixture.state.height = 200
            await fixture.renderFrames()
            XCTAssertEqual(try fixture.followerTop(), before, accuracy: 1, "scrolling: \(scrolling)")
        }
    }

    @MainActor func testAPictureThatLoadsInViewGrowsDownwards() async throws {
        let fixture = ChatHostingFixture(followers: 30)
        defer { fixture.close() }
        await fixture.renderFrames()
        fixture.list.beginUserScroll()
        fixture.list.contentOffset.y = 40
        await fixture.renderFrames()
        let before = try fixture.followerTop()
        try fixture.firstCell().pictureWillDraw(top: 60)
        fixture.state.height = 200
        await fixture.renderFrames()
        XCTAssertEqual(try fixture.followerTop(), before + 120, accuracy: 1)
    }

    func testLatestFollowsDelayedMeasurementAndKeyboardInsets() {
        let state = ChatViewportState()
        XCTAssertEqual(state.offset(geometry: .init(contentHeight: 1000, height: 600), readingAnchor: nil), 400)
        XCTAssertEqual(state.offset(geometry: .init(contentHeight: 1120, height: 600), readingAnchor: nil), 520)
        XCTAssertEqual(
            state.offset(geometry: .init(contentHeight: 1120, height: 350, bottomInset: 20), readingAnchor: nil), 790)
    }

    func testNewMessagesCannotTakeOverAnActiveDragOrResumeFollowingForAReader() {
        var state = ChatViewportState()
        state.beginInteraction()
        let revision = state.interactionRevision
        XCTAssertNil(state.offset(geometry: .init(contentHeight: 1300, height: 500), readingAnchor: 250))
        state.finishInteraction(geometry: .init(contentHeight: 1300, height: 500), offset: 250)
        XCTAssertFalse(state.followsLatest)
        XCTAssertEqual(state.offset(geometry: .init(contentHeight: 1600, height: 500), readingAnchor: 250), 250)
        state.beginInteraction()
        XCTAssertGreaterThan(state.interactionRevision, revision)
        state.finishInteraction(geometry: .init(contentHeight: 1600, height: 500), offset: 1080)
        XCTAssertTrue(state.followsLatest)
        XCTAssertEqual(state.offset(geometry: .init(contentHeight: 1680, height: 500), readingAnchor: 250), 1180)
    }

    func testPrependingAndChangingTopInsetPreserveTheSameMessageAtTheSameVisiblePosition() {
        var state = ChatViewportState()
        state.readHere()
        let anchor = ChatReadingAnchor(rows: [.init(id: "message", distanceFromTop: -35)])
        let before = anchor.offset(inset: 20) { _ in 600 }
        XCTAssertEqual(before, 615)
        let after = anchor.offset(inset: 40) { _ in 840 }
        XCTAssertEqual(
            state.offset(geometry: .init(contentHeight: 2000, height: 600, topInset: 40), readingAnchor: after), 835)
    }

    func testAReaderWhoseFirstRowFoldedAwayKeepsTheirPlaceByTheNextRowOnScreen() {
        let anchor = ChatReadingAnchor(
            rows: [.init(id: "folded", distanceFromTop: -10), .init(id: "answer", distanceFromTop: 120)])
        XCTAssertEqual(anchor.offset(inset: 0) { $0 == "answer" ? 900 : nil }, 780)
        XCTAssertNil(anchor.offset(inset: 0) { _ in nil })
    }

    func testExpansionStopsFollowingAndShortContentStaysWithinItsInsets() {
        var state = ChatViewportState()
        state.readHere()
        XCTAssertFalse(state.followsLatest)
        XCTAssertEqual(state.offset(geometry: .init(contentHeight: 1600, height: 500), readingAnchor: 410), 410)
        XCTAssertEqual(
            state.offset(geometry: .init(contentHeight: 80, height: 500, topInset: 24), readingAnchor: 410), -24)
    }

    @MainActor func testCollectionKeepsLatestThroughLaterCellMeasurementsAndViewportChanges() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        XCTAssertEqual(list.contentOffset.y, 900, accuracy: 1)
        fixture.layout.heights[11] = 280
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 1080, accuracy: 1)
        list.frame.size.height = 200
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 1180, accuracy: 1)
        list.frame.size.height = 300
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 1080, accuracy: 1)
    }

    @MainActor func testNativeOffsetChangesAreNotPinnedForAReaderWhenContentAndViewportHaveNotChanged() {
        let fixture = ChatLayoutFixture()
        fixture.list.contentInset.top = 80
        fixture.list.contentInset.bottom = 120
        fixture.relayout()
        fixture.list.beginUserScroll()
        fixture.list.contentOffset.y = 700
        fixture.list.finishUserScroll()
        XCTAssertFalse(fixture.list.viewport.followsLatest)
        for offset in [700.0, 420, 180, -40] {
            fixture.list.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
            fixture.relayout()
            XCTAssertEqual(fixture.list.contentOffset.y, offset, accuracy: 1)
        }
    }

    @MainActor func testEveryIdleLayoutReturnsToLatestWhileFollowing() {
        let fixture = ChatLayoutFixture()
        fixture.list.contentInset.bottom = 120
        fixture.relayout()
        XCTAssertTrue(fixture.list.viewport.followsLatest)
        XCTAssertEqual(fixture.list.contentOffset.y, 1020, accuracy: 1)
        fixture.list.setContentOffset(CGPoint(x: 0, y: 420), animated: false)
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 1020, accuracy: 1)
    }

    @MainActor func testCollectionPreservesReaderAcrossPrependAndFurtherDelayedHeightChanges() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 615
        list.finishUserScroll()
        XCTAssertFalse(list.viewport.followsLatest)
        list.prepareForContentChange()
        fixture.ids.insert("older", at: 0)
        fixture.layout.heights.insert(140, at: 0)
        list.reloadData()
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 755, accuracy: 1)
        fixture.layout.heights[0] = 200
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 815, accuracy: 1)
        XCTAssertFalse(list.viewport.followsLatest)
    }

    @MainActor func testCollectionDoesNotScrollStreamingOutputDuringDragOrDeceleration() {
        let fixture = ChatLayoutFixture()
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 420
        fixture.layout.heights[11] = 300
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 420, accuracy: 1)
        fixture.layout.heights[11] = 450
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 420, accuracy: 1)
        list.finishUserScroll()
        fixture.layout.heights[11] = 600
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 420, accuracy: 1)
    }

    @MainActor func testAListOnScreenFlowsToItsNewEnd() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        let list = fixture.list
        XCTAssertEqual(list.contentOffset.y, 900)
        fixture.layout.heights[11] = 140
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 940)
        let motion = try XCTUnwrap(fixture.lastRowMotion())
        XCTAssertEqual(motion.fromValue as? Double ?? 0, 40, accuracy: 0.001, "Drawn where it was")
        XCTAssertEqual(motion.toValue as? Double, 0)
        fixture.now += 3
        fixture.layout.heights[11] = 180
        fixture.relayout()
        XCTAssertEqual(fixture.lastRowMotion()?.fromValue as? Double ?? 0, 40, accuracy: 0.2)
    }

    @MainActor func testABlockTallerThanTheRoomAboveIsNoReaderWhoScrolledBack() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        fixture.layout.heights[11] = 350
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 999)
        XCTAssertEqual(fixture.list.settledOffset, 1150)
        let motion = try XCTUnwrap(fixture.lastRowMotion())
        XCTAssertEqual(motion.fromValue as? Double ?? 0, 99, accuracy: 0.5)
        XCTAssertEqual(motion.toValue as? Double ?? 0, -151, accuracy: 0.5, "Drawn on to the end, ahead of the list")
        for _ in 0..<24 {
            fixture.now += ChatFollow.frame
            fixture.relayout()
        }
        XCTAssertEqual(fixture.list.contentOffset.y, 1150, accuracy: 0.5)
        fixture.list.beginUserScroll()
        XCTAssertEqual(fixture.list.contentOffset.y, 1150, accuracy: 3, "Drawn there a fifth of a second later")
    }

    @MainActor func testTheListStandsAsFarAheadAsNoRowOnScreenIsDropped() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        XCTAssertEqual(fixture.list.contentOffset.y, 900, accuracy: 0.5)
        fixture.layout.heights[11] = 300
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 999, accuracy: 0.5, "The row that ends at 1000 is still drawn")

        // Under a long answer there is nothing to drop, and one offset takes it to the end.
        fixture.now += 5
        fixture.layout.heights[11] = 1000
        fixture.relayout()
        fixture.now += 5
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, fixture.list.geometry.bottom, accuracy: 0.5)
        fixture.layout.heights[11] = 1250
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, fixture.list.geometry.bottom, accuracy: 0.5)
        XCTAssertNotNil(fixture.lastRowMotion())
    }

    @MainActor func testAFingerStopsTheListWhereItIsDrawnAndFollowingResumesFromThere() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        let list = fixture.list
        fixture.layout.heights[11] = 140
        fixture.relayout()
        fixture.now += 0.05
        list.beginUserScroll()
        let held = list.contentOffset.y
        XCTAssertGreaterThan(held, 905)
        XCTAssertLessThan(held, 935)
        XCTAssertNil(fixture.lastRowMotion(), "No motion is left to fight the finger")
        fixture.layout.heights[11] = 160
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, held)
        list.finishUserScroll()
        XCTAssertTrue(list.viewport.followsLatest)
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 960, accuracy: 0.5)
        XCTAssertEqual(fixture.lastRowMotion()?.fromValue as? Double ?? 0, 960 - held, accuracy: 0.5)
    }

    @MainActor func testARowThatFoldsAboveTheEndMovesNothingOnScreen() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        fixture.layout.heights[9] = 40
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 840, accuracy: 0.5)
        XCTAssertNil(fixture.lastRowMotion())
    }

    @MainActor func testGoingToLatestStandsThereAtOnceAlsoForRowsThatMeasureLate() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 100
        list.finishUserScroll()
        list.goToLatest()
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 900, accuracy: 0.5)
        fixture.now += 0.1
        fixture.layout.heights[11] = 160
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, 960, accuracy: 0.5)
        XCTAssertNil(fixture.lastRowMotion())
        fixture.now += 1
        fixture.layout.heights[11] = 180
        fixture.relayout()
        XCTAssertNotNil(fixture.lastRowMotion(), "An answer after it flows again")
    }

    @MainActor func testAReaderStaysInPlaceWhileAnAnswerGrowsUntilTheyGoToLatest() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        let list = fixture.list
        list.beginUserScroll()
        list.contentOffset.y = 300
        list.finishUserScroll()
        for step in 1...30 {
            fixture.now += 1.0 / 60
            fixture.layout.heights[11] = 100 + CGFloat(step) * 10
            fixture.relayout()
            XCTAssertEqual(list.contentOffset.y, 300, accuracy: 0.5, "step \(step)")
        }
        XCTAssertFalse(list.viewport.followsLatest)
        list.goToLatest()
        fixture.relayout()
        XCTAssertEqual(list.contentOffset.y, list.geometry.bottom, accuracy: 0.5)
        XCTAssertNil(fixture.lastRowMotion())
    }

    @MainActor func testAPersonsOwnMessageStandsAtTheEndInTheFrameItAppears() async throws {
        for readsBack in [false, true] {
            let presentation = ChatPresentation()
            presentation.ownThread = true
            let paragraph = String(repeating: "The queue holds one entry per file. ", count: 12)
            presentation.replace(
                (0..<8).flatMap { index in
                    [
                        ChatWire.item(
                            "q\(index)", "user", turn: "t\(index)", at: Double(index), ["text": .string("Why?")]),
                        ChatWire.item(
                            "a\(index)", "assistant", turn: "t\(index)", at: Double(index),
                            ["text": .string(paragraph)]),
                    ]
                }.map(\.chatItem), info: ChatWire.info(["activeTurnId": .string("t7")]).chatInfo)
            presentation.setConnected(true)
            let host = UIHostingController(
                rootView: ChatTimeline(presentation: presentation, client: ScriptedMachine([:]), chatID: "chat"))
            let window = UIWindow.showing(host, size: CGSize(width: 390, height: 700))
            defer { window.close() }
            await displayFrames(20)
            let list = try XCTUnwrap(host.view.descendant(of: ChatTimelineCollection.self))
            if readsBack {
                list.beginUserScroll()
                list.contentOffset.y = 60
                list.finishUserScroll()
                await displayFrames(4)
            }
            XCTAssertEqual(list.viewport.followsLatest, !readsBack)
            var rows = list.numberOfItems(inSection: 0)
            if readsBack {
                // From the queue or from another device.
                let before = list.contentOffset.y
                presentation.upsert(
                    ChatWire.item("queued", "user", turn: "t8", at: 8, ["text": .string(paragraph)]).chatItem)
                for _ in 0..<30 where list.numberOfItems(inSection: 0) == rows { await displayFrames(1) }
                await displayFrames(6)
                XCTAssertGreaterThan(list.numberOfItems(inSection: 0), rows)
                XCTAssertEqual(list.contentOffset.y, before, accuracy: 1)
                XCTAssertFalse(list.viewport.followsLatest)
                rows = list.numberOfItems(inSection: 0)
            }
            presentation.upsert(
                ChatWire.item("sent", "user", turn: "t9", at: 9, ["text": .string(paragraph)]).chatItem)
            if readsBack { presentation.sent(.object(["queued": .bool(false)])) }
            for _ in 0..<30 where list.numberOfItems(inSection: 0) == rows { await displayFrames(1) }
            XCTAssertGreaterThan(list.numberOfItems(inSection: 0), rows)
            for frame in 0..<6 {
                XCTAssertEqual(list.contentOffset.y, list.geometry.bottom, accuracy: 1, "frame \(frame)")
                XCTAssertTrue(
                    list.visibleCells.allSatisfy { $0.layer.animation(forKey: "follow") == nil }, "frame \(frame)")
                await displayFrames(1)
            }
            XCTAssertTrue(list.viewport.followsLatest)
        }
    }

    @MainActor func testMoreThanAScreenOrWhatWasMissedIsTakenAtOnce() throws {
        let fixture = try ChatLayoutFixture.onScreen()
        defer { fixture.close() }
        fixture.layout.heights[11] = 500
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 1300, accuracy: 0.5)
        XCTAssertNil(fixture.lastRowMotion())
        fixture.now += 5
        fixture.list.jumpToEnd(for: 1)
        fixture.layout.heights[11] = 600
        fixture.relayout()
        XCTAssertEqual(fixture.list.contentOffset.y, 1400, accuracy: 0.5)
        XCTAssertNil(fixture.lastRowMotion())
    }
}

@MainActor @Observable
private final class ChatHostingState {
    var height: CGFloat = 80
}

private struct ChatResizingContent: View {
    let state: ChatHostingState
    var body: some View {
        Text("Growing chat content")
            .frame(maxWidth: .infinity)
            .frame(height: state.height)
            .fixedSize(horizontal: false, vertical: true)
            .ignoresSafeArea()
    }
}

@MainActor @Observable
private final class ChatGrowingAnswer {
    var end = "The last paragraph."
    /// How often a paragraph above the last one was asked for its height.
    @ObservationIgnored var requests = 0
}

private struct ChatGrowingAnswerContent: View {
    let answer: ChatGrowingAnswer

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(0..<4) { _ in
                ChatCountedHeight(answer: answer) { Text("A paragraph that is done and takes more than one line.") }
            }
            Text(answer.end)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct ChatCountedHeight: Layout {
    let answer: ChatGrowingAnswer

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        MainActor.assumeIsolated { answer.requests += 1 }
        return subviews.first?.sizeThatFits(proposal) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: proposal)
    }
}

@MainActor
private final class ChatHostingFixture: NSObject, UICollectionViewDataSource {
    let state = ChatHostingState()
    let parent = UIViewController()
    let window: UIWindow
    let list: ChatTimelineCollection
    private(set) var configurations = 0
    private let followers: Int
    /// Stands in the first row, in place of content with a height of its own.
    private let answer: ChatGrowingAnswer?

    init(followers: Int = 1, answer: ChatGrowingAnswer? = nil) {
        self.followers = followers
        self.answer = answer
        var configuration = UICollectionLayoutListConfiguration(appearance: .plain)
        configuration.showsSeparators = false
        let layout = UICollectionViewCompositionalLayout.list(using: configuration)
        list = ChatTimelineCollection(frame: CGRect(x: 0, y: 0, width: 320, height: 600), collectionViewLayout: layout)
        window = UIWindow(windowScene: testScene)
        super.init()
        list.contentInsetAdjustmentBehavior = .never
        list.register(ChatHostingCell.self, forCellWithReuseIdentifier: "hosted")
        list.dataSource = self
        parent.view.addSubview(list)
        window.rootViewController = parent
        window.makeKeyAndVisible()
        list.reloadData()
    }

    func close() {
        window.close()
    }

    func renderFrames() async { await displayFrames(8) }

    func firstCell() throws -> ChatHostingCell {
        try XCTUnwrap(list.cellForItem(at: IndexPath(item: 0, section: 0)) as? ChatHostingCell)
    }

    /// Where the row under the first one stands on screen.
    func followerTop() throws -> CGFloat {
        let row = try XCTUnwrap(list.layoutAttributesForItem(at: IndexPath(item: 1, section: 0)))
        return row.frame.minY - list.contentOffset.y
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        1 + followers
    }

    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell
    {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: "hosted", for: indexPath) as! ChatHostingCell
        configurations += 1
        cell.host(in: parent) {
            if indexPath.item == 0, let answer {
                ChatGrowingAnswerContent(answer: answer)
            } else if indexPath.item == 0 {
                ChatResizingContent(state: state)
            } else {
                Text("Following message").frame(height: 44)
            }
        }
        return cell
    }
}

@MainActor
private final class ChatLayoutFixture: NSObject, UICollectionViewDataSource {
    var ids = (0..<12).map { "message-\($0)" }
    let layout: ChatMeasuredLayout
    let list: ChatTimelineCollection
    var now = 0.0
    private var window: UIWindow?

    /// In a window, where the list flows, past the time its rows get to settle.
    static func onScreen() throws -> ChatLayoutFixture {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled || UIAccessibility.isVoiceOverRunning)
        let fixture = ChatLayoutFixture()
        let window = UIWindow(windowScene: testScene)
        window.addSubview(fixture.list)
        window.isHidden = false
        fixture.window = window
        fixture.relayout()
        fixture.now = 10
        fixture.relayout()
        fixture.now = 20
        return fixture
    }

    func close() { window?.isHidden = true }

    func lastRowMotion() -> CASpringAnimation? {
        let row = list.cellForItem(at: IndexPath(item: ids.count - 1, section: 0))
        return row?.layer.animation(forKey: "follow") as? CASpringAnimation
    }

    override init() {
        let layout = ChatMeasuredLayout()
        self.layout = layout
        list = ChatTimelineCollection(frame: CGRect(x: 0, y: 0, width: 320, height: 300), collectionViewLayout: layout)
        super.init()
        list.clock = { [weak self] in self?.now ?? 0 }
        list.contentInsetAdjustmentBehavior = .never
        list.register(UICollectionViewCell.self, forCellWithReuseIdentifier: "message")
        list.dataSource = self
        list.captureReadingAnchor = { [weak self] in
            guard let self else { return nil }
            let top = self.list.contentOffset.y + self.list.adjustedContentInset.top
            let rows = self.list.indexPathsForVisibleItems.sorted().compactMap { index -> ChatReadingAnchor.Row? in
                guard self.ids.indices.contains(index.item),
                    let attributes = self.layout.layoutAttributesForItem(at: index), attributes.frame.maxY > top
                else { return nil }
                return .init(id: self.ids[index.item], distanceFromTop: attributes.frame.minY - top)
            }
            return rows.isEmpty ? nil : ChatReadingAnchor(rows: rows)
        }
        list.itemTop = { [weak self] id in
            guard let self, let index = self.ids.firstIndex(of: id) else { return nil }
            return self.layout.layoutAttributesForItem(at: IndexPath(item: index, section: 0))?.frame.minY
        }
        list.itemFrame = { [weak self] id in
            guard let self, let index = self.ids.firstIndex(of: id) else { return nil }
            return self.layout.layoutAttributesForItem(at: IndexPath(item: index, section: 0))?.frame
        }
        list.reloadData()
        relayout()
    }

    func relayout() {
        layout.invalidateLayout()
        list.setNeedsLayout()
        list.layoutIfNeeded()
    }

    func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int { ids.count }
    func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell
    {
        collectionView.dequeueReusableCell(withReuseIdentifier: "message", for: indexPath)
    }
}

@MainActor
private final class ChatMeasuredLayout: UICollectionViewLayout {
    var heights: [CGFloat] = Array(repeating: 100, count: 12)

    override var collectionViewContentSize: CGSize { CGSize(width: 320, height: heights.reduce(0, +)) }
    override func layoutAttributesForItem(at indexPath: IndexPath) -> UICollectionViewLayoutAttributes? {
        guard heights.indices.contains(indexPath.item) else { return nil }
        let attributes = UICollectionViewLayoutAttributes(forCellWith: indexPath)
        attributes.frame = CGRect(
            x: 0, y: heights.prefix(indexPath.item).reduce(0, +), width: 320, height: heights[indexPath.item])
        return attributes
    }
    override func layoutAttributesForElements(in rect: CGRect) -> [UICollectionViewLayoutAttributes]? {
        heights.indices.compactMap { layoutAttributesForItem(at: IndexPath(item: $0, section: 0)) }.filter {
            $0.frame.intersects(rect)
        }
    }
    override func shouldInvalidateLayout(forBoundsChange newBounds: CGRect) -> Bool {
        newBounds.size != collectionView?.bounds.size
    }
}
