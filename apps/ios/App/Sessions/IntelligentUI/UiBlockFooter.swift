import RuimtePulsar
import RuimteShared
import SwiftUI

/// The last line of a block, only when it has something to say: live, answered, noted or shown as text, in that order.
struct UiBlockFooter: View {
    let context: UiRenderContext
    let nodes: [UiNode]
    let shownAsText: UiBlockText?
    /// Whether a card stands around the block, whose hairline then runs over the line.
    let framed: Bool
    @State private var fixesOpen = false
    @State private var hint: String?
    @Environment(\.uiUnfinished) private var unfinished

    var body: some View {
        let model = context.model
        let live = UiLiveStatus.of(
            block: model.block, order: model.queryNames, readings: model.readings, reading: model.reading,
            lastReadAt: model.lastReadAt)
        let fixes =
            unfinished
            ? [] : UiBlockFix.list((model.block["diagnostics"]?.arrayValue ?? []) + model.diagnostics)
        let unknown = shownAsText == nil && !unfinished ? UiBlockLayout.unknown(nodes) : []
        let notes = unknown.count + fixes.count
        let answered = answeredLabel
        if live != nil || answered != nil || notes > 0 || shownAsText != nil {
            if framed { UiHairline() }
            VStack(alignment: .leading, spacing: 4) {
                UiFlowLayout(spacing: 12) {
                    if let live { UiLivePart(live: live, readsAgain: context.host.asks, hint: $hint) }
                    if let answered {
                        HStack(spacing: 6) {
                            Text("Answered with \"\(answered)\"")
                            if let at = model.answer?["at"]?.numberValue {
                                Text(Format.moment(UiFormat.moment(milliseconds: at))).monospacedDigit()
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if notes > 0 {
                        Button {
                            fixesOpen.toggle()
                        } label: {
                            Label(
                                unknown.isEmpty
                                    ? String(localized: "\(fixes.count) notes")
                                    : String(localized: "\(unknown.count) parts shown as text"),
                                lucideIcon: "info", iconSize: 12
                            )
                            .labelStyle(UiSmallIconLabel())
                            .frame(minHeight: 32).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityValue(fixesOpen ? String(localized: "Expanded") : String(localized: "Collapsed"))
                    }
                    if let shownAsText {
                        HStack(spacing: 4) {
                            Text("Shown as text")
                            Text(verbatim: "·").accessibilityHidden(true)
                            Text(Self.reason(shownAsText))
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                // On its own line rather than behind a tap, since the value above stays dimmed until it no longer holds.
                if let live, live.state == .failed || live.state == .refused, let reason = live.reason {
                    Text(reason)
                }
                if let hint {
                    Text(hint)
                }
                if fixesOpen {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(unknown.enumerated()), id: \.offset) { _, component in
                            Text("This version cannot show \(component)")
                        }
                        ForEach(Array(fixes.enumerated()), id: \.offset) { _, fix in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text(fix.code).font(.system(.caption, design: .monospaced))
                                Text(fix.message)
                            }
                        }
                    }
                }
            }
            .font(.caption).foregroundStyle(MobileStyle.muted)
            .padding(.horizontal, framed ? UiCardMetrics.padding : 0).padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The label of the choice that answered the block: the daemon's when it has one, else the row that was tapped.
    private var answeredLabel: String? {
        guard let answer = context.model.answer, answer["state"] != .string("sending") else { return nil }
        if let label = answer["label"]?.stringValue, !label.isEmpty { return label }
        guard let id = answer["choiceId"]?.stringValue else { return nil }
        func find(_ nodes: [UiNode]) -> UiNode? {
            for node in nodes {
                if node.id == id { return node }
                if let found = find(node.children) { return found }
            }
            return nil
        }
        return find(nodes)?.label
    }

    private static func reason(_ text: UiBlockText) -> String {
        switch text {
        case .unreadable: String(localized: "Could not read block")
        case .tooLarge: String(localized: "The block is too large to draw")
        case .diagnostic(let message): message
        }
    }
}

/// The one sign of a live block: that it reads by itself, and when it last did. A reading spins only after a second.
private struct UiLivePart: View {
    let live: UiLiveStatus
    /// Without it the value is the one of that moment and never called live.
    let readsAgain: Bool
    @Binding var hint: String?
    @State private var slow = false

    var body: some View {
        let detail: String? =
            live.sources.isEmpty ? nil : String(localized: "Reads \(live.sources.joined(separator: ", "))")
        Button {
            hint = hint == nil ? detail : nil
        } label: {
            HStack(spacing: 6) {
                icon
                Text(words).monospacedDigit()
            }
            .frame(minHeight: 32).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(detail == nil)
        .accessibilityElement(children: .combine)
        .accessibilityHint(detail ?? "")
        .task(id: live.state == .reading) {
            slow = false
            guard live.state == .reading else { return }
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            slow = true
        }
    }

    @ViewBuilder private var icon: some View {
        if slow && live.state == .reading {
            Spinner(size: 12)
        } else {
            switch live.state {
            case .failed: Image(lucide: "triangle-alert", size: 12).foregroundStyle(MobileStyle.statusNeedsYou)
            case .refused: Image(lucide: "lock", size: 12)
            default: Image(lucide: "clock", size: 12)
            }
        }
    }

    private var words: String {
        let source = live.source ?? live.sources.first ?? ""
        let time = live.readAt.map { Format.moment($0) }
        switch live.state {
        case .failed:
            let failed = String(localized: "Could not read \(source).")
            return time.map { failed + " " + String(localized: "Last read at \($0).") } ?? failed
        case .refused: return String(localized: "Not allowed to read \(source)")
        default:
            guard let time else { return String(localized: "Not read") }
            return readsAgain ? String(localized: "Live, read at \(time)") : String(localized: "Read at \(time)")
        }
    }
}
