import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// The values are `RuimteColors` in `RuimtePulsar`, which the Live Activity widget reads from its own target; this
/// only gives each one the UIKit and SwiftUI shape the app draws with.
enum MobileStyle {
    static let accentColor = adaptive(RuimteColors.accent, contrasted: Contrasted.accent)
    static let accent = Color(uiColor: accentColor)
    static let onAccent = Color(uiColor: adaptive(RuimteColors.onAccent))
    static let canvasColor = adaptive(RuimteColors.canvas)
    static let surfaceColor = adaptive(RuimteColors.surface)
    static let panelColor = adaptive(RuimteColors.panel)
    static let textColor = adaptive(RuimteColors.text)
    static let mutedColor = adaptive(RuimteColors.muted, contrasted: Contrasted.muted)
    static let canvas = Color(uiColor: canvasColor)
    static let surface = Color(uiColor: surfaceColor)
    static let panel = Color(uiColor: panelColor)
    static let insetColor = adaptive(RuimteColors.inset)
    static let inset = Color(uiColor: insetColor)
    static let hover = Color(uiColor: adaptive(RuimteColors.hover))
    static let active = Color(uiColor: adaptive(RuimteColors.active))
    static let pressed = Color(uiColor: adaptive(RuimteColors.pressed))
    static let borderColor = adaptive(RuimteColors.border, contrasted: Contrasted.border)
    static let border = Color(uiColor: borderColor)
    static let text = Color(uiColor: textColor)
    static let muted = Color(uiColor: mutedColor)
    /// For chevrons, lines and marks that repeat what a text says. Text itself takes `muted`.
    static let faintColor = adaptive(RuimteColors.faint, contrasted: Contrasted.faint)
    static let faint = Color(uiColor: faintColor)
    static let positive = Color(uiColor: adaptive(RuimteColors.positive, contrasted: Contrasted.positive))
    static let statusRunningColor = adaptive(RuimteColors.statusRunning, contrasted: Contrasted.running)
    static let statusErrorColor = adaptive(RuimteColors.statusError, contrasted: Contrasted.error)
    static let statusNeedsYouColor = adaptive(RuimteColors.statusNeedsYou, contrasted: Contrasted.needsYou)
    static let statusIdleColor = adaptive(RuimteColors.statusIdle, contrasted: Contrasted.positive)
    static let statusRunning = Color(uiColor: statusRunningColor)
    static let statusError = Color(uiColor: statusErrorColor)
    static let statusNeedsYou = Color(uiColor: statusNeedsYouColor)
    static let statusIdle = Color(uiColor: statusIdleColor)
    /// The hairline a card is edged with. An alpha over whatever lies behind, so not an opaque token in `RuimteColors`.
    static let hairline = Color(uiColor: translucent(dark: 0.06, light: 0.08, contrasted: 0.45))
    /// The line between two rows of one list.
    static let separator = Color(uiColor: translucent(dark: 0.07, light: 0.08, contrasted: 0.45))
    /// The one quiet ground: a quiet capsule, an icon button, a chip. Translucent, so it reads the same on a surface, a
    /// panel or a card, where the opaque `hover` would vanish on a panel of the same gray.
    static let fill = Color(uiColor: translucent(dark: 0.08, light: 0.05, contrasted: 0.14))
    /// The ground of a code line inside a card.
    static let subtleFill = Color(uiColor: translucent(dark: 0.05, light: 0.035, contrasted: 0.1))
    /// The grounds of a swipe action. The system draws a swipe's label white, so these keep the light value in both
    /// appearances, where the lighter dark values would leave that label below 3 to 1.
    static let swipeAction = RuimteColorToken.color(RuimteColors.statusRunning.light)
    static let swipeQuiet = RuimteColorToken.color(RuimteColors.muted.light)
    static let swipeDestructive = RuimteColorToken.color(RuimteColors.statusError.light)
    static let skill = Color(uiColor: adaptive(RuimteColors.skill))
    static let chartClaude = Color(uiColor: adaptive(RuimteColors.chartClaude))
    static let chartClaudeApi = Color(uiColor: adaptive(RuimteColors.chartClaudeApi))
    static let chartCodex = Color(uiColor: adaptive(RuimteColors.chartCodex))
    static let chartCopilot = Color(uiColor: adaptive(RuimteColors.chartCopilot))
    static let chartNanogpt = Color(uiColor: adaptive(RuimteColors.chartNanogpt))
    static let chartGrok = Color(uiColor: adaptive(RuimteColors.chartGrok))
    static let chartAntigravity = Color(uiColor: adaptive(RuimteColors.chartAntigravity))
    static let chartContextTools = Color(uiColor: adaptive(RuimteColors.chartContextTools))
    static let chartContextFiles = Color(uiColor: adaptive(RuimteColors.chartContextFiles))
    static let chartContextConversation = Color(uiColor: adaptive(RuimteColors.chartContextConversation))
    static let chart2 = Color(uiColor: adaptive(RuimteColors.chart2))
    static let chart3 = Color(uiColor: adaptive(RuimteColors.chart3))
    static let chart4 = Color(uiColor: adaptive(RuimteColors.chart4))
    static let chart5 = Color(uiColor: adaptive(RuimteColors.chart5))
    static let chart6 = Color(uiColor: adaptive(RuimteColors.chart6))

