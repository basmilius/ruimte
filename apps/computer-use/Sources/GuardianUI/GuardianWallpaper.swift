import AppKit
import ComputerUseCore
import CoreImage
import ImageIO
import SwiftUI

struct GuardianWallpaper: View {
    let screen: NSScreen?
    let shift: CGFloat
    @State private var wallpaper: CGImage?
    private let ink = Color(red: 0.031, green: 0.031, blue: 0.047)

    var body: some View {
        GeometryReader { bounds in
            ZStack {
                LinearGradient(colors: [.indigo, .purple, .orange], startPoint: .topLeading, endPoint: .bottomTrailing)
                if let wallpaper {
                    Image(decorative: wallpaper, scale: 1)
                        .resizable()
                        .scaledToFill()
                        .frame(width: bounds.size.width, height: bounds.size.height)
                        .scaleEffect(1.06)
                }
                LinearGradient(stops: [
                    .init(color: ink.opacity(0.30), location: 0),
                    .init(color: ink.opacity(0.46), location: 0.45),
                    .init(color: ink.opacity(0.58), location: 1),
                ], startPoint: .top, endPoint: .bottom)
            }
            .overlay {
                RadialGradient(colors: [ink.opacity(0.28), ink.opacity(0)], center: .center, startRadius: 0, endRadius: 420)
                    .frame(width: 840, height: 840)
                    .scaleEffect(x: 720.0 / 420, y: 1)
                    .offset(y: -shift)
            }
            .task(id: screen) {
                guard let screen, let url = NSWorkspace.shared.desktopImageURL(for: screen), url.isFileURL else {
                    wallpaper = nil
                    return
                }
                let size = bounds.size
                let image = await Task.detached {
                    let cache = URL.applicationSupportDirectory.appending(path: "com.apple.wallpaper")
                    let preview = AerialWallpaper.preview(for: url, directory: cache)
                    return preview.flatMap { Self.load($0, fitting: size) } ?? Self.load(url, fitting: size)
                }.value
                if !Task.isCancelled {
                    wallpaper = image
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The wallpaper is always blurred. Sample it once at reduced resolution instead
    /// of decoding and filtering a full-size desktop image for each status update.
    private nonisolated static func load(_ url: URL, fitting size: CGSize) -> CGImage? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 1024,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        guard size.width > 0, size.height > 0,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        let input = CIImage(cgImage: image)
        let scale = max(size.width / input.extent.width, size.height / input.extent.height)
        let output = input.clampedToExtent()
            .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 1.15])
            .applyingGaussianBlur(sigma: 20 / scale)
        return CIContext().createCGImage(output, from: input.extent)
    }
}
