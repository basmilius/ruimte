import ImageIO
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit

struct ProjectArtwork: View {
    let session: SharedMachineSession
    let project: ProjectSummary
    var size: CGFloat = 42
    var inset: CGFloat = 4
    @Environment(\.colorScheme) private var colorScheme
    @State private var image: UIImage?

    private var request: ProjectArtworkRequest? {
        ProjectArtworkRequest(
            machineID: session.machine.id, publicKey: session.machine.publicKey,
            project: project, dark: colorScheme == .dark)
    }

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).renderingMode(.original).resizable().scaledToFit().padding(inset)
            } else if case .lucide(let icon) = project.icon {
                LucideIcon(name: icon.value, size: (size * 0.55).rounded())
                    .foregroundStyle(MobileStyle.accent)
            } else {
                Text(String(project.name.prefix(1)).uppercased())
                    .font(.system(size: (size * 0.48).rounded(), weight: .semibold)).foregroundStyle(MobileStyle.accent)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .task(id: ProjectArtworkLoadID(request: request, generation: session.generation, connected: session.connected))
        {
            image = request.flatMap { ProjectArtworkLoader.shared.cached($0) }
            guard let request, session.connected else { return }
            do {
                let loaded = try await ProjectArtworkLoader.shared.load(request, client: session.rpc)
                try Task.checkCancellation()
                image = loaded
            } catch {}
        }
    }
}

private struct ProjectArtworkLoadID: Hashable {
    let request: ProjectArtworkRequest?
    let generation: Int
    let connected: Bool
}

struct ProjectArtworkRequest: Hashable {
    let machineID: String
    let publicKey: String
    let projectID: String
    let version: String
    let dark: Bool

    init?(machineID: String, publicKey: String, project: ProjectSummary, dark: Bool) {
        guard case .image(let icon) = project.icon, !icon.version.isEmpty, !project.projectId.isEmpty else {
            return nil
        }
        self.machineID = machineID
        self.publicKey = publicKey
        self.projectID = project.projectId
        self.version = icon.version
        self.dark = dark
    }

    var resource: JSONValue {
        .object([
            "kind": .string("projectIcon"), "projectId": .string(projectID), "theme": .string(dark ? "dark" : "light"),
        ])
    }
}

@MainActor
final class ProjectArtworkLoader {
    static let shared = ProjectArtworkLoader()
    static let maximumBytes = 256 * 1024
    private var images: [ProjectArtworkRequest: UIImage] = [:]
    private var recency: [ProjectArtworkRequest] = []
    private var loading: [ProjectArtworkRequest: Task<UIImage, Error>] = [:]
    private let svg = ProjectSVGRasterizer()

    func cached(_ request: ProjectArtworkRequest) -> UIImage? { images[request] }

    func load(_ request: ProjectArtworkRequest, client: any MachineRequesting) async throws -> UIImage {
        if let image = images[request] { return image }
        if let task = loading[request] { return try await task.value }
        let task = Task {
            let resource = try await client.readResource(request.resource, maxBytes: Self.maximumBytes)
            let mime = resource.mime.split(separator: ";", maxSplits: 1).first?.lowercased() ?? ""
            if mime == "image/svg+xml" {
                let image = try await svg.render(resource.data)
                // A black logo vanishes on a dark surface, so it turns white there, as on the desktop.
                return request.dark && Self.isBlack(image) ? Self.white(image) : image
            }
            guard mime.hasPrefix("image/"), let image = Self.thumbnail(resource.data) else {
                throw ProjectArtworkError.invalidImage
            }
            return image
        }
        loading[request] = task
        defer { loading[request] = nil }
        let image = try await task.value
        images[request] = image
        recency.removeAll { $0 == request }
        recency.append(request)
        while recency.count > 96 { images.removeValue(forKey: recency.removeFirst()) }
        return image
    }

    /// Whether every visible pixel is black or nearly so, read from a 64 by 64 copy as the desktop's
    /// `iconAppearanceFromPixels` reads it.
    static func isBlack(_ image: UIImage) -> Bool {
        guard let cgImage = image.cgImage else { return false }
        let side = 64
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
            guard
                let context = CGContext(
                    data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
            else { return false }
            let scale = CGFloat(side) / CGFloat(max(cgImage.width, cgImage.height, 1))
            context.draw(
                cgImage,
                in: CGRect(x: 0, y: 0, width: CGFloat(cgImage.width) * scale, height: CGFloat(cgImage.height) * scale))
            return true
        }
        guard drawn else { return false }
        var visible = false
        for index in stride(from: 0, to: pixels.count, by: 4) where pixels[index + 3] >= 26 {
            visible = true
            // Premultiplied, so a channel is compared against the pixel's own alpha.
            let alpha = CGFloat(pixels[index + 3]) / 255
            let high = CGFloat(max(pixels[index], pixels[index + 1], pixels[index + 2])) / alpha
            if high > 12 { return false }
        }
        return visible
    }

    static func white(_ image: UIImage) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = image.scale
        return UIGraphicsImageRenderer(size: image.size, format: format).image { context in
            image.draw(at: .zero)
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: image.size), blendMode: .sourceIn)
        }
    }

    static func thumbnail(_ data: Data) -> UIImage? {
        guard !data.isEmpty, data.count <= maximumBytes else { return nil }
        return ChatThumbnail.image(data, maxPixel: 128).map { UIImage(cgImage: $0) }
    }
}

enum ProjectArtworkError: Error { case invalidImage, unavailable, timedOut }
