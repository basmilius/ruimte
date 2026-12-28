import AppKit
import ComputerUseCore
@testable import Phantom
import Testing

/// The cursor's window is only as large as `reach` says, so a sign or ring past it would be cut off.
struct ReachTests {
    @MainActor
    @Test(arguments: PhantomState.allCases)
    func nothingIsDrawnPastTheReach(state: PhantomState) throws {
        let half: CGFloat = 100
        let directions: [ScrollDirection] = state == .scroll ? [.up, .down, .left, .right] : [.down]
        for direction in directions {
            for step in 0..<16 {
                var options = PhantomSnapshot.Options()
                options.time = Double(step) * 0.1
                options.scrollDirection = direction
                let image = try #require(PhantomSnapshot.render(size: CGSize(width: half * 2, height: half * 2), scale: 1) { stage in
                    stage.addSublayer(PhantomSnapshot.cursor(state, at: CGPoint(x: half, y: half), options: options))
                })
                let far = farthest(in: image, from: half)
                #expect(max(far.width, far.height) <= PhantomCursor.reach, "\(state) at \(step)")
            }
        }
    }

    @MainActor
    @Test(arguments: [false, true], [false, true])
    func theLongestNameStaysInTheRoomOnEverySide(left: Bool, above: Bool) throws {
        let half: CGFloat = 250
        let image = try #require(PhantomSnapshot.render(size: CGSize(width: half * 2, height: half * 2), scale: 1) { stage in
            let cursor = PhantomCursor()
            cursor.wear("A name that is a good deal longer than the label has room for", color: .standard)
            cursor.label.place(NameLabel.Placement(left: left, above: above))
            cursor.layer.position = CGPoint(x: half, y: half)
            stage.addSublayer(cursor.layer)
            #expect(cursor.label.width == OverlayStyle.Label.maxWidth)
        })
        let far = farthest(in: image, from: half)
        #expect(far.width <= PhantomCursor.room.width)
        #expect(far.height <= PhantomCursor.room.height)
    }

    @Test func theNameTurnsAtTheEdgesOfTheScreen() {
        let screen = CGRect(x: -1000, y: 0, width: 1000, height: 800)
        #expect(NameLabel.Placement.of(width: 90, at: CGPoint(x: -500, y: 400), in: screen) == NameLabel.Placement())
        #expect(NameLabel.Placement.of(width: 90, at: CGPoint(x: -50, y: 400), in: screen) == NameLabel.Placement(left: true))
        #expect(NameLabel.Placement.of(width: 90, at: CGPoint(x: -500, y: 780), in: screen) == NameLabel.Placement(above: true))
        #expect(NameLabel.Placement.of(width: 90, at: CGPoint(x: -5, y: 795), in: screen) == NameLabel.Placement(left: true, above: true))
    }

    /// The largest horizontal and vertical distance of any painted pixel from the middle.
    private func farthest(in image: CGImage, from middle: CGFloat) -> CGSize {
        guard let data = image.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else {
            return CGSize(width: CGFloat.infinity, height: .infinity)
        }
        var result = CGSize.zero
        for y in 0..<image.height {
            for x in 0..<image.width where bytes[y * image.bytesPerRow + x * 4 + 3] > 0 {
                result.width = max(result.width, abs(CGFloat(x) + 0.5 - middle) + 0.5)
                result.height = max(result.height, abs(CGFloat(y) + 0.5 - middle) + 0.5)
            }
        }
        return result
    }
}

struct JourneyTests {
    private let journey = PhantomJourney(from: CGPoint(x: 0, y: 0), to: CGPoint(x: 300, y: 40), startedAt: 10, duration: 0.5)

    @Test func startsAndEndsWhereItShould() {
        #expect(journey.point(at: 10) == journey.start)
        #expect(journey.point(at: 10.5) == journey.end)
        #expect(journey.point(at: 60) == journey.end)
        #expect(journey.isUnderway(at: 10.4))
        #expect(!journey.isUnderway(at: 10.5))
    }

    @Test func movesAlongWithItsWindow() {
        let moved = journey.shifted(x: -40, y: 25)
        for time in [10, 10.2, 11] {
            let before = journey.point(at: time)
            let after = moved.point(at: time)
            #expect(abs(after.x - before.x + 40) < 0.001)
            #expect(abs(after.y - before.y - 25) < 0.001)
        }
    }

    @Test func aWayWithoutDurationIsAlreadyThere() {
        let there = PhantomJourney(from: .zero, to: CGPoint(x: 5, y: 5), startedAt: 10, duration: 0)
        #expect(there.point(at: 10) == there.end)
    }
}
