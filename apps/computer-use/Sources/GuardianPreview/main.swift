import AppKit
import SwiftUI

@MainActor
final class PreviewDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let controller = TrialController()
    private var window: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 660, height: 600),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Ruimte Guardian Preview"
        window.isReleasedWhenClosed = false
        window.delegate = self
        let content = NSHostingView(rootView: TrialWindow(controller: controller))
        content.sizingOptions = []
        window.contentView = content
        window.contentMinSize = NSSize(width: 580, height: 560)
        window.setContentSize(NSSize(width: 660, height: 600))
        window.center()
        self.window = window
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func windowWillClose(_ notification: Notification) {
        controller.stop()
    }

    func windowWillMiniaturize(_ notification: Notification) {
        controller.stop()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

let application = NSApplication.shared
let delegate = PreviewDelegate()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
