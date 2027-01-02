import ImageIO
import RuimteIntelligentUI
import RuimtePulsar
import RuimteShared
import SwiftUI

/// The thread's own code view; the highlighter follows the text as it grows, so nothing jumps when the node closes.
/// With a file the header is its chip, which opens the file at `start` once the machine checked it, in place of the
/// language. `start` numbers the lines and `highlight` marks them.
struct UiCodeBlockView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let code = node.nodeText.replacingOccurrences(of: #"^\n|\n$"#, with: "", options: .regularExpression)
        let file = node.string("file").flatMap { $0.isEmpty ? nil : $0 }
        let language = node.string("language") ?? file.flatMap(Self.language(ofFile:)) ?? ""
        CodeMessage(
            text: code, language: node.complete ? language : "",
            header: file == nil ? nil : AnyView(UiLinkChip(node: node, context: context)), lines: Self.lines(node),
            framed: false
        )
        .uiFlush()
    }

    /// Nil for code that is one run of text: without a start and without a highlight.
    static func lines(_ node: UiNode) -> CodeLines? {
        let start = node.number("start").flatMap { Int(exactly: $0) }
        let marked = Set(
            (node.props["highlight"]?.arrayValue ?? []).compactMap { $0.numberValue.flatMap { Int(exactly: $0) } })
        return start == nil && marked.isEmpty ? nil : CodeLines(start: start, marked: marked)
    }

    /// What a file is written in, by its extension, for code that names its file and no language.
    static func language(ofFile path: String) -> String? {
        path.firstMatch(of: /\.([A-Za-z0-9]+)$/).map { $0.1.lowercased() }
    }
}

/// An attachment of the chat, read through the chat's resources and never through a path or an address the model
/// wrote. An image of the latest generation stays a quiet square until the daemon resolved it to an attachment.
struct UiImageView: View {
    let node: UiNode
    @Environment(\.chatContent) private var chat

