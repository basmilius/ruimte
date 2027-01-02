import ApplicationServices
import ComputerUseCore
import CoreGraphics
import Foundation
@preconcurrency import ScreenCaptureKit

enum WindowCapture {
    /// A capture and the window it was taken of, for asking the window server about that window afterwards.
    struct Shot {
        let result: CaptureResult
        let windowID: CGWindowID
    }

    /// What a window looks like now, and the global area it shows.
    struct Picture {
        let image: CGImage
        let region: CGRect
        let title: String?
        let windowID: CGWindowID
    }

    static func capture(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, label: String, maxWidth: CGFloat, directory: URL) async throws -> Shot {
        let picture = try await picture(pid: pid, windowID: windowID, windowFrame: windowFrame, maxWidth: maxWidth)
        let path = try writePNG(picture.image, label: label, directory: directory)
        let result = CaptureResult(
            path: path,
            pixelWidth: picture.image.width,
            pixelHeight: picture.image.height,
            origin: picture.region.origin,
            pointSize: picture.region.size
        )
        return Shot(result: result, windowID: picture.windowID)
    }

    /// Captures a window by itself, so what covers it never shows and a window behind the person's work is
    /// captured whole; a minimized one gives its last frame. A sheet, an open menu or a popover is a window of
    /// its own and cannot be captured alone: a sheet comes back over its parent shrunk into the sheet's size.
    /// With one of those up, the app's windows are composed on their display instead, which only an app's windows
    /// on screen can be, and which leaves the windows of other apps out all the same. The overlay is in neither.
    static func picture(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, maxWidth: CGFloat) async throws -> Picture {
        let aim = try await aim(pid: pid, windowID: windowID, windowFrame: windowFrame, maxWidth: maxWidth)
        let image = try await SCScreenshotManager.captureImage(contentFilter: aim.filter, configuration: aim.configuration)
        return Picture(image: image, region: aim.region, title: aim.title, windowID: aim.windowID)
    }

    /// What to point a capture at: the window alone, or with what the app shows over it.
    struct Aim {
        let filter: SCContentFilter
        let configuration: SCStreamConfiguration
        let region: CGRect
        let title: String?
        let windowID: CGWindowID
    }

    static func aim(pid: pid_t, windowID: CGWindowID, windowFrame: CGRect, maxWidth: CGFloat) async throws -> Aim {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        let own = content.windows.filter { $0.owningApplication?.processID == pid }
        guard let root = own.first(where: { $0.windowID == windowID && $0.windowLayer == 0 && $0.frame.intersects(windowFrame) }) else {
            throw AgentError("no window of this app to capture (on another Space?)")
        }
        let above = root.isOnScreen ? windowsAbove(root.windowID, pid: pid) : []
        let extras = above.compactMap { window in own.first { $0.windowID == window.id } }
        let filter: SCContentFilter
        let configuration: SCStreamConfiguration
        let region: CGRect
        if extras.isEmpty {
            region = root.frame
            filter = SCContentFilter(desktopIndependentWindow: root)
            configuration = configured(size: region.size, scale: min(CGFloat(filter.pointPixelScale), maxWidth / max(1, region.width)))
            configuration.ignoreShadowsSingleWindow = true
        } else {
            (filter, configuration, region) = try composed([root] + extras, content: content, maxWidth: maxWidth)
        }
        return Aim(filter: filter, configuration: configuration, region: region, title: root.title, windowID: root.windowID)
    }

    /// The windows as their display shows them, over the area of the first; menus and popovers may hang outside it.
    private static func composed(_ windows: [SCWindow], content: SCShareableContent, maxWidth: CGFloat) throws -> (SCContentFilter, SCStreamConfiguration, CGRect) {
        let rootFrame = windows[0].frame
        guard let display = content.displays.first(where: { $0.frame.contains(rootFrame.center) }) ?? content.displays.first else {
            throw AgentError("no display to capture from")
        }
        var region = rootFrame
        for window in windows.dropFirst() where window.frame.intersects(display.frame) {
            region = region.union(window.frame)
        }
        region = region.intersection(display.frame).integral
        guard !region.isNull, region.width >= 1, region.height >= 1 else {
            throw AgentError("the window is not on a display that can be captured")
        }
        let filter = SCContentFilter(display: display, including: windows)
        let scale = min(CGFloat(filter.pointPixelScale), maxWidth / region.width)
        let configuration = configured(size: region.size, scale: scale)
        configuration.sourceRect = region.offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
        return (filter, configuration, region)
    }

