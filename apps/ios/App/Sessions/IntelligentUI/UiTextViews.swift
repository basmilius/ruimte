import RuimtePulsar
import RuimteShared
import SwiftUI

enum UiToneStyle {
    static func color(_ tone: UiTone) -> Color {
        switch tone {
        case .neutral: MobileStyle.muted
        case .info: MobileStyle.statusRunning
        case .success: MobileStyle.positive
        case .warning: MobileStyle.statusNeedsYou
        case .danger: MobileStyle.statusError
        }
    }

    /// The tone in a word, for VoiceOver where only a color or an icon shows it. Neutral says nothing.
    static func word(_ tone: UiTone?) -> String {
        switch tone {
        case nil, .neutral: ""
        case .info: String(localized: "Info")
        case .success: String(localized: "Success")
        case .warning: String(localized: "Warning")
        case .danger: String(localized: "Danger")
        }
    }
}

/// A text longer than this reads as a sentence, which a tag cannot wrap, so it stands as a line of its own.
enum UiTagLimit {
    static let characters = 24

    static func fits(_ text: String) -> Bool { !text.isEmpty && text.count <= characters }
}

/// The head of its card: the icon, the title and a short badge at the end of the line. A badge too long for a tag
/// stands under the title, as the detail does. A Summary further down is a subheading without an icon.
struct UiSummaryView: View {
    let node: UiNode
    let context: UiRenderContext
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let tone = node.tone
        let badge = node.string("badge") ?? ""
        let tagged = UiTagLimit.fits(badge) && !typeSize.isAccessibilitySize
        HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
            if context.layout.summary?.id == node.id {
                Image(lucide: icon(tone), size: UiCardMetrics.icon).foregroundStyle(ink(tone)).uiOnFirstLine()
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .fontWeight(.medium).foregroundStyle(MobileStyle.text)
                if let detail = node.string("detail"), !detail.isEmpty {
                    Text(detail).font(.caption).foregroundStyle(MobileStyle.muted)
                }
                if !badge.isEmpty && !tagged {
                    Text(badge).font(.caption.weight(.medium)).foregroundStyle(UiToneStyle.color(tone ?? .neutral))
                }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            if tagged { UiPill(text: badge, tone: tone ?? .neutral) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(UiToneStyle.word(tone))
        .accessibilityAddTraits(.isHeader)
    }

    /// A tone says how something went. Without one the icon says what the block is about.
    private func icon(_ tone: UiTone?) -> String {
        switch tone {
        case .success: "circle-check"
        case .warning: "triangle-alert"
        case .danger: "circle-x"
        default: context.layout.icon
        }
    }

    /// Good news stays gray, as it does in the thread; the badge carries its color.
    private func ink(_ tone: UiTone?) -> Color {
        switch tone {
        case .warning, .danger: UiToneStyle.color(tone ?? .neutral)
        default: MobileStyle.muted
        }
    }
}

/// A remark beside its icon, which is all that wears the tone. The title runs into the words, as the first of them.
struct UiCalloutView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let tone = node.tone ?? .info
        HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
            Image(lucide: Self.icon(tone), size: UiCardMetrics.icon).foregroundStyle(UiToneStyle.color(tone))
                .uiOnFirstLine().accessibilityHidden(true)
            UiNodesView(
                nodes: node.children, parent: node.type, context: context, spacing: 6, lead: Self.lead(node)
            )
            .foregroundStyle(MobileStyle.text)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(UiToneStyle.word(tone))
    }

    /// The title as a sentence before the words, closed with a point where it has no mark of its own.
    static func lead(_ node: UiNode) -> String? {
        guard let title = node.string("title"), !title.isEmpty else { return nil }
        return title.last.map { ".!?:".contains($0) } == true ? title : title + "."
    }

    private static func icon(_ tone: UiTone) -> String {
        switch tone {
        case .neutral, .info: "info"
        case .success: "circle-check"
        case .warning: "triangle-alert"
        case .danger: "circle-alert"
        }
    }
}

