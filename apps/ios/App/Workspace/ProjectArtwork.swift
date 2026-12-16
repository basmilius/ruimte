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

    var body: some View {
        MachineArtwork(
            session: session,
            request: ProjectArtworkRequest(
                machineID: session.machine.id, publicKey: session.machine.publicKey,
                project: project, dark: colorScheme == .dark),
            inset: inset
        ) {
            if case .lucide(let icon) = project.icon {
                LucideIcon(name: icon.value, size: (size * 0.55).rounded())
                    .foregroundStyle(MobileStyle.accent)
            } else {
                Text(String(project.name.prefix(1)).uppercased())
                    .font(.system(size: (size * 0.48).rounded(), weight: .semibold)).foregroundStyle(MobileStyle.accent)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The image a view wears, from the machine the view lives on, in the box of the mark it stands in for: the mark shows
/// while the bytes load and when they cannot be read, so a row never shifts.
struct ViewArtwork<Fallback: View>: View {
    let session: SharedMachineSession
    let projectID: String
    let viewID: String
    let image: ViewImage
    var size: CGFloat = 20
    @ViewBuilder let fallback: () -> Fallback
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        MachineArtwork(
            session: session,
            request: served
                ? ProjectArtworkRequest(
                    machineID: session.machine.id, publicKey: session.machine.publicKey, projectID: projectID,
                    viewID: viewID, image: image, dark: colorScheme == .dark) : nil,
            inset: 0, fallback: fallback
        )
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    /// A machine from before view images serves none, so a shared view that wears one there keeps its mark. Features
    /// are known only on a link, and a cached image may still show while there is none.
    private var served: Bool {
        !session.connected || session.rpc.answers(.projectSetViewImage)
    }
}

/// The machine and project a view's image is read from, for the rows of a project's list deep under it.
struct ViewArtworkSource {
    let session: SharedMachineSession
    let projectID: String

    var place: ViewArtworkPlace { ViewArtworkPlace(machineID: session.machine.id, projectID: projectID) }
}

/// The machine and project the views of a list live in, without a session, so a model of rows can name it.
struct ViewArtworkPlace: Hashable, Sendable {
    let machineID: String
    let projectID: String

    /// The image of one view here; nil for a view without one.
    func reference(viewID: String, image: ViewImage?) -> ViewArtworkReference? {
        image.map { ViewArtworkReference(machineID: machineID, projectID: projectID, viewID: viewID, image: $0) }
    }
}

/// Everything a row outside its project's own list needs to show a view's image: which machine, which project, which
/// view, and the bytes by digest.
struct ViewArtworkReference: Hashable, Sendable {
    let machineID: String
    let projectID: String
    let viewID: String
    let image: ViewImage
}

/// The session of a machine by its id, for rows that stand for views of every machine, such as the iPad's sidebar,
/// Now and search.
struct ViewArtworkSessions {
    let session: @MainActor (String) -> SharedMachineSession?

    init(session: @escaping @MainActor (String) -> SharedMachineSession?) {
        self.session = session
    }

    init(runtime: AppRuntime) {
        session = { [weak runtime] machineID in runtime?.session(machineID: machineID) }
    }
}

extension EnvironmentValues {
    @Entry var viewArtworkSource: ViewArtworkSource?
    @Entry var viewArtworkSessions: ViewArtworkSessions?
}

/// A view's image wherever a row of it stands, with the row's own mark as what shows while it loads and when it cannot:
/// without a session for its machine, without an image, or when the bytes do not read.
struct ViewMark<Fallback: View>: View {
    let artwork: ViewArtworkReference?
    var size: CGFloat = 20
    @ViewBuilder let fallback: () -> Fallback
    @Environment(\.viewArtworkSource) private var source
    @Environment(\.viewArtworkSessions) private var sessions

    var body: some View {
        if let artwork, let session = session(for: artwork) {
            ViewArtwork(
                session: session, projectID: artwork.projectID, viewID: artwork.viewID, image: artwork.image,
                size: size, fallback: fallback)
        } else {
            fallback()
        }
    }

    private func session(for artwork: ViewArtworkReference) -> SharedMachineSession? {
        if let source, source.session.machine.id == artwork.machineID { return source.session }
        return sessions?.session(artwork.machineID)
    }
}

/// An image a machine serves, loaded through the bounded loader, with what stands there until it is in.
private struct MachineArtwork<Fallback: View>: View {
    let session: SharedMachineSession
    let request: ProjectArtworkRequest?
    let inset: CGFloat
    @ViewBuilder let fallback: () -> Fallback
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).renderingMode(.original).resizable().scaledToFit().padding(inset)
            } else {
                fallback()
            }
        }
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

/// One image a machine serves for a project or for one of its views. Everything that tells one apart from another is
/// in the key: the machine and its key, the project, the view, the version and the theme, since a black logo turns
/// white in the dark.
struct ProjectArtworkRequest: Hashable {
    let machineID: String
    let publicKey: String
    let projectID: String
    /// The view whose image this is; nil for the project's own.
    let viewID: String?
    let version: String
    let dark: Bool
    /// The theme the machine is asked for. A view without a dark variant is asked for its light one, which the dark
    /// treatment then reads.
    let theme: String

    init?(machineID: String, publicKey: String, project: ProjectSummary, dark: Bool) {
        guard case .image(let icon) = project.icon, !icon.version.isEmpty, !project.projectId.isEmpty else {
            return nil
        }
        self.machineID = machineID
        self.publicKey = publicKey
        self.projectID = project.projectId
        self.viewID = nil
        self.version = icon.version
        self.dark = dark
        self.theme = dark ? "dark" : "light"
    }

    init?(machineID: String, publicKey: String, projectID: String, viewID: String, image: ViewImage, dark: Bool) {
        let shown = image.variant(dark: dark)
        guard !projectID.isEmpty, !viewID.isEmpty, !shown.variant.digest.isEmpty else { return nil }
        self.machineID = machineID
        self.publicKey = publicKey
        self.projectID = projectID
        self.viewID = viewID
        self.version = shown.variant.digest
        self.dark = dark
        self.theme = shown.theme
    }

    /// Whether a black SVG turns white: in the dark, unless a view names a dark variant of its own, which is meant for
    /// it as it is.
    var whitensBlack: Bool { dark && (viewID == nil || theme == "light") }

    var resource: JSONValue {
        guard let viewID else {
            return .object([
                "kind": .string("projectIcon"), "projectId": .string(projectID), "theme": .string(theme),
            ])
        }
        // The digest goes along, so the machine never answers with bytes the document no longer names.
        return .object([
            "kind": .string("viewIcon"), "projectId": .string(projectID), "viewId": .string(viewID),
            "theme": .string(theme), "version": .string(version),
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
                return request.whitensBlack && Self.isBlack(image) ? Self.white(image) : image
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
