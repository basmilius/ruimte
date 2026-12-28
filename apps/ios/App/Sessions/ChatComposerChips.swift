import RuimtePulsar
import SwiftUI
import UIKit

/// How a picked file, skill, reference, model or account reads in the composer, in place of the characters it covers.
struct ChatComposerChipLook: Equatable {
    enum Mark: Equatable {
        case lucide(String)
        case provider(String)
        case ruimte
    }

    enum Tone: Equatable {
        case file
        case skill
        /// A reference, a model or an account, so none of them reads as a file or a skill.
        case neutral
    }

    let mark: Mark?
    let label: String
    var tone = Tone.neutral
    /// What stands muted in front of the label: the account of a model, or where a reference stands.
    var lead = ""
    /// The color of the mark where it is not the label's.
    var markColor: Color?
}

/// What the composer knows to name its chips by, as the shared composer's `namedChipLookup` does for the desktop.
struct ChatComposerChips {
    var providers: [ProviderInfo] = []
    var accounts: ProviderAccountList?
    var referables: [ChatReferable] = []
    /// The chat's own CLI and account: a model of that CLI starts under this account.
    var provider = ""
    var account = ""

    func look(_ token: ChatDraftToken, spelled: String) -> ChatComposerChipLook {
        switch token.kind {
        case "#":
            guard let item = referables.first(where: { $0.id == token.value }) else {
                return ChatComposerChipLook(mark: nil, label: spelled)
            }
            return ChatComposerChipLook(
                mark: .lucide(item.mark), label: String(spelled.dropFirst()),
                lead: item.trail.map { "\($0.name) › " }.joined())
        case "$":
            let title = RuimteSkillNames.title(of: token.value)
            return ChatComposerChipLook(
                mark: title == nil ? .lucide("zap") : .ruimte, label: title ?? token.value, tone: .skill)
        case "model", "account":
            return named(token)
        default:
            return ChatComposerChipLook(
                mark: .lucide(FileKinds.icon(name: token.value, directory: token.value.hasSuffix("/"))),
                label: token.value, tone: .file)
        }
    }

    private func named(_ token: ChatDraftToken) -> ChatComposerChipLook {
        let parts = token.value.split(separator: "/", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { return ChatComposerChipLook(mark: nil, label: token.value) }
        let head = parts[0].split(separator: ":", maxSplits: 1).map(String.init)
        let cli = head[0]
        let id = parts[1]
        if token.kind == "account" {
            return ChatComposerChipLook(
                mark: .provider(cli), label: accountName(id, of: cli), markColor: color(of: cli, account: id))
        }
        let account = head.count > 1 ? head[1] : nil
        let model = providers.first { $0.kind == cli }?.models.first { $0.slug == id }
        return ChatComposerChipLook(
            mark: .provider(cli), label: model?.name ?? id,
            lead: account.map { accountName($0, of: cli) + " / " } ?? "",
            markColor: color(of: cli, account: account ?? (cli == provider ? self.account : nil)))
    }

    private func accountName(_ id: String, of cli: String) -> String {
        let entry = accounts?.accounts(of: cli).first { $0.id == id }
        return entry?.name(provider: providers.first { $0.kind == cli }?.name ?? cli) ?? id
    }

    private func color(of cli: String, account: String?) -> Color {
        let entries = accounts?.accounts(of: cli) ?? []
        let entry = account.map { id in entries.first { $0.id == id } } ?? entries.first(where: \.enabled)
        return ProviderMark.tint(provider: cli, accountColor: entry?.color)
    }
}

/// Draws a chip over the characters it stands for, at the height and in the shape of an attached file's pill.
final class ComposerChip: NSObject {
    private static let markSide: CGFloat = 12
    private static let leading: CGFloat = 6
    private static let gap: CGFloat = 4
    private static let trailing: CGFloat = 7

    let width: CGFloat
    private let height: CGFloat
    private let descender: CGFloat
    private let label: NSAttributedString
    private let labelX: CGFloat
    private let mark: UIImage?
    private let fill: UIColor
    private let stroke: UIColor

