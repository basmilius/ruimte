import RuimteWatchLink
import SwiftUI

enum WatchStyle {
    static let text = Color(rgb: 0xECECF1)
    static let muted = Color(rgb: 0x9A9AA6)
    static let needsYou = Color(rgb: 0xFBBF24)
    static let running = Color(rgb: 0x60A5FA)
    static let done = Color(rgb: 0x4ADE80)
    static let error = Color(rgb: 0xEF4444)
    static let errorText = Color(rgb: 0xFF7B7B)
    static let accent = Color(rgb: 0x2B7FFF)
    static let hold = Color(rgb: 0x17459A)
    static let row = Color(rgb: 0x202024)

    static let margin: CGFloat = 12
    static let rowShape = RoundedRectangle(cornerRadius: 19, style: .continuous)
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double(rgb >> 16 & 0xFF) / 255, green: Double(rgb >> 8 & 0xFF) / 255, blue: Double(rgb & 0xFF) / 255)
    }
}

/// The light a page stands in: amber while it waits on a person, green and red for how an answer ended.
enum WatchGlow {
    case none, needsYou, done, failed

    var background: some View {
        let stops: [Gradient.Stop] =
            switch self {
            case .none: [.init(color: .black, location: 0)]
            case .needsYou: Self.stops(0x5A4208, 0x2A1F05, 0.34, 0.72)
            case .done: Self.stops(0x123D22, 0x08200F, 0.38, 0.76)
            case .failed: Self.stops(0x4A1515, 0x230A0A, 0.38, 0.76)
            }
        return LinearGradient(stops: stops, startPoint: .top, endPoint: .bottom).ignoresSafeArea()
    }

    private static func stops(_ top: UInt32, _ middle: UInt32, _ half: Double, _ end: Double) -> [Gradient.Stop] {
        [
            .init(color: Color(rgb: top), location: 0), .init(color: Color(rgb: middle), location: half),
            .init(color: .black, location: end),
        ]
    }
}

struct WatchIcon: View {
    let name: String
    var size: CGFloat = 17

    var body: some View {
        Image(name).renderingMode(.template).resizable().scaledToFit()
            .frame(width: size, height: size).accessibilityHidden(true)
    }
}

/// The agent a page is about: its mark in gray, since Claude's own orange is too close to the color of waiting.
struct AgentLine: View {
    let provider: String?
    let title: String
    var place: String?

    private static let marks = [
        "claude": "ClaudeMark", "anthropic-claude-api": "ClaudeApiMark", "codex": "CodexMark",
        "copilot": "CopilotMark", "grok": "GrokMark", "nanogpt": "NanoGPTMark", "antigravity": "AntigravityMark",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 5) {
                if let mark = provider.flatMap({ Self.marks[$0] }) { WatchIcon(name: mark, size: 13) }
                Text(verbatim: title).font(.caption.weight(.medium)).lineLimit(1)
            }
            if let place { Text(verbatim: place).font(.caption2).lineLimit(1) }
        }
        .foregroundStyle(WatchStyle.muted)
        .accessibilityElement(children: .combine)
    }
}

/// The buttons at the bottom of a page. White only opens or picks, so Double Tap may press it; blue sends.
struct WatchButtonStyle: ButtonStyle {
    enum Kind {
        case white, blue, plain, round
    }

    var kind: Kind = .plain
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .foregroundStyle(kind == .white ? Color(rgb: 0x111111) : .white)
            .frame(maxWidth: kind == .round ? nil : .infinity)
            .frame(width: kind == .round ? 44 : nil, height: 44)
            .padding(.horizontal, kind == .round ? 0 : 6)
            .glassEffect(glass.interactive(enabled), in: .capsule)
            .opacity(enabled ? 1 : 0.5)
            .contentShape(Capsule())
    }

    private var glass: Glass {
        switch kind {
        case .white: .regular.tint(WatchStyle.text)
        case .blue: .regular.tint(WatchStyle.accent)
        case .plain, .round: .regular
        }
    }
}