    /// The paper a note is drawn on, from its accent or the paper it had before.
    static func notePaperColor(accent: String, color: String) -> UIColor {
        adaptive(RuimteColors.notePaperToken(accent: accent, color: color))
    }

    /// Nil for no accent, so the caller keeps its own color.
    static func nodeAccentColor(_ id: String) -> UIColor? {
        RuimteColors.nodeAccents[id].map { adaptive(RuimteColorToken(light: $0, dark: $0)) }
    }

    /// `contrasted` replaces the token while the system's Increase Contrast is on; without one the token stays.
    static func adaptive(_ token: RuimteColorToken, contrasted: RuimteColorToken? = nil) -> UIColor {
        UIColor { traits in
            let token = traits.accessibilityContrast == .high ? contrasted ?? token : token
            let hex = traits.userInterfaceStyle == .dark ? token.dark : token.light
            return UIColor(
                red: CGFloat((hex >> 16) & 0xff) / 255,
                green: CGFloat((hex >> 8) & 0xff) / 255,
                blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        }
    }

    /// `contrasted` is the alpha while Increase Contrast is on.
    private static func translucent(dark: CGFloat, light: CGFloat, contrasted: CGFloat) -> UIColor {
        UIColor { traits in
            let high = traits.accessibilityContrast == .high
            return traits.userInterfaceStyle == .dark
                ? UIColor(white: 1, alpha: high ? contrasted : dark)
                : UIColor(white: 0, alpha: high ? contrasted : light)
        }
    }

    /// What a token becomes under Increase Contrast: text and status colors reach 7 to 1 on every ground they stand on,
    /// and lines 3 to 1.
    enum Contrasted {
        static let accent = RuimteColorToken(light: 0x0b3fc4, dark: RuimteColors.accent.dark)
        static let muted = RuimteColorToken(light: 0x45454d, dark: 0xc4c4cc)
        static let faint = RuimteColors.muted
        static let border = RuimteColorToken(light: 0x7f7f89, dark: 0x6f6f7b)
        static let positive = RuimteColorToken(light: 0x14532d, dark: RuimteColors.positive.dark)
        static let running = RuimteColorToken(light: 0x1e3a8a, dark: 0x93c5fd)
        static let error = RuimteColorToken(light: 0x7f1d1d, dark: 0xfca5a5)
        static let needsYou = RuimteColorToken(light: 0x78350f, dark: RuimteColors.statusNeedsYou.dark)
    }
}

struct MobilePageSurface: ViewModifier {
    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(MobileStyle.surface.ignoresSafeArea(.container))
            .containerBackground(MobileStyle.surface, for: .navigation)
    }
}