    private static func configured(size: CGSize, scale: CGFloat) -> SCStreamConfiguration {
        let configuration = SCStreamConfiguration()
        configuration.width = max(1, Int((size.width * scale).rounded()))
        configuration.height = max(1, Int((size.height * scale).rounded()))
        configuration.showsCursor = false
        configuration.backgroundColor = CGColor.clear
        return configuration
    }

    /// The app's windows in front of the window: its sheets, open menus and popovers.
    static func windowsAbove(_ id: CGWindowID, pid: pid_t) -> [StackedWindow] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenAboveWindow], id) as? [[String: Any]] ?? []
        return list.compactMap(stackedWindow).filter { $0.pid == pid }
    }

    /// The title a window has now, which changes under a film without the window changing.
    static func title(of id: CGWindowID) -> String? {
        let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]] ?? []
        return list.first { ($0[kCGWindowNumber as String] as? Int).map(CGWindowID.init) == id }?[kCGWindowName as String] as? String
    }

    static func onScreenStack() -> [StackedWindow] {
        stack(includingOtherSpaces: false)
    }

    static func stack(includingOtherSpaces: Bool) -> [StackedWindow] {
        let scope: CGWindowListOption = includingOtherSpaces ? .optionAll : .optionOnScreenOnly
        let list = CGWindowListCopyWindowInfo([scope, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return list.compactMap(stackedWindow)
    }

    private static func stackedWindow(_ entry: [String: Any]) -> StackedWindow? {
        guard let id = entry[kCGWindowNumber as String] as? Int,
              let pid = entry[kCGWindowOwnerPID as String] as? Int,
              let bounds = entry[kCGWindowBounds as String] as? NSDictionary,
              let frame = CGRect(dictionaryRepresentation: bounds) else {
            return nil
        }
        return StackedWindow(
            id: CGWindowID(id),
            pid: pid_t(pid),
            layer: entry[kCGWindowLayer as String] as? Int ?? 0,
            frame: frame,
            alpha: entry[kCGWindowAlpha as String] as? Double ?? 1,
            onScreen: entry[kCGWindowIsOnscreen as String] as? Bool == true
        )
    }

    /// One normal window by its number, on any Space. Cheap enough to ask every frame, and it answers while the app hangs.
    static func window(id: CGWindowID, pid: pid_t) -> StackedWindow? {
        let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]] ?? []
        return list.compactMap(stackedWindow).first { $0.id == id && $0.pid == pid && $0.layer == 0 && $0.alpha > 0 }
    }

    /// The window server's window of an accessibility window, on any Space: by its number, else by its frame.
    static func window(of element: AXUIElement, pid: pid_t, frame: CGRect?) -> StackedWindow? {
        if let number = PrivateAPI.windowNumber(of: element) {
            return window(id: number, pid: pid)
        }
        return frame.flatMap { WindowStack.cursorTarget(pid: pid, frame: $0, in: stack(includingOtherSpaces: true)) }
    }

    private static func writePNG(_ image: CGImage, label: String, directory: URL) throws -> String {
        let manager = FileManager.default
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        pruneOldFiles(in: directory)
        let safeLabel = label.map { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" ? $0 : "-" }
        let stamp = Int(Date().timeIntervalSince1970 * 1000)
        let url = directory.appendingPathComponent("\(String(safeLabel))-\(stamp).png")
        try PNG.write(image, to: url)
        return url.path
    }

    private static func pruneOldFiles(in directory: URL) {
        let manager = FileManager.default
        let cutoff = Date().addingTimeInterval(-3600)
        let files = (try? manager.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for file in files where file.pathExtension == "png" {
            let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantFuture
            if modified < cutoff {
                try? manager.removeItem(at: file)
            }
        }
    }
}
