import SwiftUI

/// The state a card or row stands in. The color lives in its glyph and nowhere else on the row.
enum MobileTone {
    case waiting
    case working
    case done
    case error
    /// The last turn of a chat ended with an error.
    case failed
    /// Stands still on a limit.
    case paused
    /// Works, but nothing was heard of it for a while.
    case silent
    case idle
    case voice

    var color: Color {
        switch self {
        case .waiting, .silent: MobileStyle.statusNeedsYou
        case .working, .voice: MobileStyle.statusRunning
        case .done: MobileStyle.statusIdle
        case .error, .failed: MobileStyle.statusError
        case .idle, .paused: MobileStyle.muted
        }
    }

    /// The glyph of a row that has no subject of its own to show. Working draws the spinner instead.
    var symbol: String {
        switch self {
        case .waiting: "hand"
        case .working: "loader-circle"
        case .done: "circle-check"
        case .error, .failed: "circle-x"
        case .paused: "circle-pause"
        case .silent: "triangle-alert"
        case .idle: "circle"
        case .voice: "mic"
        }
    }

    var label: String {
        switch self {
        case .waiting: String(localized: "Waiting")
        case .working: String(localized: "Working")
        case .done: String(localized: "Done")
        case .error: String(localized: "Error")
        case .failed: String(localized: "The last turn ended with an error")
        case .paused: String(localized: "Paused")
        case .silent: String(localized: "Working, but nothing heard for a while")
        case .idle: String(localized: "Idle")
        case .voice: String(localized: "Voice")
        }
    }
}

/// The subject's glyph in the color of its state, bare, in a column of one width so the titles of a list line up.
/// Working is the spinner, waiting is the hand and done the check, whatever the subject. Its label is the state, for a row that reads it out beside its
/// title. In an `HStack` on `.firstTextBaseline`, add `centeredOnFirstLine(of:)` so it sits on the first line.
struct MobileStatusGlyph: View {
    let tone: MobileTone
    var symbol: String?
    @ScaledMetric(relativeTo: .subheadline) private var column = MobileMetrics.statusColumn
    @ScaledMetric(relativeTo: .subheadline) private var glyph = MobileMetrics.statusGlyph

    var body: some View {
        Group {
            if tone == .working {
                Spinner(size: glyph.rounded())
            } else {
                LucideIcon(name: tone == .waiting || tone == .done ? tone.symbol : symbol ?? tone.symbol, size: glyph)
            }
        }
        .foregroundStyle(tone.color)
        .frame(width: column)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tone.label)
    }
}

/// A view's own mark at the start of its row or card, which a person knows it by, so it never gives way to a state:
/// the icon picked for it, otherwise the mark of the CLI an agent runs, otherwise the glyph of its kind. Muted like
/// the glyphs of the other views; the state stands at the row's end in a `MobileStateMark`.
struct ViewGlyph: View {
    let kind: String
    /// The icon picked for the view or the glyph of its kind, as `WorkspaceViewIcon.name` resolves it.
    let icon: String
    var provider: String?
    /// The image the view wears; the mark above stands in while it loads and when it cannot be read.
    var artwork: ViewArtworkReference?
    @ScaledMetric(relativeTo: .subheadline) private var column = MobileMetrics.statusColumn
    @ScaledMetric(relativeTo: .subheadline) private var glyph = MobileMetrics.statusGlyph

    var body: some View {
        ViewMark(artwork: artwork, size: glyph) {
            if let provider, kind == "chat" || kind == "terminal", icon == ProjectKinds.row(kind)?.icon {
                ProviderMark(provider: provider, size: glyph, tint: MobileStyle.muted)
            } else {
                LucideIcon(name: icon, size: glyph).foregroundStyle(MobileStyle.muted)
            }
        }
        .frame(width: column)
        .accessibilityHidden(true)
    }
}

extension ViewGlyph {
    init(entry: ProjectViewEntry) {
        self.init(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider, artwork: entry.artwork)
    }
}

/// The state at the end of a row, after the view's own icon, as the desktop's sidebar marks a row: a dot in the
/// waiting color, the spinner while it works, a dot in the accent color for what ended unseen, nothing at rest. A failed
/// turn, a limit and an agent gone silent have an icon.
struct MobileStateMark: View {
    let tone: MobileTone
    /// What it reads out in place of the state's own words, such as when a limit lifts.
    var label: String?

    var body: some View {
        switch tone {
        case .waiting: dot(MobileStyle.statusNeedsYou)
        case .working, .voice: Spinner(size: 12, label: tone.label).foregroundStyle(MobileStyle.statusRunning)
        case .done: dot(MobileStyle.accent)
        case .error: dot(MobileStyle.statusError)
        case .failed, .paused, .silent:
            Image(lucide: tone.symbol, size: 12).foregroundStyle(tone.color)
                .accessibilityLabel(label ?? tone.label)
        case .idle: EmptyView()
        }
    }

    private func dot(_ color: Color) -> some View {
        Circle().fill(color).frame(width: 6, height: 6).accessibilityLabel(tone.label)
    }
}

/// The state of an entry and the moment that goes with it: when a paused chat goes on, or since when it stands so.
struct EntryStateMark: View {
    let entry: ProjectViewEntry
    let date: Date

    var body: some View {
        let tone = ProjectOverview.tone(entry)
        HStack(spacing: MobileSpacing.small) {
            if let resumeAt = entry.stop?.resumeAt, tone == .paused {
                Text(verbatim: ChatLimits.moment(resumeAt, now: date))
            } else if let at = ProjectOverview.moment(entry) {
                Text(verbatim: MobileTime.since(at, now: date))
            }
            MobileStateMark(tone: tone, label: entry.stop?.label(now: date))
        }
    }
}
