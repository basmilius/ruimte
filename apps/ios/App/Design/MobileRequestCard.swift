import SwiftUI

/// A request an agent waits on, as a card of Now: who asks (its own icon, the title and where it
/// stands, then the waiting mark and how long it waits), what it asks, and the content to answer it with. The header
/// opens the asker when `open` is set. The accessory follows the title, for a mark such as a task's.
struct MobileRequestCard<Accessory: View, Content: View>: View {
    /// The asker's icon, as `ViewGlyph` takes it.
    var symbol: String?
    var kind = ""
    var provider: String?
    let title: String
    var subtitle: String?
    /// The asker on one line, its project told by the icon alone. The subtitle and the account are only spoken then.
    var line: MobileRequestLine?
    /// The account the asking chat runs on, after where it stands.
    var account: MobileAccountTag?
    /// How long it waits, on the right of the title.
    var time: String?
    /// Outlined in amber, as the request a person came for.
    var highlighted = false
    var openHint: String?
    var open: (() -> Void)?
    @ViewBuilder var accessory: Accessory
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.medium) {
            if let open {
                Button(action: open) { header(disclosure: true) }
                    .buttonStyle(.plain)
                    .accessibilityHint(openHint ?? "")
            } else {
                header(disclosure: false)
            }
            content
        }
        .mobileCard(filled: true)
        .overlay {
            if highlighted {
                RoundedRectangle(cornerRadius: MobileMetrics.cardRadius)
                    .strokeBorder(MobileStyle.statusNeedsYou.opacity(0.7), lineWidth: 1)
                    // The margin `mobileCard` puts around the panel.
                    .padding(.horizontal, MobileSpacing.cardPadding)
            }
        }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private func header(disclosure: Bool) -> some View {
        if let line {
            lineHeader(line)
        } else {
            fullHeader
        }
    }

    private func lineHeader(_ line: MobileRequestLine) -> some View {
        HStack(spacing: MobileSpacing.small) {
            HStack(spacing: MobileSpacing.small) {
                line.project
                line.glyph
                Text(verbatim: title).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                    .lineLimit(1).truncationMode(.tail)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(
                Text(verbatim: [title, subtitle, account?.name].compactMap(\.self).joined(separator: ", ")))
            accessory
            Spacer(minLength: MobileSpacing.small)
            if let time {
                Text(verbatim: time).font(.caption).monospacedDigit().foregroundStyle(MobileStyle.statusNeedsYou)
            } else {
                MobileStateMark(tone: .waiting)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var fullHeader: some View {
        HStack(spacing: MobileSpacing.medium) {
            HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.medium) {
                ViewGlyph(kind: kind, icon: symbol ?? MobileTone.waiting.symbol, provider: provider)
                    .centeredOnFirstLine(of: .subheadline)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(verbatim: title).font(.subheadline.weight(.semibold)).foregroundStyle(MobileStyle.text)
                            .lineLimit(1).truncationMode(.tail)
                        accessory
                    }
                    HStack(spacing: 4) {
                        if let subtitle, !subtitle.isEmpty {
                            Text(verbatim: account == nil ? subtitle : "\(subtitle) ·")
                        }
                        if let account {
                            ProviderMark(provider: account.kind, accountColor: account.color, size: 12)
                            Text(verbatim: account.name)
                        }
                    }
                    .font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let time {
                Text(verbatim: time).font(.caption).monospacedDigit().foregroundStyle(MobileStyle.muted)
            }
            MobileStateMark(tone: .waiting)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// The icons in front of an asker's name on a card that keeps it to one line.
struct MobileRequestLine {
    /// Nil while the machine did not say yet which project it is.
    let project: ProjectBadge?
    let glyph: ViewGlyph
}

/// An account as a row names it: its provider's mark in its color and its name.
struct MobileAccountTag: Hashable {
    let kind: String
    let name: String
    let color: String?
}

/// What the agent wants, in its own words: the first line under a request's header.
struct MobileRequestHeadline: View {
    let text: String
    var maxLines: Int? = 4

    var body: some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(MobileStyle.text).lineLimit(maxLines)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Why an answer did not go out, and that the machine cannot take one now.
struct MobileRequestProblem: View {
    let error: String?
    let connected: Bool
    /// The font of the error, which follows the text of the card it stands on.
    let font: Font

    var body: some View {
        if let error {
            Text(error).font(font).foregroundStyle(MobileStyle.statusError)
                .accessibilityLabel("Could not send. \(error)")
        }
        if !connected {
            Label(String(localized: "Not connected"), lucideIcon: "wifi-off").font(.caption)
                .foregroundStyle(MobileStyle.muted)
        }
    }
}

/// The command or change a request names, wrapped in full so nothing a person allows runs out of sight. Past
/// `collapsedLines` it folds behind a button. A diff colors its added and removed lines.
struct MobileRequestCode: View {
    static let collapsedLines = 8

    let text: String
    var diff = false
    /// What the machine left out of the text, which leads to the chat where there is one to open.
    var missing: String?
    var open: (() -> Void)?
    @State private var expanded = false
    @State private var shownHeight: CGFloat = 0
    @State private var fullHeight: CGFloat = 0

    private var folds: Bool { expanded || fullHeight > shownHeight + 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            code
                .lineLimit(expanded ? nil : Self.collapsedLines)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) {
                    $0.size.height
                } action: {
                    shownHeight = $0
                }
                .background(alignment: .top) {
                    code
                        .fixedSize(horizontal: false, vertical: true)
                        .onGeometryChange(for: CGFloat.self) {
                            $0.size.height
                        } action: {
                            fullHeight = $0
                        }
                        .hidden()
                        .accessibilityHidden(true)
                }
            if folds {
                link(expanded ? String(localized: "Show less") : String(localized: "Show all")) { expanded.toggle() }
            }
            if let missing {
                if let open {
                    link(missing, action: open)
                } else {
                    Text(missing).font(.caption).foregroundStyle(MobileStyle.muted).padding(.top, MobileSpacing.small)
                }
            }
        }
        .padding(.horizontal, MobileSpacing.medium)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
    }

    private var code: some View {
        Text(diff ? colored : AttributedString(text)).font(.system(.caption, design: .monospaced))
            .foregroundStyle(MobileStyle.text)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func link(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.caption.weight(.medium)).foregroundStyle(MobileStyle.accent)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    private var colored: AttributedString {
        var result = AttributedString()
        for (index, line) in text.components(separatedBy: "\n").enumerated() {
            var part = AttributedString(index == 0 ? line : "\n" + line)
            part.foregroundColor = color(line)
            result += part
        }
        return result
    }

    private func color(_ line: String) -> Color {
        if line.hasPrefix("+") {
            return MobileStyle.positive
        }
        if line.hasPrefix("-") {
            return MobileStyle.statusError
        }
        return MobileStyle.muted
    }
}

/// Deny first, then Reply where the agent takes a reason and Open for what the card leaves out, and Allow prominent on
/// the far side, in the order of the chat's own card. Stacked where they do not fit beside each other.
struct MobilePermissionActions: View {
    var sending = false
    let deny: () -> Void
    var reply: (() -> Void)?
    let allow: () -> Void
    var open: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if dynamicTypeSize.isAccessibilitySize {
            stacked
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MobileSpacing.small) {
                    quiet
                    Spacer(minLength: 0)
                    prominent
                }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            quiet
            prominent
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var quiet: some View {
        Button("Deny", action: deny).buttonStyle(.mobileCapsule)
        if let reply {
            Button("Reply…", action: reply).buttonStyle(.mobileCapsule)
        }
        if let open {
            Button("Open", action: open).buttonStyle(.mobileCapsule)
        }
    }

    private var prominent: some View {
        MobileSendButton(title: String(localized: "Allow"), sending: sending, action: allow)
    }
}

struct MobileSendButton: View {
    let title: String
    var sending = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            if sending {
                ProgressView().controlSize(.small).accessibilityLabel("Sending…")
            } else {
                Text(title)
            }
        }
        .buttonStyle(.mobileCapsuleProminent)
    }
}

/// One choice of a question as a capsule. A chosen one turns prominent and gets a check, so it reads as picked
/// without its color.
struct MobileChoiceButton: View {
    let label: String
    var picked = false
    var hint: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if picked {
                    Image(lucide: "check", size: 14).accessibilityHidden(true)
                }
                Text(verbatim: label).lineLimit(2)
            }
        }
        .buttonStyle(MobileCapsuleButtonStyle(prominent: picked))
        .accessibilityHint(hint ?? "")
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}