struct MobileList<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        List {
            content
                .mobileFormRows()
                .listRowInsets(
                    EdgeInsets(
                        top: MobileSpacing.xSmall, leading: MobileSpacing.margin, bottom: MobileSpacing.xSmall,
                        trailing: MobileSpacing.margin))
        }
        .mobileFormList()
        .buttonStyle(MobileListActionStyle())
        .font(.callout)
        .foregroundStyle(MobileStyle.text)
    }
}

/// A form or a picker as a plain list on the ground of its page or sheet: no card around it, each section's title above
/// its rows, and the hairline between two rows. A grouped list, since a plain one pins its titles under the bar.
/// The iPad's sidebar: rows that light up when picked, without lines between them.
struct MobileSidebarPage<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        List {
            content
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .listSectionSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 8, leading: 32, bottom: 8, trailing: 32))
        }
        .modifier(MobileSidebarList())
        .buttonStyle(MobileListActionStyle())
        .font(.callout)
        .foregroundStyle(MobileStyle.text)
    }
}

struct MobileForm<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        List {
            content.mobileFormRows()
        }
        .mobileFormList()
    }
}

/// A section's title above its rows, as `PageSection` draws it. A list hands its own font to a title it draws, so a
/// form names its sections with this or `MobileSection`.
struct MobileSectionTitle: View {
    private let text: Text

    init(_ key: LocalizedStringKey) { text = Text(key) }
    init(verbatim: String) { text = Text(verbatim: verbatim) }
    @_disfavoredOverload init<S: StringProtocol>(_ content: S) { text = Text(content) }

    var body: some View {
        text.font(.footnote.weight(.semibold)).foregroundStyle(MobileStyle.muted).textCase(nil)
    }
}

/// A section of a form under a title in the app's style.
struct MobileSection<Content: View, Footer: View>: View {
    private let title: MobileSectionTitle
    @ViewBuilder private var content: Content
    @ViewBuilder private var footer: Footer

    init(
        _ key: LocalizedStringKey, @ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer
    ) {
        title = MobileSectionTitle(key)
        self.content = content()
        self.footer = footer()
    }

    @_disfavoredOverload init<S: StringProtocol>(
        _ title: S, @ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer
    ) {
        self.title = MobileSectionTitle(title)
        self.content = content()
        self.footer = footer()
    }

    var body: some View {
        Section {
            content
        } header: {
            title
        } footer: {
            footer
        }
    }
}

extension MobileSection where Footer == EmptyView {
    init(_ key: LocalizedStringKey, @ViewBuilder content: () -> Content) {
        self.init(key, content: content, footer: { EmptyView() })
    }

    @_disfavoredOverload init<S: StringProtocol>(_ title: S, @ViewBuilder content: () -> Content) {
        self.init(title, content: content, footer: { EmptyView() })
    }
}

extension View {
    /// The rows of a form: no ground of their own, and no line above the first or under the last of a section.
    func mobileFormRows() -> some View {
        listRowBackground(Color.clear)
            .listRowSeparatorTint(MobileStyle.separator)
            .listSectionSeparator(.hidden)
    }

    /// A list or form drawn as `MobileForm` draws it; its rows take `mobileFormRows`.
    func mobileFormList() -> some View {
        listStyle(.grouped)
            .listSectionSpacing(MobileSpacing.small)
            .environment(\.defaultMinListRowHeight, MobileMetrics.compactRow)
            .scrollContentBackground(.hidden)
            .modifier(MobilePageSurface())
            .font(.callout)
            .foregroundStyle(MobileStyle.text)
    }
}

struct MobileStatus: View {
    let title: String
    var color: Color = MobileStyle.muted
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(title).font(.caption.weight(.medium))
        }
        .foregroundStyle(MobileStyle.muted)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
    }
}
