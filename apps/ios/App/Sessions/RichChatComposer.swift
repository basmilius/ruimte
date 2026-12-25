import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RichChatComposer: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let mentions: [String]
    let skills: [String]
    var references: [ChatDraftReference] = []
    @Binding var focused: Bool
    var placeholder = String(localized: "Message the agent…")
    var maximumHeight: CGFloat = 144
    var importItems: (([NSItemProvider]) -> Void)?
    var pasteLongText: ((String) -> Void)?
    /// The files the text names, each drawn on its one character.
    var pills: [ChatComposerPillLook] = []
    /// Takes a person's edit in place of `text`, with the span it replaced, and answers with the pills it leaves.
    var edited: ((String, ChatTextEdit?) -> [ChatComposerPillLook])?
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.colorScheme) private var colorScheme

    func makeUIView(context: Context) -> ComposerTextView {
        let storage = NSTextStorage()
        let layout = ComposerLayoutManager()
        let container = NSTextContainer(size: .zero)
        container.widthTracksTextView = true
        storage.addLayoutManager(layout)
        layout.addTextContainer(container)
        let view = ComposerTextView(frame: .zero, textContainer: container)
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.adjustsFontForContentSizeCategory = true
        view.keyboardDismissMode = .interactive
        view.inputAccessoryView = ComposerKeyboardEdge()
        view.alwaysBounceVertical = false
        view.contentInsetAdjustmentBehavior = .never
        view.delegate = context.coordinator
        view.accessibilityLabel = String(localized: "Message the agent")
        view.accessibilityIdentifier = "chat.composer"
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }

    func updateUIView(_ view: ComposerTextView, context: Context) {
        context.coordinator.parent = self
        view.importItems = importItems
        view.pasteLongText = pasteLongText
        if view.placeholder.text != placeholder { view.placeholder.text = placeholder }
        context.coordinator.updating = true
        defer { context.coordinator.updating = false }
        if view.isEditable != isEnabled { view.isEditable = isEnabled }
        view.tintColor = .label
        // A text that changed outside the field ends the word being composed: the next key reports the whole field, and
        // would put what it still shows over a message that was sent, came back or got a file.
        if text != context.coordinator.known && view.markedTextRange != nil { view.unmarkText() }
        context.coordinator.known = text
        // Replacing marked text interrupts composition for Chinese, Japanese and dictation.
        if view.markedTextRange == nil {
            if view.text != text {
                if let range = view.textRange(from: view.beginningOfDocument, to: view.endOfDocument) {
                    view.replace(range, withText: text)
                }
                context.coordinator.pendingEdit = nil
                view.revealCaretAfterLayout()
            }
            context.coordinator.looks = pills
            context.coordinator.decorate(view)
            let length = (view.text as NSString).length
            let location = min(selection.location, length)
            let desired = NSRange(location: location, length: min(selection.length, length - location))
            if view.selectedRange != desired { view.selectedRange = desired }
        }
        if focused && isEnabled && !view.isFirstResponder {
            view.becomeFirstResponder()
        } else if !focused && view.isFirstResponder {
            view.resignFirstResponder()
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: ComposerTextView, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: uiView.traitCollection)
        let measured = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let height = ceil(min(max(measured, font.lineHeight), max(font.lineHeight, maximumHeight)))
        return CGSize(width: width, height: height)
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: RichChatComposer
        var updating = false
        var looks: [ChatComposerPillLook] = []
        /// The text the field and the draft last agreed on.
        var known = ""
        /// The span UIKit is about to replace, which tells two touching pills apart where comparing texts cannot.
        var pendingEdit: ChatTextEdit?
        private var lastStyle: String?
        private var art = ComposerPillArt()

        init(_ parent: RichChatComposer) { self.parent = parent }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            pendingEdit = updating ? nil : ChatTextEdit(range: range, length: (text as NSString).length)
            return true
        }

        func textViewDidChange(_ textView: UITextView) {
            guard !updating, let view = textView as? ComposerTextView else { return }
            let edit = pendingEdit
            pendingEdit = nil
            known = view.text
            if let edited = parent.edited {
                looks = edited(view.text, edit)
            } else {
                parent.text = view.text
            }
            parent.selection = view.selectedRange
            if view.markedTextRange == nil { decorate(view) }
            view.revealCaretAfterLayout()
            view.invalidateIntrinsicContentSize()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !updating else { return }
            parent.selection = textView.selectedRange
        }

        func textViewDidBeginEditing(_ textView: UITextView) {
            if !updating { parent.focused = true }
        }

        func textViewDidEndEditing(_ textView: UITextView) {
            if !updating { parent.focused = false }
        }

        func decorate(_ view: ComposerTextView) {
            let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: view.traitCollection)
            view.placeholder.font = font
            view.placeholder.isHidden = !view.text.isEmpty
            let pillSignature = looks.map { "\($0.location):\($0.upload.id):\($0.n):\($0.named)" }
            let signature =
                "\(view.text ?? "")\u{0}\(parent.mentions)\(parent.skills)\(parent.references)\(font.pointSize)\(parent.colorScheme)\(pillSignature)"
            guard signature != lastStyle else { return }
            lastStyle = signature
            let selected = view.selectedRange
            let offset = view.contentOffset
            let attributes = ChatDraftStyle.attributed(
                view.text, font: font, mentions: parent.mentions, skills: parent.skills,
                references: parent.references)
            let wasUpdating = updating
            updating = true
            defer { updating = wasUpdating }
            // Attribute-only edits retain UIKit's text undo, selection and raw wire representation.
            view.textStorage.beginEditing()
            view.textStorage.setAttributes(
                [.font: font, .foregroundColor: MobileStyle.textColor],
                range: NSRange(location: 0, length: view.textStorage.length))
            attributes.enumerateAttributes(in: NSRange(location: 0, length: attributes.length)) { values, range, _ in
                view.textStorage.addAttributes(values, range: range)
            }
            let source = view.textStorage.string as NSString
            for look in looks
            where look.location < source.length && source.character(at: look.location) == ChatAttachmentText.objectUnit
            {
                view.textStorage.addAttribute(
                    .attachment, value: art.attachment(for: look, font: font, traits: view.traitCollection),
                    range: NSRange(location: look.location, length: 1))
            }
            view.textStorage.endEditing()
            view.typingAttributes = [.font: font, .foregroundColor: MobileStyle.textColor]
            view.selectedRange = selected
            view.setContentOffset(offset, animated: false)
        }
    }
}

