import Foundation
import RuimtePulsar

/*
 * The project document is merged and saved as JSON, so a kind or a key this app has no word for survives a save. These
 * are the views of it that the screens read: the generated types over the same JSON, never a copy that gets written
 * back.
 */

extension StoredView: Identifiable {
    public var id: String {
        switch self {
        case .canvas(let view): view.id
        case .chat(let view): view.id
        case .terminal(let view): view.id
        case .browser(let view): view.id
        case .device(let view): view.id
        case .drawing(let view): view.id
        case .diagram(let view): view.id
        case .file(let view): view.id
        case .database(let view): view.id
        case .separator(let view): view.id
        case .subheader(let view): view.id
        case .artifact(let view): view.id
        case .design(let view): view.id
        case .unknown(let view): view.id
        }
    }

    var name: String {
        switch self {
        case .canvas(let view): view.name
        case .chat(let view): view.name
        case .terminal(let view): view.name
        case .browser(let view): view.name
        case .device(let view): view.name
        case .drawing(let view): view.name
        case .diagram(let view): view.name
        case .file(let view): view.name
        case .database(let view): view.name
        case .separator(let view): view.name ?? ""
        case .subheader(let view): view.name
        case .artifact(let view): view.name
        case .design(let view): view.name
        case .unknown(let view): view.name
        }
    }

    var kind: String {
        switch self {
        case .canvas: "canvas"
        case .chat: "chat"
        case .terminal: "terminal"
        case .browser: "browser"
        case .device: "device"
        case .drawing: "drawing"
        case .diagram: "diagram"
        case .file: "file"
        case .database: "database"
        case .separator: "separator"
        case .subheader: "subheader"
        case .artifact: "artifact"
        case .design: "design"
        case .unknown: "unknown"
        }
    }

    /// The mark a person chose; a separator and a subheader have none.
    var icon: MachineIcon? {
        switch self {
        case .canvas(let view): view.icon
        case .chat(let view): view.icon
        case .terminal(let view): view.icon
        case .browser(let view): view.icon
        case .device(let view): view.icon
        case .drawing(let view): view.icon
        case .diagram(let view): view.icon
        case .file(let view): view.icon
        case .database(let view): view.icon
        case .artifact(let view): view.icon
        case .design(let view): view.icon
        case .separator, .subheader, .unknown: nil
        }
    }

    /// The image a person gave the view over its mark; a separator, a subheader and an unknown kind carry none.
    var iconImage: ViewImage? {
        switch self {
        case .canvas(let view): view.iconImage.map(ViewImage.init)
        case .chat(let view): view.iconImage.map(ViewImage.init)
        case .terminal(let view): view.iconImage.map(ViewImage.init)
        case .browser(let view): view.iconImage.map(ViewImage.init)
        case .device(let view): view.iconImage.map(ViewImage.init)
        case .drawing(let view): view.iconImage.map(ViewImage.init)
        case .diagram(let view): view.iconImage.map(ViewImage.init)
        case .file(let view): view.iconImage.map(ViewImage.init)
        case .database(let view): view.iconImage.map(ViewImage.init)
        case .artifact(let view): view.iconImage.map(ViewImage.init)
        case .design(let view): view.iconImage.map(ViewImage.init)
        case .separator, .subheader, .unknown: nil
        }
    }

    var canvas: StoredCanvasView? {
        if case .canvas(let view) = self { return view }
        return nil
    }

    var deviceReference: StoredDeviceViewDevice? {
        if case .device(let view) = self { return view.device }
        return nil
    }

    var nodes: [StoredNode] { canvas?.nodes ?? [] }
}

extension JSONValue {
    var storedView: StoredView? { try? decoded(as: StoredView.self) }
}

/// A view's image by content, as `iconImage` holds it: the digest names the bytes, so it is also their version.
struct ViewImage: Hashable, Sendable {
    struct Variant: Hashable, Sendable {
        let digest: String
        let ext: String
    }

    let light: Variant
    let dark: Variant?

    /// The variant a theme shows: the dark one where there is one, else the light one, as the machine serves it.
    func variant(dark wantsDark: Bool) -> (theme: String, variant: Variant) {
        if wantsDark, let dark { return ("dark", dark) }
        return ("light", light)
    }
}

extension ViewImage {
    /// Every kind of view has a generated type of its own for the same shape, so one initializer reads them all.
    init<Image: ViewImageWire>(_ wire: Image) {
        light = Variant(digest: wire.light.digest, ext: wire.light.ext)
        dark = wire.dark.map { Variant(digest: $0.digest, ext: $0.ext) }
    }
}

protocol ViewImageVariantWire {
    var digest: String { get }
    var ext: String { get }
}

protocol ViewImageWire {
    associatedtype Light: ViewImageVariantWire
    associatedtype Dark: ViewImageVariantWire
    var light: Light { get }
    var dark: Dark? { get }
}