extension ButtonStyle where Self == WatchButtonStyle {
    static func watch(_ kind: WatchButtonStyle.Kind = .plain) -> WatchButtonStyle { WatchButtonStyle(kind: kind) }
}

struct IconLabel: View {
    let title: LocalizedStringKey
    let icon: String

    init(_ title: LocalizedStringKey, icon: String) {
        self.title = title
        self.icon = icon
    }

    var body: some View {
        HStack(spacing: 6) {
            WatchIcon(name: icon)
            Text(title)
        }
    }
}

/// What a button says while the iPhone works on it. It is no button, so nothing can press it.
struct BusyBar: View {
    let title: LocalizedStringKey

    var body: some View {
        HStack(spacing: 6) {
            Spinner(size: 15).foregroundStyle(WatchStyle.running)
            Text(title)
        }
        .font(.callout.weight(.medium)).foregroundStyle(WatchStyle.muted)
        .frame(maxWidth: .infinity).frame(height: 44)
        .glassEffect(.regular, in: .capsule)
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// Holds the buttons of a page over its content, with the content fading out behind them.
    func bottomBar(shown: Bool = true, @ViewBuilder _ content: () -> some View) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            if shown {
                GlassEffectContainer(spacing: 0) { HStack(spacing: 6, content: content) }
                    .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 9)
                    .background {
                        LinearGradient(
                            stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.45)],
                            startPoint: .top, endPoint: .bottom
                        )
                        .padding(.top, -18)
                    }
            }
        }
        .ignoresSafeArea(edges: .bottom)
    }
}

/// A page that says one thing: an icon, a line and a few words.
struct MessagePage<Actions: View>: View {
    let icon: String
    var tint: Color = WatchStyle.text
    let title: LocalizedStringKey
    var text: LocalizedStringKey?
    var glow: WatchGlow = .none
    @ViewBuilder var actions: Actions

    var body: some View {
        ViewThatFits(in: .vertical) {
            message
            ScrollView { message }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .bottomBar(shown: Actions.self != EmptyView.self) { actions }
        .containerBackground(for: .navigation) { glow.background }
    }

    private var message: some View {
        VStack(spacing: 4) {
            WatchIcon(name: icon, size: 40).foregroundStyle(tint).padding(.bottom, 4)
            Text(title).font(.title3.weight(.semibold))
            if let text { Text(text).font(.caption).foregroundStyle(WatchStyle.muted) }
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 10)
        .accessibilityElement(children: .combine)
    }
}

extension MessagePage where Actions == EmptyView {
    init(
        icon: String, tint: Color = WatchStyle.text, title: LocalizedStringKey, text: LocalizedStringKey? = nil,
        glow: WatchGlow = .none
    ) {
        self.init(icon: icon, tint: tint, title: title, text: text, glow: glow) { EmptyView() }
    }
}

enum WatchAge {
    /// The largest unit alone, such as `4m`.
    static func short(_ date: Date, now: Date) -> String {
        let seconds = max(0, now.timeIntervalSince(date))
        guard seconds >= 60 else { return String(localized: "now", comment: "An age of less than a minute") }
        return Duration.seconds(seconds).formatted(
            .units(
                allowed: [.days, .hours, .minutes], width: .narrow, maximumUnitCount: 1,
                fractionalPart: .hide(rounded: .down)))
    }

    static func ago(_ date: Date, now: Date) -> String {
        guard now.timeIntervalSince(date) >= 60 else { return String(localized: "just now") }
        return String(localized: "\(short(date, now: now)) ago", comment: "An age such as 4m")
    }

    static func old(_ date: Date, now: Date) -> String {
        String(localized: "\(short(date, now: now)) old", comment: "How long ago what is shown was read")
    }
}

extension EnvironmentValues {
    /// The time the ages on screen are counted to, which moves twice a minute.
    @Entry var watchNow: Date = .now
}