/// The composer's input accessory view, without a height: the keyboard carries it on its top edge, also while a
/// finger drags the keyboard away. A chat's keyboard layout guide can stay at the bottom under a keyboard, so the
/// timeline reads a dragged keyboard's place here.
final class ComposerKeyboardEdge: UIView {
    /// The one the keyboard carries, which is that of the composer being typed in.
    private(set) static weak var onKeyboard: ComposerKeyboardEdge?

    init() {
        super.init(frame: .zero)
        autoresizingMask = .flexibleWidth
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil {
            Self.onKeyboard = self
        } else if Self.onKeyboard === self {
            Self.onKeyboard = nil
        }
    }
}

final class ComposerTextView: UITextView {
    let placeholder = UILabel()
    var importItems: (([NSItemProvider]) -> Void)?
    var pasteLongText: ((String) -> Void)?
    private var revealsCaret = false
    private var laidOutSize = CGSize.zero

    // A text view only offers Paste for text it can insert itself, so an image on the pasteboard needs a yes here.
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), importItems != nil, UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        let providers = UIPasteboard.general.itemProviders
        if let importItems, providers.contains(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) })
        {
            importItems(providers)
        } else if let pasteLongText, let text = UIPasteboard.general.string,
            text.utf8.count >= ChatDraftLimits.pasteBytes
        {
            pasteLongText(text)
        } else {
            super.paste(sender)
        }
    }

    // A pill copies as the label it is sent with, as on the desktop, never as the picture drawn for it.
    override func copy(_ sender: Any?) {
        guard let labeled = labeledSelection() else { return super.copy(sender) }
        UIPasteboard.general.string = labeled
    }

    override func cut(_ sender: Any?) {
        guard let labeled = labeledSelection() else { return super.cut(sender) }
        UIPasteboard.general.string = labeled
        deleteBackward()
    }

    private func labeledSelection() -> String? {
        let range = selectedRange
        guard range.length > 0 else { return nil }
        let source = textStorage.string as NSString
        var labeled = ""
        var pills = false
        textStorage.enumerateAttribute(.attachment, in: range) { value, span, _ in
            if let pill = value as? ComposerPillAttachment {
                pills = true
                labeled += String(repeating: pill.token, count: span.length)
            } else {
                labeled += source.substring(with: span)
            }
        }
        return pills ? labeled : nil
    }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        placeholder.textColor = .placeholderText
        placeholder.isUserInteractionEnabled = false
        placeholder.isAccessibilityElement = false
        addSubview(placeholder)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layoutSubviews() {
        super.layoutSubviews()
        placeholder.frame = CGRect(x: 0, y: 0, width: bounds.width, height: placeholder.font.lineHeight)
        if bounds.size != laidOutSize {
            laidOutSize = bounds.size
            revealsCaret = true
        }
        if revealsCaret {
            revealsCaret = false
            revealCaret()
        }
    }

    func revealCaretAfterLayout() {
        revealsCaret = true
        setNeedsLayout()
    }

    // Without an animation: UIKit animates its own scroll to the caret, and the next key typed cuts that short.
    private func revealCaret() {
        guard isFirstResponder, let caret = selectedTextRange.map({ caretRect(for: $0.end) }), !caret.isNull,
            !caret.isInfinite
        else { return }
        let bottom = max(0, contentSize.height - bounds.height)
        let offset = min(max(contentOffset.y, caret.maxY - bounds.height), max(0, caret.minY), bottom)
        if abs(offset - contentOffset.y) > 0.5 { setContentOffset(CGPoint(x: 0, y: offset), animated: false) }
    }
}

