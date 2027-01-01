import ComputerUseCore
import CoreGraphics
import Testing

struct CursorPlacementTests {
    @Test func theCursorStandsAboveTheSheetsOfItsWindow() {
        let target = window(1, pid: 20, CGRect(x: 0, y: 0, width: 400, height: 300))
        let sheet = window(2, pid: 20, CGRect(x: 50, y: 0, width: 300, height: 200))
        let nested = window(3, pid: 20, CGRect(x: 80, y: 20, width: 200, height: 100))
        let sibling = window(4, pid: 20, CGRect(x: 200, y: 100, width: 400, height: 300))
        let other = window(5, pid: 30, CGRect(x: 100, y: 100, width: 50, height: 50))
        let cursor = window(6, pid: 99, CGRect(x: 0, y: 0, width: 10, height: 10))
        #expect(WindowStack.front(of: target, in: [target], ignoring: 99) == target)
        #expect(WindowStack.front(of: target, in: [nested, cursor, sheet, target], ignoring: 99) == nested)
        #expect(WindowStack.front(of: target, in: [sibling, target], ignoring: 99) == target)
        #expect(WindowStack.front(of: target, in: [sheet, other, target], ignoring: 99) == target)
        #expect(WindowStack.front(of: target, in: [], ignoring: 99) == target)
    }

    @Test func theCursorStaysOnlyWhereTheNextWindowIs() {
        let old = window(1, pid: 20, CGRect(x: 0, y: 0, width: 400, height: 300))
        let sheet = window(2, pid: 20, CGRect(x: 50, y: 0, width: 300, height: 200))
        let elsewhere = window(3, pid: 30, CGRect(x: 2000, y: -500, width: 300, height: 200))
        let point = CGPoint(x: 390, y: 290)
        #expect(WindowStack.keepsCursor(at: point, from: old, to: sheet))
        #expect(WindowStack.keepsCursor(at: point, from: sheet, to: old))
        #expect(!WindowStack.keepsCursor(at: point, from: old, to: elsewhere))
        #expect(!WindowStack.keepsCursor(at: point, from: nil, to: elsewhere))
        #expect(WindowStack.keepsCursor(at: CGPoint(x: 2100, y: -400), from: nil, to: elsewhere))
    }

    private func window(_ id: UInt32, pid: Int32, _ frame: CGRect) -> StackedWindow {
        StackedWindow(id: id, pid: pid, layer: 0, frame: frame)
    }
}
