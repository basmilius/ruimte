import SwiftUI

/// The desktop's About: the word Ruimte under the galaxy, the version, the links of the desktop's about section, the
/// licenses of what the app is built with.
struct AboutPage: View {
    @Environment(\.colorScheme) private var colorScheme
    @State private var skyInteraction = EclipseInteraction()
    @State private var licenses = false
    @State private var scroll = Scroll()
    @State private var heroHeight: CGFloat = 0

    private struct Scroll: Equatable {
        var offset: CGFloat = 0
        var inset: CGFloat = 0
    }

    /// The title stands on the night sky until the rows have come up to it.
    private var titleOnSky: Bool { scroll.offset < heroHeight - 20 }

    var body: some View {
        List {
            Group {
                VStack(spacing: 10) {
                    Image("RuimteWordmark").resizable().scaledToFit().frame(width: 190)
                        .accessibilityLabel(Text(verbatim: "Ruimte"))
                    Text(verbatim: "\(AppVersion.marketing) (\(AppVersion.build))")
                        .font(.subheadline).monospacedDigit().foregroundStyle(MobileStyle.muted)
                }
                .foregroundStyle(MobileStyle.text)
                .frame(maxWidth: .infinity)
                .padding(.top, 154)
                .padding(.bottom, 32)
                // The words go out before they reach the title.
                .opacity(1 - min(1, max(0, (scroll.offset - 60) / 70)))
                // The sky behind them is night in light too.
                .environment(\.colorScheme, .dark)
                .accessibilityElement(children: .combine)
                .onGeometryChange(for: CGFloat.self) {
                    $0.size.height
                } action: {
                    heroHeight = $0
                }
                .pageListLoose()
                if colorScheme == .light {
                    // The rounded top of the sheet the rows lie on.
                    Color.clear.frame(height: 12).pageListLoose()
                }
                PageGroup {
                    link(
                        String(localized: "Send feedback"), icon: "message-circle",
                        url: "https://github.com/basmilius/ruimte/issues/new")
                    link("ruimte.app", icon: "globe", url: "https://ruimte.app")
                    link(
                        String(localized: "Source on GitHub"), icon: "git-branch",
                        url: "https://github.com/basmilius/ruimte")
                    link(String(localized: "Privacy"), icon: "file-text", url: "https://ruimte.app/privacy")
                    Button {
                        licenses = true
                    } label: {
                        PageRow(title: String(localized: "Licenses")) {
                            PageGlyph(icon: "scale")
                        } trailing: {
                            PageChevron()
                        }
                    }
                    .buttonStyle(.plain)
                }
                PageNote(
                    text: String(localized: "Projects and sessions stay on your machines. This app connects to them."))
            }
            .pageListRows()
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        .scrollContentBackground(.hidden)
        .onScrollGeometryChange(for: Scroll.self) {
            Scroll(offset: $0.contentOffset.y + $0.contentInsets.top, inset: $0.contentInsets.top)
        } action: { _, now in
            scroll = now
        }
        .background {
            // Behind the list rather than in its first row, so the sky runs under the bar to the top of the screen.
            AboutSky(scrolled: scroll.offset, inset: scroll.inset, rows: heroHeight, interaction: skyInteraction)
                .ignoresSafeArea()
        }
        .eclipseTouch(skyInteraction)
        .foregroundStyle(MobileStyle.text)
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarColorScheme(titleOnSky ? .dark : nil, for: .navigationBar)
        .navigationDestination(isPresented: $licenses) { LicensesPage() }
    }

    private func link(_ title: String, icon: String, url: String) -> some View {
        Link(destination: URL(string: url)!) {
            PageRow(title: title) {
                PageGlyph(icon: icon)
            } trailing: {
                PageLeaves()
            }
        }
        .buttonStyle(.plain)
    }
}

/// The licenses of the packages and scripts the app ships, from the text files in its bundle.
struct LicensesPage: View {
    private static let files = [
        ("Lucide-LICENSE", String(localized: "Lucide icons")),
        ("react-bits-license", "React Bits Galaxy"),
        ("package-licenses", String(localized: "Packages")),
        ("document-renderer-licenses", String(localized: "Drawing renderer")),
        ("pele-license", String(localized: "Mermaid diagrams")),
        ("model-viewer-licenses", String(localized: "3D model viewer")),
        ("watch-rtc-licenses", String(localized: "Voice on Apple Watch")),
    ]

    var body: some View {
        PageList {
            PageGap()
            PageGroup {
                ForEach(Self.files, id: \.0) { file, title in
                    SettingLink(title: title) { LicenseText(title: title, text: Self.text(file)) }
                }
            }
        }
        .navigationTitle("Licenses")
        .navigationBarTitleDisplayMode(.inline)
    }

    private static func text(_ name: String) -> String {
        Bundle.main.url(forResource: name, withExtension: "txt").flatMap {
            try? String(contentsOf: $0, encoding: .utf8)
        }
            ?? String(localized: "This license text is missing from the app.")
    }
}

private struct LicenseText: View {
    let title: String
    let text: String

    var body: some View {
        ScrollView {
            Text(text)
                .font(.caption.monospaced())
                .foregroundStyle(MobileStyle.text)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(20)
        }
        .modifier(MobilePageSurface())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