final class ComposerPillAttachment: NSTextAttachment {
    var token = ""
}

/// Draws the pill of a file the field names, in the look of a pill in a sent message: the thumbnail of a picture or
/// the mark of the file's type, then "Image 1" or "File 2". One in code, a quote or a link is its label as text.
@MainActor struct ComposerPillArt {
    private var attachments: [String: ComposerPillAttachment] = [:]
    private var thumbnails: [UUID: UIImage] = [:]
    /// The thumbnail sits as far from the pill's left edge as from its top and bottom.
    private let inset: CGFloat = 2

    mutating func attachment(for look: ChatComposerPillLook, font: UIFont, traits: UITraitCollection)
        -> ComposerPillAttachment
    {
        let key =
            "\(look.upload.id)|\(look.n)|\(look.named)|\(font.pointSize)|\(traits.userInterfaceStyle.rawValue)|\(traits.displayScale)"
        if let cached = attachments[key] { return cached }
        let color = MobileStyle.textColor.resolvedColor(with: traits)
        let format = UIGraphicsImageRendererFormat(for: traits)
        let height = ceil(font.lineHeight)
        let image: UIImage
        if look.named {
            let chip = UIFont.systemFont(
                ofSize: UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).pointSize, weight: .medium
            )
            let word = NSAttributedString(string: look.word, attributes: [.font: chip, .foregroundColor: color])
            let side = height - inset * 2
            let thumbnail = look.image ? thumbnail(look.upload, side: side * traits.displayScale) : nil
            let mark: CGFloat = 12
            let lead = thumbnail == nil ? 6 + mark + 4 : inset + side + 4
            let size = CGSize(width: ceil(lead + word.size().width + 7), height: height)
            let icon =
                thumbnail == nil
                ? UIImage.lucide(
                    look.image ? "image" : FileKinds.icon(name: look.upload.name, kind: "file"), size: mark)?
                    .withTintColor(color, renderingMode: .alwaysOriginal) : nil
            image = UIGraphicsImageRenderer(size: size, format: format).image { context in
                let shape = UIBezierPath(
                    roundedRect: CGRect(origin: .zero, size: size).insetBy(dx: 0.5, dy: 0.5), cornerRadius: 6)
                color.withAlphaComponent(0.12).setFill()
                shape.fill()
                color.withAlphaComponent(0.25).setStroke()
                shape.lineWidth = 1
                shape.stroke()
                if let thumbnail {
                    let frame = CGRect(x: inset, y: inset, width: side, height: side)
                    let scale = max(side / thumbnail.size.width, side / thumbnail.size.height)
                    let drawn = CGSize(width: thumbnail.size.width * scale, height: thumbnail.size.height * scale)
                    context.cgContext.saveGState()
                    UIBezierPath(roundedRect: frame, cornerRadius: 4).addClip()
                    thumbnail.draw(
                        in: CGRect(
                            x: frame.midX - drawn.width / 2, y: frame.midY - drawn.height / 2, width: drawn.width,
                            height: drawn.height))
                    context.cgContext.restoreGState()
                } else {
                    icon?.draw(in: CGRect(x: 6, y: (height - mark) / 2, width: mark, height: mark))
                }
                word.draw(at: CGPoint(x: lead, y: (height - word.size().height) / 2))
            }
        } else {
            let label = NSAttributedString(string: look.token, attributes: [.font: font, .foregroundColor: color])
            let size = CGSize(width: ceil(label.size().width), height: height)
            image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                label.draw(at: CGPoint(x: 0, y: (height - label.size().height) / 2))
            }
        }
        let spoken = look.named ? look.word + ", " + look.upload.name : look.token
        image.accessibilityLabel = spoken
        let attachment = ComposerPillAttachment()
        attachment.image = image
        attachment.bounds = CGRect(x: 0, y: font.descender, width: image.size.width, height: image.size.height)
        attachment.token = look.token
        attachment.accessibilityLabel = spoken
        attachments[key] = attachment
        return attachment
    }

    private mutating func thumbnail(_ upload: ChatUpload, side: CGFloat) -> UIImage? {
        if let cached = thumbnails[upload.id] { return cached }
        guard let image = ChatThumbnail.image(at: upload.url, maxPixel: Int(side * 2)) else { return nil }
        let thumbnail = UIImage(cgImage: image)
        thumbnails[upload.id] = thumbnail
        return thumbnail
    }
}

