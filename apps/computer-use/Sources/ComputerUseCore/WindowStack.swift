import CoreGraphics
import Foundation

/// One window as the window server lists it: frames in global points, top-left origin.
public struct StackedWindow: Equatable, Sendable {
    public let id: UInt32
    public let pid: Int32
    public let layer: Int
    public let frame: CGRect
    public let alpha: Double
    public let onScreen: Bool

    public init(id: UInt32, pid: Int32, layer: Int, frame: CGRect, alpha: Double = 1, onScreen: Bool = true) {
        self.id = id
        self.pid = pid
        self.layer = layer
        self.frame = frame
        self.alpha = alpha
        self.onScreen = onScreen
    }
}

/// Questions about the on-screen windows, listed front to back the way `CGWindowListCopyWindowInfo` does.
public enum WindowStack {
    /// The app whose window a click at the point lands on; `ignoring` is the helper itself, whose overlay lets clicks through.
    public static func owner(at point: CGPoint, in windows: [StackedWindow], ignoring: Int32) -> Int32? {
        windows.first { $0.pid != ignoring && $0.alpha > 0 && $0.frame.contains(point) }?.pid
    }

    /// AX gives us a frame, not a window number. Include other Spaces when matching it so that an identical
    /// window on this Space cannot stand in for the one the agent is working in.
    public static func cursorTarget(pid: Int32, frame: CGRect, in windows: [StackedWindow]) -> StackedWindow? {
        guard !frame.isEmpty else {
            return nil
        }
        let matches = windows.filter {
            $0.pid == pid && $0.layer == 0 && $0.alpha > 0
                && abs($0.frame.minX - frame.minX) <= 1 && abs($0.frame.minY - frame.minY) <= 1
                && abs($0.frame.maxX - frame.maxX) <= 1 && abs($0.frame.maxY - frame.maxY) <= 1
        }
        return matches.count == 1 ? matches.first : nil
    }

    /// The window to put the cursor above: the target, or the front of the sheets on it, which stand right above it.
    public static func front(of target: StackedWindow, in windows: [StackedWindow], ignoring: Int32) -> StackedWindow {
        guard let position = windows.firstIndex(where: { $0.id == target.id }) else {
            return target
        }
        let above = windows[..<position].reversed().filter { $0.pid != ignoring }
        return above.prefix { isAttached($0, to: target) }.last ?? target
    }

    /// Whether a cursor resting at the point may stay when the agent goes on in another window. Outside that window it
    /// would float over other apps, except when a sheet opens or closes under it.
    public static func keepsCursor(at point: CGPoint, from old: StackedWindow?, to new: StackedWindow) -> Bool {
        new.frame.contains(point) || old.map { isAttached(new, to: $0) } ?? false
    }

    /// The window of an app a click at the point is for: the root the agent works in, or what the app shows over it
    /// there, such as a sheet or a second window, which the agent's picture shows as well. Nil outside the root's own
    /// windows, and for a menu or a popover, which follows the pointer itself.
    public static func clickTarget(at point: CGPoint, root: UInt32, in windows: [StackedWindow]) -> StackedWindow? {
        guard let position = windows.firstIndex(where: { $0.id == root }) else {
            return nil
        }
        let pid = windows[position].pid
        let hit = windows[...position].first { $0.pid == pid && $0.alpha > 0 && $0.frame.contains(point) }
        return hit.flatMap { $0.layer == 0 ? $0 : nil }
    }

    /// Whether an agent stays with its window while the app names another as its key window. It does when the window went
    /// out of sight with its Space, since the person changed that and not the agent. A window that became key while the
    /// Space stayed is one the agent opened.
    public static func staysWithWindow(onScreen: Bool, spaceChanged: Bool, key: UInt32?, keyBefore: UInt32?) -> Bool {
        !onScreen && (spaceChanged || key == keyBefore)
    }

    private static func isAttached(_ window: StackedWindow, to target: StackedWindow) -> Bool {
        window.pid == target.pid && window.layer == 0 && target.frame.insetBy(dx: -1, dy: -1).contains(window.frame)
    }

    /// Whether other apps' normal windows in front of the window hide all of it. Only the normal layer counts:
    /// panels and overlays above it are often transparent where they seem to cover.
    public static func isCovered(_ id: UInt32, in windows: [StackedWindow]) -> Bool {
        guard let position = windows.firstIndex(where: { $0.id == id }) else {
            return false
        }
        let target = windows[position]
        let above = windows[..<position].filter { $0.pid != target.pid && $0.layer == 0 && $0.alpha > 0 }.map(\.frame)
        return isCovered(target.frame, by: above)
    }

    /// Whether the rectangles together hide every point of the frame, to within a point.
    public static func isCovered(_ frame: CGRect, by covers: [CGRect]) -> Bool {
        var left = [frame.standardized]
        for cover in covers {
            left = left.flatMap { subtract(cover, from: $0) }
            if left.isEmpty {
                return true
            }
        }
        return left.allSatisfy { $0.width < 1 || $0.height < 1 }
    }

    /// What is left of a rectangle once another is cut out of it: at most four pieces.
    static func subtract(_ cover: CGRect, from rect: CGRect) -> [CGRect] {
        let overlap = rect.intersection(cover)
        guard !overlap.isNull, overlap.width > 0, overlap.height > 0 else {
            return [rect]
        }
        let pieces = [
            CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: overlap.minY - rect.minY),
            CGRect(x: rect.minX, y: overlap.maxY, width: rect.width, height: rect.maxY - overlap.maxY),
            CGRect(x: rect.minX, y: overlap.minY, width: overlap.minX - rect.minX, height: overlap.height),
            CGRect(x: overlap.maxX, y: overlap.minY, width: rect.maxX - overlap.maxX, height: overlap.height),
        ]
        return pieces.filter { $0.width > 0 && $0.height > 0 }
    }
}
