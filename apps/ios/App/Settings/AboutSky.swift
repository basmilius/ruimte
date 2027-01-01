import SwiftUI

/// The website's galaxy behind About, which stands still while the rows scroll over it and goes dark as they do. In
/// light it stays night and the rows lie on a sheet; in dark it runs out into the page.
struct AboutSky: View {
    /// How far the page scrolled, and where its content starts under the navigation bar.
    let scrolled: CGFloat
    let inset: CGFloat
    /// Where the rows start.
    let rows: CGFloat
    let interaction: EclipseInteraction

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var visible = false

    private static let fadeDistance: CGFloat = 330

    private var light: Bool { colorScheme == .light }
    private var ground: Color { light ? .black : MobileStyle.canvas }

    /// From 1 at the top of the page to 0 once it has moved over the sky.
    private var brightness: Double {
        let left = 1 - min(1, max(0, scrolled) / Self.fadeDistance)
        return left * left
    }

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .top) {
                ground
                ZStack(alignment: .top) {
                    SpiralGalaxy(
                        framing: framing(width: proxy.size.width), ground: light ? .black : MobileStyle.canvasColor,
                        moves: visible && !reduceMotion && scenePhase == .active && scrolled < Self.fadeDistance,
                        interaction: interaction)
                    shade
                }
                .opacity(brightness)
                if light {
                    UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28, style: .continuous)
                        .fill(MobileStyle.canvas)
                        .padding(.top, max(0, inset + rows - scrolled))
                }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }

    /// A phone sees the galaxy from the same place as the website's phone page, and an iPad's wider sheet as its desktop.
    private func framing(width: CGFloat) -> SpiralGalaxyRenderer.Framing {
        let share = min(1, max(0, (width - 402) / (580 - 402)))
        return SpiralGalaxyRenderer.Framing(
            center: CGPoint(x: width / 2, y: inset + 82), scale: 240 + 60 * share, roll: -24 + 8 * share,
            sky: inset + 250)
    }

    /// Calm under the title and behind the words, and out into the ground under them.
    private var shade: some View {
        ZStack(alignment: .top) {
            LinearGradient(colors: [.black.opacity(0.5), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: inset + 30)
            EllipticalGradient(
                stops: [
                    .init(color: .black.opacity(0.7), location: 0), .init(color: .black.opacity(0.45), location: 0.45),
                    .init(color: .black.opacity(0), location: 1),
                ], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5
            )
            .frame(width: 460, height: 168)
            .offset(y: inset + 192 - 84)
            VStack(spacing: 0) {
                LinearGradient(colors: [ground.opacity(0), ground], startPoint: .top, endPoint: .bottom)
                    .frame(height: 260)
                ground
            }
            .padding(.top, inset + 170)
        }
    }
}