private final class ComposerLayoutManager: NSLayoutManager {
    override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
        super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
        guard let storage = textStorage else { return }
        let characters = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        storage.enumerateAttribute(ChatDraftStyle.badge, in: characters) { value, range, _ in
            guard let color = value as? UIColor else { return }
            let glyphs = self.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            self.enumerateLineFragments(forGlyphRange: glyphs) { _, _, container, line, _ in
                let intersection = NSIntersectionRange(glyphs, line)
                var bounds = self.boundingRect(forGlyphRange: intersection, in: container)
                bounds = bounds.offsetBy(dx: origin.x, dy: origin.y).insetBy(dx: 0, dy: -1)
                color.setFill()
                let path = UIBezierPath(roundedRect: bounds, cornerRadius: 5)
                path.fill()
                if let border = storage.attribute(ChatDraftStyle.badgeBorder, at: range.location, effectiveRange: nil)
                    as? UIColor
                {
                    border.setStroke()
                    let edge = UIBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 4.5)
                    edge.lineWidth = 1
                    edge.stroke()
                }
            }
        }
        // Over the sigil, which the attributes leave transparent, as the thread draws the mark of a skill in its place.
        storage.enumerateAttribute(ChatDraftStyle.ruimteMark, in: characters) { value, range, _ in
            guard let side = value as? CGFloat, let mark = UIImage(named: "RuimteMark") else { return }
            let glyphs = self.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
            guard let container = self.textContainer(forGlyphAt: glyphs.location, effectiveRange: nil) else { return }
            let sigil = self.boundingRect(forGlyphRange: glyphs, in: container).offsetBy(dx: origin.x, dy: origin.y)
            let frame = CGRect(x: sigil.minX + 2, y: sigil.midY - side / 2, width: side, height: side)
            mark.withTintColor(MobileStyle.textColor, renderingMode: .alwaysOriginal).draw(in: frame)
        }
    }
}