struct UiTagView: View {
    let node: UiNode

    var body: some View { UiPill(text: node.label, tone: node.tone ?? .neutral) }
}

/// The small label at the end of a line, as the desktop's tag: tighter than a pill and heavier.
struct UiPill: View {
    let text: String
    let tone: UiPillTone

    init(text: String, tone: UiTone) {
        self.text = text
        self.tone = UiPillTone(tone)
    }

    init(text: String, pill: UiPillTone) {
        self.text = text
        tone = pill
    }

    var body: some View {
        Text(text).font(.caption.weight(.medium)).lineLimit(1)
            .foregroundStyle(tone.text)
            .padding(.horizontal, 5).padding(.vertical, 2)
            .background(tone.ground, in: RoundedRectangle(cornerRadius: 6))
    }
}

/// The reading at the end of a Progress or a Meter line: the tone's icon and color on the figure, so the tone is
/// never its color alone.
struct UiToneIcon: View {
    let tone: UiTone

    var body: some View {
        Image(lucide: tone.icon, size: 12).foregroundStyle(UiToneStyle.color(tone)).accessibilityHidden(true)
    }
}

/// Without a value there is no telling how far it is: a spinner and the words while the block is live. Without a max the
/// value is a percentage. The tone colors the reading and gives it the tone's icon; the bar stays the accent.
struct UiProgressView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let tone = node.tone.flatMap { $0 == .neutral ? nil : $0 }
        if let value = node.number("value") {
            measured(value, tone: tone)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
                Group {
                    if context.live {
                        Spinner(size: 12)
                    } else {
                        Image(lucide: tone?.icon ?? "circle-dot", size: UiCardMetrics.icon)
                    }
                }
                .foregroundStyle(tone.map(UiToneStyle.color) ?? MobileStyle.muted)
                .frame(width: UiCardMetrics.icon).uiOnFirstLine().accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 0) {
                    words
                    detail
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            .accessibilityValue(UiToneStyle.word(tone))
        }
    }

    private var words: some View {
        UiNodesView(nodes: node.children, parent: node.type, context: context).foregroundStyle(MobileStyle.text)
    }

    @ViewBuilder private var detail: some View {
        if let detail = node.string("detail"), !detail.isEmpty {
            Text(detail).font(.caption).foregroundStyle(MobileStyle.muted)
        }
    }

    private func measured(_ value: Double, tone: UiTone?) -> some View {
        let limit = node.number("max") ?? 100
        let label = node.label
        let reading =
            limit == 100
            ? Format.percent(value) : String(localized: "\(UiFormat.number(value)) of \(UiFormat.number(limit))")
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                words.frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 4) {
                    if let tone { UiToneIcon(tone: tone) }
                    Text(reading).foregroundStyle(tone.map(UiToneStyle.color) ?? MobileStyle.muted).monospacedDigit()
                }
                .accessibilityHidden(true)
            }
            ProgressView(value: min(max(0, value), limit), total: limit)
                .tint(MobileStyle.accent)
                .accessibilityLabel(label.isEmpty ? String(localized: "Progress") : label)
                .accessibilityValue([reading, UiToneStyle.word(tone)].filter { !$0.isEmpty }.joined(separator: ", "))
            detail
        }
    }
}

struct UiStepsView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: UiCardMetrics.rowGap)
            .accessibilityElement(children: .contain)
    }
}

enum UiStepState: String {
    case done, running, pending, failed, skipped

    init(_ node: UiNode) {
        self = node.string("state").flatMap(Self.init(rawValue:)) ?? .pending
    }

    var icon: String {
        switch self {
        case .done: "circle-check"
        case .running: "circle-dot"
        case .pending: "circle"
        case .failed: "circle-x"
        case .skipped: "circle-minus"
        }
    }