    var body: some View {
        let caption = node.label
        let name = node.altLabel(fallback: String(localized: "Image"))
        VStack(alignment: .leading, spacing: 6) {
            if let attachment = node.string("attachment"), let chat {
                ChatInlineImage(resource: .chatAttachment(chatID: chat.chatID, id: attachment), name: name)
            } else {
                UiMissingImage()
            }
            if !caption.isEmpty {
                Text(caption).font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(name)
    }
}

/// The quiet square for an image whose bytes are not there, with the reason a tap away.
struct UiMissingImage: View {
    @State private var showing = false

    var body: some View {
        let reason = String(localized: "The image is not available")
        Button {
            showing = true
        } label: {
            Image(lucide: "image-off", size: 20).foregroundStyle(MobileStyle.faint)
                .frame(width: 120, height: 120)
                .background(UiTileStyle.tile, in: RoundedRectangle(cornerRadius: UiTileStyle.radius))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(reason)
        .popover(isPresented: $showing) {
            Text(reason).font(.footnote).padding(12).presentationCompactAdaptation(.popover)
        }
    }
}

/// A square on the ground of a surface for a picture that is loading (no text) or cannot be shown (what it was).
struct UiQuietSquare: View {
    let text: String?

    var body: some View {
        Color.clear.aspectRatio(1, contentMode: .fit)
            .overlay {
                VStack(spacing: 4) {
                    if text == nil {
                        Spinner(size: 14).foregroundStyle(MobileStyle.faint)
                    } else {
                        Image(lucide: "image-off", size: 20).foregroundStyle(MobileStyle.faint)
                    }
                    if let text {
                        Text(verbatim: text).font(.caption).foregroundStyle(MobileStyle.faint).lineLimit(3)
                            .multilineTextAlignment(.center).padding(.horizontal, 6)
                    }
                }
            }
            .background(UiTileStyle.tile, in: RoundedRectangle(cornerRadius: UiTileStyle.radius))
    }
}

/// Images of the chat in a grid of three columns, two in a narrow card or for two or four images.
struct UiGalleryView: View {
    let node: UiNode
    let context: UiRenderContext
    @Environment(\.chatContent) private var chat
    @State private var wide = false

    /// The pictures a swipe in the lightbox walks, in the order of the grid.
    private var images: [ChatLightboxImage] {
        guard let chat else { return [] }
        return node.children(of: "Image").compactMap { child in
            guard child.error == nil, let attachment = child.string("attachment") else { return nil }
            return ChatLightboxImage(
                resource: .chatAttachment(chatID: chat.chatID, id: attachment),
                name: child.altLabel(fallback: String(localized: "Image")))
        }
    }

    var body: some View {
        let paired = [2, 4].contains(node.children(of: "Image").count)
        let columns = Array(
            repeating: GridItem(.flexible(), spacing: 8, alignment: .top), count: wide && !paired ? 3 : 2)
        ChatImageGroupScope(images: images) {
            LazyVGrid(columns: columns, alignment: .leading, spacing: 8) {
                ForEach(node.children.filter { !$0.isText }) { child in
                    if child.type == "Image" && child.error == nil {
                        UiGalleryCell(node: child)
                    } else {
                        UiNodeView(node: child, parent: node.type, context: context)
                    }
                }
            }
        }
        .onGeometryChange(for: Bool.self, of: { $0.size.width >= UiBlockWidth.two }) { wide = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "\(node.children(of: "Image").count) images"))
    }
}

/// One image of a gallery. A cell that cannot show its picture says what it was, since the square alone tells nothing.
private struct UiGalleryCell: View {
    let node: UiNode
    @Environment(\.chatContent) private var chat

    var body: some View {
        let caption = node.label
        VStack(alignment: .leading, spacing: 4) {
            if let attachment = node.string("attachment"), let chat {
                ChatInlineImage(
                    resource: .chatAttachment(chatID: chat.chatID, id: attachment),
                    name: node.altLabel(fallback: String(localized: "Image")), square: true)
            } else {
                UiQuietSquare(text: node.string("alt") ?? String(localized: "The image is not available"))
            }
            if !caption.isEmpty {
                Text(caption).font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// Two attachments in one frame shaped like the first, with the second wiped in from the right of a handle. The
/// split is only this view's state. With one picture gone the other stands alone with the reason.
struct UiCompareView: View {
    let node: UiNode
    @Environment(\.chatContent) private var chat
    @State private var split = 0.5
    @State private var before: UiPicture = .loading
    @State private var after: UiPicture = .loading

    private static let tallest: CGFloat = 384
    private static let loadingShape: CGFloat = 4 / 3

    var body: some View {
        let beforeLabel = node.string("beforeLabel").flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Before")
        let afterLabel = node.string("afterLabel").flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "After")
        let caption = node.label
        VStack(alignment: .leading, spacing: 6) {
            switch (before, after) {
            case (.image(let first), .image(let second)):
                frame(first, second, beforeLabel: beforeLabel, afterLabel: afterLabel)
            case (.failed, .failed):
                UiMissingImage()
            case (.image(let shown), .failed), (.failed, .image(let shown)):
                Image(uiImage: shown).resizable().scaledToFit().frame(maxWidth: 320, maxHeight: 200)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                Text("One image missing").font(.caption).foregroundStyle(MobileStyle.faint)
            default:
                Color.clear.aspectRatio(Self.loadingShape, contentMode: .fit).frame(maxWidth: 320)
                    .overlay { Spinner(size: 14).foregroundStyle(MobileStyle.faint) }
                    .background(UiTileStyle.tile, in: RoundedRectangle(cornerRadius: UiTileStyle.radius))
                    .accessibilityLabel(String(localized: "Loading image"))
            }
            if !caption.isEmpty {
                Text(caption).font(.caption).foregroundStyle(MobileStyle.muted)
            }
        }
        .task(id: node.string("before")) {
            before = .loading
            let loaded = await load(node.string("before"))
            if !Task.isCancelled { before = loaded }
        }
        .task(id: node.string("after")) {
            after = .loading
            let loaded = await load(node.string("after"))
            if !Task.isCancelled { after = loaded }
        }
    }

    private func frame(_ first: UIImage, _ second: UIImage, beforeLabel: String, afterLabel: String) -> some View {
        let shape = first.size.height > 0 ? max(0.1, min(10, first.size.width / first.size.height)) : Self.loadingShape
        return Color.clear.aspectRatio(shape, contentMode: .fit).frame(maxWidth: Self.tallest * shape)
            .overlay {
                GeometryReader { geometry in
                    let edge = geometry.size.width * split
                    ZStack(alignment: .leading) {
                        // Both sides are cut, since a picture with transparency would show the other one through it.
                        Image(uiImage: second).resizable().scaledToFit().frame(
                            maxWidth: .infinity, maxHeight: .infinity
                        )
                        .mask(alignment: .trailing) { Rectangle().frame(width: max(0, geometry.size.width - edge)) }
                        Image(uiImage: first).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity)
                            .mask(alignment: .leading) { Rectangle().frame(width: edge) }
                        handle.frame(width: 44).offset(x: edge - 22)
                            .gesture(
                                DragGesture(minimumDistance: 0, coordinateSpace: .named(Self.space))
                                    .onChanged { value in
                                        guard geometry.size.width > 0 else { return }
                                        split = min(1, max(0, value.location.x / geometry.size.width))
                                    })
                    }
                    .coordinateSpace(name: Self.space)
                }
            }
            .overlay(alignment: .top) {
                HStack(alignment: .top) {
                    chip(beforeLabel)
                    Spacer(minLength: 8)
                    chip(afterLabel)
                }
                .padding(8).allowsHitTesting(false).accessibilityHidden(true)
            }
            .background(UiTileStyle.tile)
            .clipShape(RoundedRectangle(cornerRadius: UiTileStyle.radius))
            .accessibilityRepresentation {
                Slider(value: $split, in: 0...1, step: 0.05)
                    .accessibilityLabel(String(localized: "Compare \(beforeLabel) and \(afterLabel)"))
                    .accessibilityValue(Format.percent(split * 100))
            }
    }

    private static let space = "compare"

    private var handle: some View {
        ZStack {
            Rectangle().fill(MobileStyle.text).frame(width: 2).shadow(color: .black.opacity(0.35), radius: 1)
            Image(lucide: "chevrons-left-right", size: 14).foregroundStyle(MobileStyle.panel)
                .frame(width: 28, height: 28).background(MobileStyle.text, in: Circle())
                .shadow(color: .black.opacity(0.35), radius: 3)
        }
        .contentShape(Rectangle())
    }

    /// A chip on the picture gets a ground of its own, since a translucent one would vanish over the image.
    private func chip(_ text: String) -> some View {
        Text(text).font(.caption.weight(.medium)).foregroundStyle(MobileStyle.muted).lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(MobileStyle.panel, in: RoundedRectangle(cornerRadius: 6))
    }

    private func load(_ attachment: String?) async -> UiPicture {
        guard let chat, let attachment else { return .failed }
        return await UiPicture.load(attachment: attachment, chat: chat)
    }
}

enum UiPicture {
    case loading
    case image(UIImage)
    case failed

    @MainActor static func load(attachment: String, chat: ChatContentContext) async -> Self {
        guard let bytes = try? await chat.client.readResource(.chatAttachment(chatID: chat.chatID, id: attachment))
        else { return .failed }
        let thumbnail = await Task.detached(priority: .utility) {
            ChatThumbnail.image(bytes.data, maxPixel: 1600)
        }.value
        return thumbnail.map { .image(UIImage(cgImage: $0)) } ?? .failed
    }
}

/// A picture decoded at most `maxPixel` on its longest side, turned upright; a caller runs it off the main actor.
enum ChatThumbnail {
    static func image(_ data: Data, maxPixel: Int) -> CGImage? {
        CGImageSourceCreateWithData(data as CFData, nil).flatMap { image($0, maxPixel: maxPixel) }
    }

    static func image(at url: URL, maxPixel: Int) -> CGImage? {
        CGImageSourceCreateWithURL(url as CFURL, nil).flatMap { image($0, maxPixel: maxPixel) }
    }

    private static func image(_ source: CGImageSource, maxPixel: Int) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(
            source, 0,
            [
                kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: maxPixel,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true,
            ] as CFDictionary)
    }
}

/// Up to two sources under their heading; from three on each has a numbered line of its own.
struct UiSourcesView: View {
    let node: UiNode
    let context: UiRenderContext

    private static let linedFrom = 3

    var body: some View {
        let sources = node.children(of: "Source")
        let lined = sources.count >= Self.linedFrom
        VStack(alignment: .leading, spacing: 4) {
            Text("Sources").font(.caption).foregroundStyle(MobileStyle.muted).accessibilityAddTraits(.isHeader)
            ForEach(node.children.filter { !$0.isText }) { child in
                if child.type == "Source" && child.error == nil {
                    UiSourceView(
                        node: child, number: lined ? (sources.firstIndex { $0.id == child.id } ?? 0) + 1 : nil)
                } else {
                    UiNodeView(node: child, parent: node.type, context: context)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A source that opens only after a tap, in an in-app browser, and loads nothing before.
struct UiSourceView: View {
    let node: UiNode
    let number: Int?
    @State private var browsing: URL?

    var body: some View {
        let address = node.string("url") ?? ""
        let url = UiLinkDestination.externalURL(address)
        Button {
            browsing = url
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
                if let number {
                    Text(verbatim: "\(number)").foregroundStyle(MobileStyle.muted).monospacedDigit()
                        .frame(minWidth: 16, alignment: .trailing)
                }
                Text(node.string("title") ?? address).foregroundStyle(MobileStyle.text)
                    .underline(url != nil, color: MobileStyle.faint).multilineTextAlignment(.leading)
                Text(UiFormat.domain(address)).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(minHeight: 32).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(url == nil)
        .accessibilityLabel(node.string("title") ?? address)
        .accessibilityValue(UiFormat.domain(address))
        .accessibilityAddTraits(.isLink)
        .modifier(UiBrowserSheet(url: $browsing))
    }
}
