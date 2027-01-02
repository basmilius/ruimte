import Foundation
import OSLog
import ObjectiveC
import RuimteShared
import SwiftUI
import WidgetKit

/// Gives a Home Screen widget the glass of the Dock in the Default and Dark styles too. In Clear and Tinted the system
/// always draws its own.
///
/// Private API, and the only file that touches it. WidgetKit has no public setting for this up to iOS 27.3, so this sets
/// `preferredBackgroundStyle` on the descriptor the extension hands the system. Where iOS renamed any of it, `install`
/// says so and the widgets keep their own background.
enum GlassWidgets {
    private typealias Encode = @convention(c) (AnyObject, Selector, NSCoder) -> Void
    /// Opaque is 0, and 1 leaves the widget without any background.
    private static let glass: Int64 = 2
    private static let log = Logger(subsystem: "app.ruimte.mobile.activity", category: "GlassWidgets")

    /// Whether the system takes the style, so a view knows to leave its own background out.
    static let isAvailable = install(kinds: [
        NeedsYouWidgetStore.countKind, NeedsYouWidgetStore.listKind, ProjectWidgetStore.kind,
        UsageWidgetStore.kind, UsageWidgetStore.kind(provider: "claude"), UsageWidgetStore.kind(provider: "codex"),
    ])

    /// The gray of a tile turns to mud on a colored wallpaper.
    static func muted(_ color: Color) -> Color { isAvailable ? .white.opacity(0.8) : color }

    private static func install(kinds: Set<String>) -> Bool {
        let encode = NSSelectorFromString("encodeWithCoder:")
        guard let descriptor = NSClassFromString("CHSWidgetDescriptor"),
            let style = class_getInstanceVariable(descriptor, "_preferredBackgroundStyle"),
            ivar_getTypeEncoding(style).map({ String(cString: $0) }) == "q",
            descriptor.instancesRespond(to: NSSelectorFromString("kind")),
            let method = class_getInstanceMethod(descriptor, encode)
        else {
            log.error("The system has no widget background style")
            return false
        }
        let offset = ivar_getOffset(style)
        let original = unsafeBitCast(method_getImplementation(method), to: Encode.self)
        let replacement: @convention(block) (AnyObject, NSCoder) -> Void = { widget, coder in
            if let kind = widget.value(forKey: "kind") as? String, kinds.contains(kind) {
                Unmanaged.passUnretained(widget).toOpaque().storeBytes(
                    of: glass, toByteOffset: offset, as: Int64.self)
            }
            original(widget, encode, coder)
        }
        method_setImplementation(method, imp_implementationWithBlock(replacement))
        return true
    }
}

extension View {
    /// Goes around a Home Screen widget, so the widget itself reads the dark scheme. Glass takes the wallpaper's color,
    /// where white reads best, like the names under the apps.
    @ViewBuilder func onWidgetGlass() -> some View {
        if GlassWidgets.isAvailable {
            foregroundStyle(.white).environment(\.colorScheme, .dark)
        } else {
            self
        }
    }

    /// The widget's own background, or on glass just enough dark to keep white text readable on a light wallpaper.
    func widgetGround(@ViewBuilder _ ground: () -> some View) -> some View {
        containerBackground(for: .widget) {
            if GlassWidgets.isAvailable { Color.black.opacity(0.2) } else { ground() }
        }
    }
}
