import SwiftUI

/// A request an agent waits on, as Now, Scheduled and the chat draw it: who asks (its own icon, the title and where it
/// stands, then the waiting mark and how long it waits), what it asks, and the content to answer it with. The header
/// opens the asker when `open` is set. The accessory follows the title, for a mark such as a task's.
struct MobileRequestCard<Accessory: View, Content: View>: View {
    /// The asker's icon, as `ViewGlyph` takes it.
    var symbol: String?
    var kind = ""
    var provider: String?
    let title: String
    var subtitle: String?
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
        MobileCard(filled: true) {
            if let open {
                Button(action: open) { header(disclosure: true) }
                    .buttonStyle(.plain)
                    .accessibilityHint(openHint ?? "")
            } else {
                header(disclosure: false)
            }
            content
        }
        .overlay {
            if highlighted {
                RoundedRectangle(cornerRadius: MobileMetrics.cardRadius)
                    .strokeBorder(MobileStyle.statusNeedsYou.opacity(0.7), lineWidth: 1)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func header(disclosure: Bool) -> some View {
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

extension MobileRequestCard where Accessory == EmptyView {
    init(
        symbol: String? = nil, title: String, subtitle: String? = nil, account: MobileAccountTag? = nil,
        time: String? = nil, openHint: String? = nil, open: (() -> Void)? = nil, @ViewBuilder content: () -> Content
    ) {
        self.init(
            symbol: symbol, title: title, subtitle: subtitle, account: account, time: time, openHint: openHint,
            open: open, accessory: { EmptyView() }, content: content)
    }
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

    var body: some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(MobileStyle.text).lineLimit(4)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// The command or change a request names. A diff colors its added and removed lines.
struct MobileRequestCode: View {
    let text: String
    var diff = false
    var truncated = false
    var maxLines: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                Text(verbatim: line.isEmpty ? " " : line).foregroundStyle(color(line)).lineLimit(1)
                    .truncationMode(.tail)
            }
            if truncated {
                Text(verbatim: "…").foregroundStyle(MobileStyle.muted).accessibilityLabel("The rest is in the chat")
            }
        }
        .font(.system(.caption, design: .monospaced))
        .padding(.horizontal, MobileSpacing.medium)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MobileStyle.subtleFill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
    }

    private var lines: [String] {
        let all = text.components(separatedBy: "\n")
        return maxLines.map { Array(all.prefix($0)) } ?? all
    }

    private func color(_ line: String) -> Color {
        if !diff {
            return MobileStyle.text
        }
        if line.hasPrefix("+") {
            return MobileStyle.positive
        }
        if line.hasPrefix("-") {
            return MobileStyle.statusError
        }
        return MobileStyle.muted
    }
}

/// Deny, Reply where the agent takes a reason, and Allow, which leads and shows the send while it runs.
/// Allow first and prominent, then Deny and Reply, and Open on the far side for what the card leaves out.
struct MobilePermissionActions: View {
    var sending = false
    let deny: () -> Void
    var reply: (() -> Void)?
    let allow: () -> Void
    var open: (() -> Void)?

    var body: some View {
        HStack(spacing: MobileSpacing.small) {
            MobileSendButton(title: String(localized: "Allow"), sending: sending, action: allow)
            Button("Deny", action: deny).buttonStyle(.mobileCapsule)
            if let reply {
                Button("Reply…", action: reply).buttonStyle(.mobileCapsule)
            }
            Spacer(minLength: 0)
            if let open {
                Button("Open", action: open).buttonStyle(.mobileCapsule)
            }
        }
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
