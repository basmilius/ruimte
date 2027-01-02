import RuimteShared
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct RichChatComposer: UIViewRepresentable {
    let text: String
    @Binding var selection: NSRange
    let mentions: [String]
    let skills: [String]
    var references: [ChatDraftReference] = []
    /// The questions the text answers, muted since a person did not write them here.
    var questions: [NSRange] = []
    @Binding var focused: Bool
    var placeholder = String(localized: "Message the agent…")
    var maximumHeight: CGFloat = 144
    var importItems: (([NSItemProvider]) -> Void)?
    var pasteLongText: ((String) -> Void)?
    var keys = ChatComposerKeys()
    /// What names the chips of the picked files, skills and references, and of the models and accounts.
    var chips = ChatComposerChips()
    /// The files the text names, each drawn on its one character.
    var pills: [ChatComposerPillLook] = []
    /// Takes a person's edit in place of `text`, with the span it replaced, and answers with the pills it leaves.
    let edited: (String, ChatTextEdit?) -> [ChatComposerPillLook]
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
        view.keys = keys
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
                context.coordinator.replaced = true
                view.revealCaretAfterLayout()
            }
            context.coordinator.looks = pills
            context.coordinator.decorate(view)
            let length = (view.text as NSString).length
            let location = min(selection.location, length)
            let desired = NSRange(location: location, length: min(selection.length, length - location))
            if view.selectedRange != desired { view.selectedRange = desired }
            context.coordinator.capitalize(view)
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
        /// Whether the text changed without a key, such as after a send, which the keyboard's shift does not follow.
        var replaced = false
        private var lastStyle: String?
        private var tokens: [ChatDraftToken] = []
        private var chipLooks: [ChatComposerChipLook] = []
        /// The selection before the one UIKit reports, which tells the way the caret went.
        private var lastSelection = NSRange(location: 0, length: 0)
        private var art = ComposerPillArt()

        init(_ parent: RichChatComposer) { self.parent = parent }

        func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
            guard !updating else {
                pendingEdit = nil
                return true
            }
            let whole = ComposerChipRanges.grown(range, in: textView.textStorage)
            guard whole == range else {
                replace(whole, with: text, in: textView)
                return false
            }
            if let kept = ChatDraftKeys.uncapitalized(in: textView.text, range: range, correction: text),
                Self.isOrdinary(kept, language: textView.textInputMode?.primaryLanguage)
            {
                let after = String(text.dropFirst(kept.count))
                if !after.isEmpty {
                    replace(NSRange(location: NSMaxRange(range), length: 0), with: after, in: textView)
                }
                return false
            }
            if text == "\n", textView.markedTextRange == nil, range == textView.selectedRange,
                !parent.questions.contains(where: { NSIntersectionRange($0, range).length > 0 }),
                let item = ChatDraftKeys.returned(
                    in: ChatDraftSyntax.hiding(parent.questions, in: textView.text), selection: range)
            {
                replace(item.range, with: item.text, in: textView)
                // The keyboard reads how the item starts only from a key of its own or a reload.
                textView.reloadInputViews()
                return false
            }
            pendingEdit = ChatTextEdit(range: range, length: (text as NSString).length)
            return true
        }

        /// Replaces a span other than the one UIKit is about to, still as one step to undo.
        func replace(_ range: NSRange, with text: String, in textView: UITextView) {
            guard let start = textView.position(from: textView.beginningOfDocument, offset: range.location),
                let end = textView.position(from: start, offset: range.length),
                let span = textView.textRange(from: start, to: end)
            else { return }
            pendingEdit = ChatTextEdit(range: range, length: (text as NSString).length)
            textView.replace(span, withText: text)
            if textView.text != known { textViewDidChange(textView) }
        }

        func textViewDidChange(_ textView: UITextView) {
            guard !updating, let view = textView as? ComposerTextView else { return }
            let edit = pendingEdit
            pendingEdit = nil
            known = view.text
            looks = parent.edited(view.text, edit)
            parent.selection = view.selectedRange
            if view.markedTextRange == nil { decorate(view) }
            view.revealCaretAfterLayout()
            view.invalidateIntrinsicContentSize()
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !updating else { return }
            if textView.markedTextRange == nil {
                let snapped = ComposerChipRanges.snapped(
                    textView.selectedRange, from: lastSelection, in: textView.textStorage)
                if snapped != textView.selectedRange {
                    updating = true
                    textView.selectedRange = snapped
                    updating = false
                }
                // UIKit takes the attributes of the character before the caret, which would draw what is typed next as
                // a part of the chip there.
                textView.typingAttributes = Self.typing(textView)
            }
            lastSelection = textView.selectedRange
            parent.selection = textView.selectedRange
            capitalize(textView)
        }

        /// Sets how the next word starts. The keyboard reads that anew only from a reload, which ends the word being
        /// typed, so it waits until the caret stands behind one.
        func capitalize(_ view: UITextView) {
            let source = view.textStorage.string as NSString
            let caret = view.selectedRange.location
            guard view.markedTextRange == nil, source.length <= ChatDraftStyle.limit, caret <= source.length,
                caret == 0 || replaced || !Self.isWord(source.character(at: caret - 1))
            else { return }
            let next = ChatDraftKeys.capitals(
                in: ChatDraftSyntax.hiding(parent.questions, in: source as String), at: caret)
            guard next != view.autocapitalizationType || replaced else { return }
            replaced = false
            view.autocapitalizationType = next
            if view.isFirstResponder { view.reloadInputViews() }
        }

        /// A name is misspelled without its capital, so its correction stands.
        private static func isOrdinary(_ word: String, language: String?) -> Bool {
            let known = UITextChecker.availableLanguages
            let code = (language ?? "").replacingOccurrences(of: "-", with: "_")
            guard let spoken = known.first(where: { $0 == code }) ?? known.first(where: { $0 == code.prefix(2) })
            else { return true }
            let whole = NSRange(location: 0, length: (word as NSString).length)
            return UITextChecker().rangeOfMisspelledWord(
                in: word, range: whole, startingAt: 0, wrap: false, language: spoken
            ).location == NSNotFound
        }

        private static func isWord(_ unit: unichar) -> Bool {
            UnicodeScalar(unit).map(CharacterSet.alphanumerics.contains) ?? true
        }

        private static func typing(_ view: UITextView) -> [NSAttributedString.Key: Any] {
            [
                .font: UIFont.preferredFont(forTextStyle: .body, compatibleWith: view.traitCollection),
                .foregroundColor: MobileStyle.textColor,
            ]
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
                "\(view.text ?? "")\u{0}\(parent.mentions)\(parent.skills)\(parent.references)\(parent.questions)\(font.pointSize)\(parent.colorScheme)\(pillSignature)"
            if signature != lastStyle { tokens = found(in: view.text) }
            let source = view.textStorage.string as NSString
            // A catalog or a project that loads later names a chip anew without a change to the text.
            let looks = tokens.map { parent.chips.look($0, spelled: source.substring(with: $0.range)) }
            guard signature != lastStyle || looks != chipLooks else { return }
            lastStyle = signature
            chipLooks = looks
            let selected = view.selectedRange
            let offset = view.contentOffset
            let attributes = ChatDraftStyle.attributed(view.text, font: font, questions: parent.questions)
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
            let whole = NSRange(location: 0, length: source.length)
            for question in parent.questions {
                view.textStorage.addAttribute(
                    .foregroundColor, value: MobileStyle.mutedColor, range: NSIntersectionRange(question, whole))
            }
            for (token, look) in zip(tokens, looks) {
                // Plain under the chip, so what the Markdown around it does never shows there.
                view.textStorage.setAttributes(
                    [
                        .font: font, .foregroundColor: MobileStyle.textColor,
                        ComposerChipRanges.key: ComposerChip(look, font: font, traits: view.traitCollection),
                    ], range: token.range)
            }
            for look in self.looks
            where look.location < source.length && source.character(at: look.location) == ChatAttachmentText.objectUnit
            {
                view.textStorage.addAttribute(
                    .attachment, value: art.attachment(for: look, font: font, traits: view.traitCollection),
                    range: NSRange(location: look.location, length: 1))
            }
            view.textStorage.endEditing()
            view.typingAttributes = Self.typing(view)
            view.selectedRange = selected
            view.setContentOffset(offset, animated: false)
            lastSelection = view.selectedRange
        }

        private func found(in text: String) -> [ChatDraftToken] {
            guard text.utf16.count <= ChatDraftStyle.limit else { return [] }
            let quotes = parent.questions.map { ChatQuote(from: $0.location, to: NSMaxRange($0)) }
            let picked = ChatDraftSyntax.tokens(
                in: text, mentions: parent.mentions, skills: parent.skills, references: parent.references,
                outside: quotes)
            return ChatDraftSyntax.allTokens(in: text, picked: picked, outside: quotes)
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

/// What the keys of a hardware keyboard do in the composer. Nil leaves a key to the text.
struct ChatComposerKeys {
    var acceptSuggestion: (() -> Void)?
    /// Goes to an earlier prompt (-1) or back (1).
    var stepPrompt: ((Int) -> Void)?
    var stash: (() -> Void)?
    var sendOtherWay: (() -> Void)?
    /// A text that was pasted into the field.
    var pasted: ((String) -> Void)?
}

final class ComposerTextView: UITextView {
    let placeholder = UILabel()
    var keys = ChatComposerKeys()
    var importItems: (([NSItemProvider]) -> Void)?
    var pasteLongText: ((String) -> Void)?
    private var revealsCaret = false
    private var laidOutSize = CGSize.zero

    // A text view only offers Paste for text it can insert itself, so an image on the pasteboard needs a yes here.
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), importItems != nil, UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override var keyCommands: [UIKeyCommand]? {
        var commands = super.keyCommands ?? []
        func add(_ input: String, _ flags: UIKeyModifierFlags = [], _ action: Selector, _ title: String? = nil) {
            let command = UIKeyCommand(input: input, modifierFlags: flags, action: action)
            command.wantsPriorityOverSystemBehavior = true
            if let title { command.discoverabilityTitle = title }
            commands.append(command)
        }
        guard markedTextRange == nil, isEditable else { return commands }
        if keys.stepPrompt != nil {
            add(UIKeyCommand.inputUpArrow, [], #selector(earlierPrompt))
            add(UIKeyCommand.inputDownArrow, [], #selector(laterPrompt))
        }
        if keys.acceptSuggestion != nil {
            add("\t", [], #selector(takeSuggestion))
        } else if ChatDraftKeys.isFence(at: selectedRange.location, in: text) {
            add("\t", [], #selector(indent))
            add("\t", .shift, #selector(outdent))
        }
        if keys.stash != nil {
            add("s", .command, #selector(stashPrompt), String(localized: "Stash prompt"))
        }
        if keys.sendOtherWay != nil { add("\r", [.command, .alternate], #selector(sendOtherWay)) }
        return commands
    }

    @objc private func earlierPrompt() { keys.stepPrompt?(-1) }
    @objc private func laterPrompt() { keys.stepPrompt?(1) }
    @objc private func takeSuggestion() { keys.acceptSuggestion?() }
    @objc private func stashPrompt() { keys.stash?() }
    @objc private func sendOtherWay() { keys.sendOtherWay?() }
    @objc private func indent() { tab(back: false) }
    @objc private func outdent() { tab(back: true) }

    private func tab(back: Bool) {
        guard let edit = ChatDraftKeys.tabbed(in: text, selection: selectedRange, back: back) else { return }
        (delegate as? RichChatComposer.Coordinator)?.replace(edit.range, with: edit.text, in: self)
    }

    override func paste(_ sender: Any?) {
        let providers = UIPasteboard.general.itemProviders
        if let importItems, providers.contains(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) })
        {
            importItems(providers)
        } else if let pasteLongText, let text = UIPasteboard.general.string,
            text.utf8.count >= MessageLimits.inlineTextBytes
        {
            pasteLongText(text)
        } else {
            let text = keys.pasted == nil ? nil : UIPasteboard.general.string
            super.paste(sender)
            if let text { keys.pasted?(text) }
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

    // A delete that reaches the field without asking its delegate asks it here, which takes a chip whole.
    override func deleteBackward() {
        let last = NSRange(location: selectedRange.location - 1, length: 1)
        if selectedRange.length == 0, markedTextRange == nil,
            ComposerChipRanges.chip(at: last.location, in: textStorage) != nil,
            delegate?.textView?(self, shouldChangeTextIn: last, replacementText: "") == false
        {
            return
        }
        super.deleteBackward()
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
                    look.image ? "image" : FileKinds.icon(name: look.upload.name), size: mark)?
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

/// Lays a chip out as one glyph as wide as the chip: its first character makes room and the rest take none, so the text
/// keeps the characters that are sent.
private final class ComposerLayoutManager: NSLayoutManager, NSLayoutManagerDelegate {
    override init() {
        super.init()
        delegate = self
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    func layoutManager(
        _ layoutManager: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
        properties: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes: UnsafePointer<Int>, font: UIFont,
        forGlyphRange glyphRange: NSRange
    ) -> Int {
        guard let storage = textStorage else { return 0 }
        var changed = Array(UnsafeBufferPointer(start: properties, count: glyphRange.length))
        var chips = false
        for offset in 0..<glyphRange.length {
            let character = characterIndexes[offset]
            guard let range = ComposerChipRanges.chip(at: character, in: storage)?.range else { continue }
            chips = true
            changed[offset] = character == range.location ? .controlCharacter : .null
        }
        guard chips else { return 0 }
        setGlyphs(
            glyphs, properties: changed, characterIndexes: characterIndexes, font: font, forGlyphRange: glyphRange)
        return glyphRange.length
    }

    func layoutManager(
        _ layoutManager: NSLayoutManager, shouldUse action: NSLayoutManager.ControlCharacterAction,
        forControlCharacterAt index: Int
    ) -> NSLayoutManager.ControlCharacterAction {
        guard let storage = textStorage, ComposerChipRanges.chip(at: index, in: storage) != nil else { return action }
        return .whitespace
    }

    func layoutManager(
        _ layoutManager: NSLayoutManager, boundingBoxForControlGlyphAt glyphIndex: Int,
        for textContainer: NSTextContainer, proposedLineFragment proposed: CGRect, glyphPosition: CGPoint,
        characterIndex: Int
    ) -> CGRect {
        guard let storage = textStorage, let chip = ComposerChipRanges.chip(at: characterIndex, in: storage)?.chip
        else { return .zero }
        return CGRect(
            x: glyphPosition.x, y: glyphPosition.y, width: Self.width(of: chip, in: textContainer),
            height: proposed.height)
    }

    /// A chip wider than the field is cut to it, and its label with it.
    private static func width(of chip: ComposerChip, in container: NSTextContainer) -> CGFloat {
        container.size.width > 0 ? min(chip.width, container.size.width) : chip.width
    }

    override func drawGlyphs(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
        super.drawGlyphs(forGlyphRange: glyphsToShow, at: origin)
        guard let storage = textStorage else { return }
        let characters = characterRange(forGlyphRange: glyphsToShow, actualGlyphRange: nil)
        storage.enumerateAttribute(ComposerChipRanges.key, in: characters) { value, range, _ in
            guard let chip = value as? ComposerChip else { return }
            let glyph = self.glyphIndexForCharacter(at: range.location)
            guard let container = self.textContainer(forGlyphAt: glyph, effectiveRange: nil) else { return }
            let line = self.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
            let place = self.location(forGlyphAt: glyph)
            chip.draw(
                at: origin.x + line.minX + place.x, baseline: origin.y + line.minY + place.y,
                width: Self.width(of: chip, in: container))
        }
    }
}

private enum ChatDraftStyle {
    /// Full-document matching competes with typing on pasted logs, so a longer text stays plain.
    static let limit = 32_000

    static func attributed(_ text: String, font: UIFont, questions: [NSRange]) -> NSAttributedString {
        let result = NSMutableAttributedString(
            string: text, attributes: [.font: font, .foregroundColor: MobileStyle.textColor])
        guard text.utf16.count <= limit else { return result }
        let whole = NSRange(location: 0, length: result.length)
        let code =
            ChatDraftSyntax.codeRanges(in: ChatDraftSyntax.hiding(questions, in: text))
            + questions.map { NSIntersectionRange($0, whole) }.flatMap { question in
                ChatDraftSyntax.codeRanges(in: (text as NSString).substring(with: question)).map {
                    NSRange(location: $0.location + question.location, length: $0.length)
                }
            }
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
        return result
    }
}