    var color: Color {
        switch self {
        case .done: MobileStyle.muted
        case .running: MobileStyle.accent
        case .pending, .skipped: MobileStyle.faint
        case .failed: MobileStyle.statusError
        }
    }

    /// Its piece of the bar in the head. A done step is gray, since good news needs no color; the accent is where the
    /// work is.
    var segment: Color {
        switch self {
        case .done: MobileStyle.faint
        case .running: MobileStyle.accent
        case .failed: MobileStyle.statusError
        case .pending, .skipped: MobileStyle.text.opacity(0.1)
        }
    }

    var word: String {
        switch self {
        case .done: String(localized: "Done")
        case .running: String(localized: "Running")
        case .pending: String(localized: "Waiting")
        case .failed: String(localized: "Failed")
        case .skipped: String(localized: "Skipped")
        }
    }
}

/// The state as an icon, the label, and the detail at the end of the line. Only a step that went another way than
/// planned, or is where the work is, says its state in sight; VoiceOver hears every state. A running step spins only
/// while the block is live; in a quiet block it is a still dot.
struct UiStepView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let state = UiStepState(node)
        let detail = node.string("detail") ?? ""
        let said = detail.isEmpty && [.failed, .skipped, .running].contains(state)
        HStack(alignment: .firstTextBaseline, spacing: UiCardMetrics.gap) {
            Group {
                if state == .running && context.live {
                    Spinner(size: 14)
                } else {
                    Image(lucide: state.icon, size: 14)
                }
            }
            .foregroundStyle(state.color).frame(width: UiCardMetrics.icon).uiOnFirstLine()
            VStack(alignment: .leading, spacing: 0) {
                UiEndedLine(end: said ? state.word : detail) {
                    UiNodesView(nodes: node.children, parent: node.type, context: context)
                        .fontWeight(state == .running ? .medium : nil)
                        .foregroundStyle(state == .running || state == .failed ? MobileStyle.text : MobileStyle.muted)
                }
                if let until = node.string("until"), !until.isEmpty {
                    Text("Done when \(until)").font(.caption).foregroundStyle(MobileStyle.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(said ? "" : state.word)
    }
}

/// Words with something short at the end of their line, or under them once both do not fit.
struct UiEndedLine<Words: View>: View {
    let end: String
    @ViewBuilder let words: Words

    var body: some View {
        if end.isEmpty {
            words
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    words.fixedSize()
                    Spacer(minLength: 0)
                    detail.fixedSize()
                }
                VStack(alignment: .leading, spacing: 0) {
                    words
                    detail
                }
            }
        }
    }

    private var detail: some View {
        Text(end).font(.caption).foregroundStyle(MobileStyle.muted).monospacedDigit()
    }
}

struct UiTimelineView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        UiNodesView(nodes: node.children, parent: node.type, context: context, spacing: UiCardMetrics.rowGap)
            .accessibilityElement(children: .contain)
    }
}

/// The time, a dot in the tone, the title, and the detail at the end of the line or under the title once it does not
/// fit. A time nobody could read stays as written.
struct UiEventView: View {
    let node: UiNode
    let context: UiRenderContext

    var body: some View {
        let tone = node.tone ?? .neutral
        let time = UiEventTime.text(node.string("at") ?? "")
        let detail = node.string("detail") ?? ""
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(time).monospacedDigit().foregroundStyle(MobileStyle.muted)
                .frame(minWidth: 40, maxWidth: 112, alignment: .leading).fixedSize(horizontal: true, vertical: false)
            Circle().fill(tone == .neutral ? MobileStyle.faint : UiToneStyle.color(tone)).frame(width: 8, height: 8)
                .uiOnFirstLine()
            UiEndedLine(end: detail) {
                UiNodesView(nodes: node.children, parent: node.type, context: context)
                    .foregroundStyle(MobileStyle.text)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            [time, node.label, UiToneStyle.word(tone), detail].filter { !$0.isEmpty }.joined(separator: ", "))
    }
}