extension ProjectSidebarViewImage: ViewImageWire {}
extension ProjectSidebarViewImageLight: ViewImageVariantWire {}
extension ProjectSidebarViewImageDark: ViewImageVariantWire {}
extension StoredCanvasViewIconImage: ViewImageWire {}
extension StoredCanvasViewIconImageLight: ViewImageVariantWire {}
extension StoredCanvasViewIconImageDark: ViewImageVariantWire {}
extension StoredChatViewIconImage: ViewImageWire {}
extension StoredChatViewIconImageLight: ViewImageVariantWire {}
extension StoredChatViewIconImageDark: ViewImageVariantWire {}
extension StoredTerminalViewIconImage: ViewImageWire {}
extension StoredTerminalViewIconImageLight: ViewImageVariantWire {}
extension StoredTerminalViewIconImageDark: ViewImageVariantWire {}
extension StoredBrowserViewIconImage: ViewImageWire {}
extension StoredBrowserViewIconImageLight: ViewImageVariantWire {}
extension StoredBrowserViewIconImageDark: ViewImageVariantWire {}
extension StoredDeviceViewIconImage: ViewImageWire {}
extension StoredDeviceViewIconImageLight: ViewImageVariantWire {}
extension StoredDeviceViewIconImageDark: ViewImageVariantWire {}
extension StoredDrawingViewIconImage: ViewImageWire {}
extension StoredDrawingViewIconImageLight: ViewImageVariantWire {}
extension StoredDrawingViewIconImageDark: ViewImageVariantWire {}
extension StoredDiagramViewIconImage: ViewImageWire {}
extension StoredDiagramViewIconImageLight: ViewImageVariantWire {}
extension StoredDiagramViewIconImageDark: ViewImageVariantWire {}
extension StoredFileViewIconImage: ViewImageWire {}
extension StoredFileViewIconImageLight: ViewImageVariantWire {}
extension StoredFileViewIconImageDark: ViewImageVariantWire {}
extension StoredDatabaseViewIconImage: ViewImageWire {}
extension StoredDatabaseViewIconImageLight: ViewImageVariantWire {}
extension StoredDatabaseViewIconImageDark: ViewImageVariantWire {}
extension StoredArtifactViewIconImage: ViewImageWire {}
extension StoredArtifactViewIconImageLight: ViewImageVariantWire {}
extension StoredArtifactViewIconImageDark: ViewImageVariantWire {}
extension StoredDesignViewIconImage: ViewImageWire {}
extension StoredDesignViewIconImageLight: ViewImageVariantWire {}
extension StoredDesignViewIconImageDark: ViewImageVariantWire {}

extension [JSONValue] {
    /// The views a screen reads; a view that does not read leaves the others in place.
    var storedViews: [StoredView] { compactMap(\.storedView) }
}

/// A view of a project, or a node on one of its canvases, as the lists and pages read it. Reading only: an edit goes
/// through the JSON document, so a kind or a key this app has no word for survives a save.
struct ProjectItem: Identifiable, Hashable {
    struct ArtifactReference: Hashable {
        let id: String
        let version: String?
    }

    let id: String
    let kind: String
    let isView: Bool
    let name: String
    let icon: String?
    /// The image the view wears over `icon`; a node carries none.
    private(set) var image: ViewImage?
    private(set) var provider: String?
    private(set) var url: String?
    private(set) var path: String?
    private(set) var body: String?
    /// The drawing or diagram a node stands for, when it is not the node itself.
    private(set) var viewId: String?
    private(set) var browserOwner: String?
    private(set) var artifact: ArtifactReference?
    private(set) var hidden = false
    private(set) var drawnBy: String?
    private(set) var empty = false
    private(set) var nodes: [ProjectItem] = []

    init(_ view: StoredView) {
        id = view.id
        kind = view.kind
        isView = true
        name = view.name
        icon = view.icon.flatMap { $0.kind == "lucide" ? $0.value : nil }
        image = view.iconImage
        nodes = view.nodes.map(ProjectItem.init)
        switch view {
        case .chat(let view):
            provider = view.node.provider
            artifact = view.node.artifact.map { ArtifactReference(id: $0.id, version: $0.version) }
            hidden = view.hidden == true
            drawnBy = view.drawnBy
            empty = view.empty == true
        case .terminal(let view):
            provider = view.node.provider
            artifact = view.node.artifact.map { ArtifactReference(id: $0.id, version: $0.version) }
        case .artifact(let view):
            provider = view.node.provider
            artifact = view.node.artifact.map { ArtifactReference(id: $0.id, version: $0.version) }
        case .design(let view):
            provider = view.node.provider
            artifact = view.node.artifact.map { ArtifactReference(id: $0.id, version: $0.version) }
            path = view.path
        case .browser(let view):
            url = view.url
            browserOwner = view.browserOwner
        case .file(let view):
            path = view.path
        case .canvas(let view):
            hidden = view.hidden == true
        default:
            break
        }
    }

    init(_ node: StoredNode) {
        id = node.id
        kind = node.kind.rawValue
        isView = false
        name = node.title
        icon = nil
        provider = node.provider
        url = node.url
        path = node.path
        body = node.body
        viewId = node.viewId
        browserOwner = node.browserOwner
        artifact = node.artifact.map { ArtifactReference(id: $0.id, version: $0.version) }
    }

    /// A view as the machine's sidebar lists it, which is all a page knows of it before the project opens.
    init(_ view: ProjectSidebarView) {
        id = view.id
        kind = view.kind.rawValue
        isView = true
        name = view.name
        icon = view.icon?.value
        image = view.image.map(ViewImage.init)
        provider = view.provider
        path = view.path
        nodes = view.nodes.map(ProjectItem.init)
    }

    init(_ node: ProjectSidebarNode) {
        id = node.id
        kind = node.kind.rawValue
        isView = false
        name = node.title
        icon = nil
        provider = node.provider
    }

    var isDivider: Bool { ProjectKinds.isDivider(kind) }

    var title: String { name.isEmpty ? ProjectKinds.label(kind) : name }

    /// The image this view wears, read from `place`; nil for a node, a kind this app cannot read and a view without one.
    func artwork(in place: ViewArtworkPlace?) -> ViewArtworkReference? {
        guard isView, kind != "unknown" else { return nil }
        return place?.reference(viewID: id, image: image)
    }
}

extension JSONValue {
    var projectItem: ProjectItem? { storedView.map(ProjectItem.init) }
}