    @MainActor init(_ look: ChatComposerChipLook, font: UIFont, traits: UITraitCollection) {
        let tint =
            switch look.tone {
            case .file: MobileStyle.accentColor
            case .skill: UIColor(MobileStyle.skill)
            case .neutral: MobileStyle.textColor
            }
        fill = tint.withAlphaComponent(look.tone == .neutral ? 0.08 : 0.12)
        stroke = tint.withAlphaComponent(look.tone == .neutral ? 0.16 : 0.25)
        height = ceil(font.lineHeight)
        descender = font.descender

        let size = UIFont.preferredFont(forTextStyle: .footnote, compatibleWith: traits).pointSize
        let line = NSMutableParagraphStyle()
        line.lineBreakMode = .byTruncatingMiddle
        let base: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: size, weight: .medium), .paragraphStyle: line,
        ]
        let words = NSMutableAttributedString(
            string: look.lead, attributes: base.merging([.foregroundColor: MobileStyle.mutedColor]) { $1 })
        words.append(NSAttributedString(string: look.label, attributes: base.merging([.foregroundColor: tint]) { $1 }))
        label = words

        let source: UIImage? =
            switch look.mark {
            case .lucide(let name): UIImage.lucide(name, size: Self.markSide)
            case .provider(let kind):
                ProviderMark.assets[kind].flatMap { UIImage(named: $0) } ?? UIImage.lucide("bot", size: Self.markSide)
            case .ruimte: UIImage(named: "RuimteMark")
            case nil: nil
            }
        mark = source?.withTintColor(look.markColor.map { UIColor($0) } ?? tint, renderingMode: .alwaysOriginal)
        labelX = Self.leading + (source == nil ? 0 : Self.markSide + Self.gap)
        width = ceil(labelX + words.size().width + Self.trailing)
    }

    func draw(at x: CGFloat, baseline: CGFloat, width: CGFloat) {
        let frame = CGRect(x: x, y: baseline - descender - height, width: width, height: height)
        let shape = UIBezierPath(roundedRect: frame.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 6)
        fill.setFill()
        shape.fill()
        stroke.setStroke()
        shape.lineWidth = 1
        shape.stroke()
        if let mark {
            let scale = Self.markSide / max(mark.size.width, mark.size.height)
            let size = CGSize(width: mark.size.width * scale, height: mark.size.height * scale)
            mark.draw(
                in: CGRect(
                    x: frame.minX + Self.leading + (Self.markSide - size.width) / 2, y: frame.midY - size.height / 2,
                    width: size.width, height: size.height))
        }
        let line = ceil(label.size().height)
        label.draw(
            with: CGRect(
                x: frame.minX + labelX, y: frame.midY - line / 2, width: width - labelX - Self.trailing + 1,
                height: line),
            options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
    }
}

/// Where the chips of a text stand, which the caret steps over and a delete takes whole.
enum ComposerChipRanges {
    static let key = NSAttributedString.Key("RuimteComposerChip")

    static func chip(at index: Int, in storage: NSAttributedString) -> (chip: ComposerChip, range: NSRange)? {
        guard index >= 0, index < storage.length else { return nil }
        var range = NSRange()
        let whole = NSRange(location: 0, length: storage.length)
        guard
            let chip = storage.attribute(key, at: index, longestEffectiveRange: &range, in: whole) as? ComposerChip
        else { return nil }
        return (chip, range)
    }

    /// The chip `index` stands inside of, not one it is at an edge of.
    private static func around(_ index: Int, in storage: NSAttributedString) -> NSRange? {
        guard let range = chip(at: index, in: storage)?.range, range.location < index else { return nil }
        return range
    }

    /// `selection` with an end that landed inside a chip moved to one of its edges. An arrow key goes on in its
    /// direction, and a tap on the back half of a chip lands behind its first character, so it goes to the end.
    static func snapped(_ selection: NSRange, from previous: NSRange, in storage: NSAttributedString) -> NSRange {
        func edge(_ index: Int, from old: Int) -> Int {
            guard let range = around(index, in: storage) else { return index }
            let end = NSMaxRange(range)
            let backwards = old == end && index != range.location + 1
            return backwards ? range.location : end
        }
        if selection.length == 0 {
            return NSRange(location: edge(selection.location, from: previous.location), length: 0)
        }
        let start = edge(selection.location, from: previous.location)
        let end = edge(NSMaxRange(selection), from: NSMaxRange(previous))
        guard start < end else {
            // Both ends landed in one chip, so the chip is what was selected.
            return around(selection.location, in: storage) ?? around(NSMaxRange(selection), in: storage) ?? selection
        }
        return NSRange(location: start, length: end - start)
    }

    /// `range` grown over every chip it cuts through.
    static func grown(_ range: NSRange, in storage: NSAttributedString) -> NSRange {
        guard range.length > 0 else { return range }
        let start = around(range.location, in: storage)?.location ?? range.location
        let end = around(NSMaxRange(range), in: storage).map(NSMaxRange) ?? NSMaxRange(range)
        return NSRange(location: start, length: end - start)
    }
}
