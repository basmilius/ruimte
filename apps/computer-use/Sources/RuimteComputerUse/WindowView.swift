import ComputerUseCore
import CoreGraphics
import CryptoKit
import Foundation

/// The window an agent works in, as a picture for the person who follows it from Ruimte. It goes past the agent's
/// queue and touches nothing of its session, so watching never slows the agent down or keeps its session alive.
@MainActor
enum WindowView {
    private static let widths: ClosedRange<CGFloat> = 160...1600

    static func of(_ agent: Agent, on screen: AgentScreen, chromium: [pid_t: ChromiumMode], width: Double?, since: String?) async -> [String: Any] {
        guard CGPreflightScreenCaptureAccess(),
              let window = agent.overlay.scenery?.window,
              let picture = try? await WindowCapture.picture(
                  pid: window.pid,
                  windowID: window.id,
                  windowFrame: window.frame,
                  maxWidth: min(max(CGFloat(width ?? 1020), widths.lowerBound), widths.upperBound)
              ),
              let data = await encoded(picture.image, scale: Double(picture.image.width) / Double(max(1, picture.region.width))) else {
            return ["state": "none"]
        }
        // After the capture, so the cursor stands where the picture has it.
        let point = agent.overlay.scenery?.point
        let stamp = SHA256.hash(data: data).prefix(12).map { String(format: "%02x", $0) }.joined()
        var result: [String: Any] = [
            "state": "live",
            "stamp": stamp,
            "width": picture.image.width,
            "height": picture.image.height,
            "scale": Double(picture.image.width) / Double(max(1, picture.region.width)),
            // Chromium draws nothing for a window on a Space nobody sees.
            "still": WindowCapture.window(id: window.id, pid: window.pid)?.onScreen != true && chromium[window.pid, default: .none] != .none,
        ]
        if screen.holds(window.id) {
            result["agentScreen"] = true
        }
        if stamp != since {
            result["image"] = data.base64EncodedString()
        }
        if let title = VisibleText.clean(picture.title) {
            result["title"] = title
        }
        if let point, picture.region.contains(point) {
            result["cursor"] = [
                "x": Double((point.x - picture.region.minX) / picture.region.width),
                "y": Double((point.y - picture.region.minY) / picture.region.height),
                "state": agent.overlay.control.shownState.rawValue,
            ] as [String: Any]
        }
        return result
    }

    @concurrent
    private static func encoded(_ image: CGImage, scale: Double) async -> Data? {
        JPEG.data(image, cornerReach: JPEG.cornerReach * scale)
    }
}
