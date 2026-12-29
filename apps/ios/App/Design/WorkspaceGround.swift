import RuimteShared
import SwiftUI

/// The ground of the iPad's sidebar, as the desktop draws the well of a workspace: the light of the project at the top
/// and grain over all of it (`.ade-workspace-glow` in `@adecore/ui/theme.css`, at the desktop's normal strength).
struct WorkspaceGround: View {
    @Environment(\.sidebarRouter) private var router
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        if contrast == .increased || reduceTransparency {
            MobileStyle.canvas
        } else {
            let glow = (router?.glowHex).flatMap { Color(projectHex: $0) }.map { UIColor($0) }
            let drawing = WorkspaceGroundDrawing.shared(glow: glow ?? MobileStyle.accentColor, dark: scheme == .dark)
            Image(uiImage: drawing.far).resizable(resizingMode: .tile)
                .overlay(alignment: .topLeading) { Image(uiImage: drawing.near) }
                .clipped()
                .accessibilityHidden(true)
        }
    }
}

/// Two opaque images, drawn once for a color: the corner the light reaches, and a tile for the rest. So a page scrolls
/// over them and a window grows without drawing anything again.
@MainActor private final class WorkspaceGroundDrawing {
    let near: UIImage
    let far: UIImage

    private static let kept: NSCache<NSString, WorkspaceGroundDrawing> = {
        let cache = NSCache<NSString, WorkspaceGroundDrawing>()
        cache.countLimit = 4
        return cache
    }()

    private static let strength: CGFloat = 0.5
    private static let grainOpacity: CGFloat = 0.48 * strength
    private static let center = CGPoint(x: 182, y: 23)
    private static let lightRadius: CGFloat = 340
    private static let grainRadius: CGFloat = 420
    /// Where the color has run out, so the two images meet without a seam.
    private static let nearSize = CGSize(width: 602, height: 443)

    static func shared(glow: UIColor, dark: Bool) -> WorkspaceGroundDrawing {
        let traits = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
        let glow = glow.resolvedColor(with: traits)
        let key = "\(glow) \(dark)" as NSString
        if let drawing = kept.object(forKey: key) { return drawing }
        let drawing = WorkspaceGroundDrawing(glow: glow, dark: dark, traits: traits)
        kept.setObject(drawing, forKey: key)
        return drawing
    }

    private init(glow: UIColor, dark: Bool, traits: UITraitCollection) {
        let text = MobileStyle.textColor.resolvedColor(with: traits)
        let canvas = MobileStyle.canvasColor.resolvedColor(with: traits)
        // Grain lifts a dark ground, so that one starts lower.
        let ground = dark ? Self.mix(canvas, .black, 0.4 * Self.strength) : canvas
        let farGrain = text.withAlphaComponent(dark ? 0.42 : 0.36)
        let light = glow.withAlphaComponent((dark ? 0.3 : 0.18) * Self.strength)
        let grain = UIImage(resource: .workspaceGrain)

        near = Self.draw(Self.nearSize, ground: ground, grain: grain) { context in
            Self.radial(context, from: light, to: glow.withAlphaComponent(0), radius: Self.lightRadius)
        } grainColor: { context in
            Self.radial(context, from: Self.mix(text, glow, 0.7), to: farGrain, radius: Self.grainRadius)
        }
        far = Self.draw(grain.size, ground: ground, grain: grain) { _ in
        } grainColor: { context in
            context.setFillColor(farGrain.cgColor)
            context.fill(CGRect(origin: .zero, size: grain.size))
        }
    }

    private static func draw(
        _ size: CGSize, ground: UIColor, grain: UIImage, light: (CGContext) -> Void, grainColor: (CGContext) -> Void
    ) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = grain.scale
        format.opaque = true
        format.preferredRange = .standard
        let bounds = CGRect(origin: .zero, size: size)
        return UIGraphicsImageRenderer(size: size, format: format).image { renderer in
            let context = renderer.cgContext
            ground.setFill()
            context.fill(bounds)
            light(context)
            context.setAlpha(grainOpacity)
            context.beginTransparencyLayer(auxiliaryInfo: nil)
            grainColor(context)
            context.setBlendMode(.destinationIn)
            UIColor(patternImage: grain).setFill()
            context.fill(bounds)
            context.endTransparencyLayer()
        }
    }

    private static func radial(_ context: CGContext, from: UIColor, to: UIColor, radius: CGFloat) {
        let colors = [from.cgColor, to.cgColor] as CFArray
        guard
            let gradient = CGGradient(
                colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors, locations: nil)
        else { return }
        context.drawRadialGradient(
            gradient, startCenter: center, startRadius: 0, endCenter: center, endRadius: radius,
            options: .drawsAfterEndLocation)
    }

    private static func mix(_ color: UIColor, _ other: UIColor, _ share: CGFloat) -> UIColor {
        UIColor(Color(uiColor: color).mix(with: Color(uiColor: other), by: share, in: .device))
    }
}