private enum ChatDraftStyle {
    static let badge = NSAttributedString.Key("RuimteComposerBadge")
    static let badgeBorder = NSAttributedString.Key("RuimteComposerBadgeBorder")
    /// The side of Ruimte's mark drawn over the sigil of a skill Ruimte ships.
    static let ruimteMark = NSAttributedString.Key("RuimteComposerMark")

    static func attributed(
        _ text: String, font: UIFont, mentions: [String], skills: [String], references: [ChatDraftReference]
    ) -> NSAttributedString {
        let result = NSMutableAttributedString(
            string: text, attributes: [.font: font, .foregroundColor: MobileStyle.textColor])
        // Full-document Markdown matching competes with typing on pasted logs; keep those in plain text.
        guard text.utf16.count <= 32_000 else { return result }
        let code = ChatDraftSyntax.codeRanges(in: text)
        func apply(_ pattern: String, _ values: [NSAttributedString.Key: Any]) {
            for match in ChatDraftSyntax.matches(pattern, in: text)
            where !code.contains(where: { NSIntersectionRange($0, match.range).length > 0 }) {
                result.addAttributes(values, range: match.range)
            }
        }
        func weight(_ traits: UIFontDescriptor.SymbolicTraits) -> UIFont {
            UIFont(
                descriptor: font.fontDescriptor.withSymbolicTraits(traits) ?? font.fontDescriptor, size: font.pointSize)
        }
        apply(#"(?m)^#{1,6} .+$"#, [.font: weight(.traitBold)])
        apply(#"\*\*[^*\n]+\*\*|__[^_\n]+__"#, [.font: weight(.traitBold)])
        apply(#"(?<!\*)\*[^*\n]+\*(?!\*)|(?<![\w_])_[^_\n]+_(?![\w_])"#, [.font: weight(.traitItalic)])
        apply(#"~~[^~\n]+~~"#, [.strikethroughStyle: NSUnderlineStyle.single.rawValue])
        apply(#"\[[^\]\n]+\]\([^\s)]+\)"#, [.underlineStyle: NSUnderlineStyle.single.rawValue])
        apply(#"(?m)^\s*(?:>\s|[-+*]\s|\d+\.\s)"#, [.foregroundColor: MobileStyle.mutedColor])
        apply(#"(?m)^#{1,6}(?= )|\*\*|__|~~|(?<!\*)\*(?!\*)"#, [.foregroundColor: MobileStyle.mutedColor])
        for range in code {
            result.addAttributes(
                [
                    .font: UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: .regular),
                    .backgroundColor: UIColor.secondarySystemFill,
                ], range: range)
        }
        let picked = ChatDraftSyntax.tokens(in: text, mentions: mentions, skills: skills, references: references)
        for token in ChatDraftSyntax.allTokens(in: text, picked: picked) {
            if token.kind == "#" {
                // Neutral, so a reference never reads as a file or a skill.
                result.addAttributes(
                    [
                        .font: weight(.traitBold), badge: MobileStyle.textColor.withAlphaComponent(0.08),
                        badgeBorder: MobileStyle.textColor.withAlphaComponent(0.16),
                    ], range: token.range)
            } else {
                result.addAttributes(
                    [.font: weight(.traitBold), badge: UIColor.tertiarySystemFill], range: token.range)
                if token.kind == "$", RuimteSkillNames.title(of: token.value) != nil {
                    // The text keeps its `$`, which is what a person deletes and copies; the mark only covers it.
                    let side = round(font.pointSize * 0.8)
                    let sigil = ("$" as NSString).size(withAttributes: [.font: weight(.traitBold)]).width
                    result.addAttributes(
                        [.foregroundColor: UIColor.clear, ruimteMark: side, .kern: max(0, side + 4 - sigil)],
                        range: NSRange(location: token.range.location, length: 1))
                }
            }
        }
        return result
    }
}
