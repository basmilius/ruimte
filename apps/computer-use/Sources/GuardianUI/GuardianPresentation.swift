import AppKit
import ComputerUseCore
import SwiftUI

public struct GuardianStatus: Equatable {
    public let dutch: Bool
    public let step: String
    public let elapsed: String
    public let paused: Bool
    public let waiting: Bool

    public init(dutch: Bool, step: String, elapsed: String, paused: Bool, waiting: Bool) {
        self.dutch = dutch
        self.step = step
        self.elapsed = elapsed
        self.paused = paused
        self.waiting = waiting
    }
}

private final class DisplayPanel: NSPanel {
    // The test window has to keep its key window for the sample field's AX binding.
    var acceptsKeys = false
    override var canBecomeKey: Bool { acceptsKeys }

    // Cover the full screen even while AppKit is restoring the menu bar after tracking.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        frameRect
    }
}

private struct DisplayView: View {
    @ObservedObject var presentation: GuardianPresentation
    let screen: NSScreen

    var body: some View {
        let status = presentation.status
        GuardianScreen(screen: screen, dutch: status.dutch, step: status.step, elapsed: status.elapsed,
                       paused: status.paused, waiting: status.waiting, fullScreen: true,
                       takeOver: { presentation.action(.takeOver) },
                       stop: { presentation.action(.stop) },
                       togglePause: { presentation.action(.togglePause) })
    }
}

/// macOS retains its shortcuts, user switch and lock screen.
@MainActor
public final class GuardianPresentation: ObservableObject {
    public enum Action { case togglePause, takeOver, stop, lostFocus, interrupted }

    @Published fileprivate var status: GuardianStatus
    fileprivate let action: (Action) -> Void
    private var panels: [DisplayPanel] = []
    private var options: NSApplication.PresentationOptions?
    private var observers: [(NotificationCenter, NSObjectProtocol)] = []
    private var monitor: Any?
    private var previousApp: NSRunningApplication?
    private var toast: NSPanel?
    private var dismissToast: Task<Void, Never>?

    public init(status: GuardianStatus, action: @escaping (Action) -> Void) {
        self.status = status
        self.action = action
    }

    public var visible: Bool { options != nil }

    public func update(_ status: GuardianStatus) {
        if self.status != status {
            self.status = status
        }
    }

    public func show(keepKeyWindow: Bool) {
        let screens = NSScreen.screens
        guard !visible, !screens.isEmpty else { return }
        hideToast()
        // AppKit can synchronously interrupt setup when activation or Dock visibility changes.
        options = NSApp.presentationOptions
        observeInterruptions(screens: screens)
        if !keepKeyWindow {
            previousApp = NSWorkspace.shared.frontmostApplication
            NSApp.activate()
            guard visible else { return }
        }
        NSApp.presentationOptions = [.hideDock, .hideMenuBar]
        guard visible else { return }
        for screen in screens {
            let style: NSWindow.StyleMask = keepKeyWindow ? [.borderless, .nonactivatingPanel] : [.borderless]
            let panel = DisplayPanel(contentRect: screen.frame, styleMask: style, backing: .buffered, defer: false)
            panel.acceptsKeys = !keepKeyWindow
            // An accessory app can leave the previous app's menu and status items visible.
            panel.level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 1)
            panel.hidesOnDeactivate = true
            panel.hasShadow = false
            panel.collectionBehavior = [.fullScreenAuxiliary, .stationary, .ignoresCycle]
            let content = NSHostingView(rootView: DisplayView(presentation: self, screen: screen))
            content.sizingOptions = []
            content.safeAreaRegions = []
            panel.contentView = content
            panel.setFrame(screen.frame, display: true)
            guard visible else { return }
            panels.append(panel)
            panel.orderFront(nil)
            guard visible else {
                panel.orderOut(nil)
                return
            }
        }
        if !keepKeyWindow {
            panels.first?.makeKey()
            guard visible else { return }
            // Activation can be declined without a didResignActive notification.
            Task { [weak self, weak first = panels.first] in
                try? await Task.sleep(for: .milliseconds(500))
                guard let self, let first, self.panels.first === first else { return }
                if !NSApp.isActive || !self.panels.contains(where: { $0.isKeyWindow }) {
                    self.action(.interrupted)
                }
            }
        }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.visible else { return event }
            let flags = event.modifierFlags.intersection([.option, .control, .command, .shift])
            switch (event.keyCode, flags) {
            case (36, []), (76, []):
                self.action(.takeOver)
            case (53, []), (53, .option):
                self.action(.stop)
            case (49, .option):
                if !event.isARepeat { self.action(.togglePause) }
            default:
                return event
            }
            return nil
        }
    }

    private func observeInterruptions(screens: [NSScreen]) {
        let displays = screens.map(Display.init)
        let workspace = NSWorkspace.shared.notificationCenter
        let events: [(NotificationCenter, Notification.Name)] = [
            (workspace, NSWorkspace.activeSpaceDidChangeNotification),
            (workspace, NSWorkspace.willSleepNotification),
            (workspace, NSWorkspace.screensDidSleepNotification),
            (.default, NSApplication.didResignActiveNotification),
            (.default, NSApplication.didChangeScreenParametersNotification)
        ]
        for (center, name) in events {
            let observer = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.visible else { return }
                    if name == NSApplication.didResignActiveNotification {
                        // NSWorkspace can still name us during AppKit's notification.
                        Task { [weak self, weak first = self.panels.first] in
                            guard let self, let first, self.panels.first === first else { return }
                            self.action(.lostFocus)
                        }
                        return
                    }
                    // Compare the original displays even when the first panel is still opening.
                    if name == NSApplication.didChangeScreenParametersNotification,
                       displays == NSScreen.screens.map(Display.init),
                       self.panels.allSatisfy({ $0.frame == $0.screen?.frame }) {
                        return
                    }
                    self.action(.interrupted)
                }
            }
            observers.append((center, observer))
        }
    }

    private struct Display: Equatable {
        let id: CGDirectDisplayID?
        let frame: NSRect
        let scale: CGFloat

        @MainActor init(_ screen: NSScreen) {
            id = screen.cgDirectDisplayID
            frame = screen.frame
            scale = screen.backingScaleFactor
        }
    }

    public func dismiss(_ reason: Action? = nil, restoreFocus: Bool = false) {
        guard let options else { return }
        self.options = nil
        for (center, observer) in observers {
            center.removeObserver(observer)
        }
        observers.removeAll()
        if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
        let closing = panels
        panels.removeAll()
        NSApp.presentationOptions = options
        let confirm = reason == .takeOver || reason == .stop
        if confirm && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.32
                context.timingFunction = CAMediaTimingFunction(controlPoints: 0.32, 0.72, 0, 1)
                for panel in closing { panel.animator().alphaValue = 0 }
            } completionHandler: {
                MainActor.assumeIsolated {
                    for panel in closing { panel.orderOut(nil) }
                }
            }
        } else {
            for panel in closing { panel.orderOut(nil) }
        }
        if restoreFocus, NSApp.isActive, let previousApp, !previousApp.isTerminated {
            previousApp.activate()
        }
        previousApp = nil
        if confirm { showToast(stopped: reason == .stop) }
    }

    private func showToast(stopped: Bool) {
        guard let screen = NSScreen.main else { return }
        let frame = NSRect(x: screen.frame.midX - 160, y: screen.frame.maxY - screen.safeAreaInsets.top - 72, width: 320, height: 40)
        let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.ignoresMouseEvents = true
        panel.level = .floating
        panel.contentView = NSHostingView(rootView: GuardianToast(dutch: status.dutch, stopped: stopped))
        panel.orderFrontRegardless()
        toast = panel
        dismissToast = Task {
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { hideToast() }
        }
    }

    private func hideToast() {
        dismissToast?.cancel()
        dismissToast = nil
        toast?.orderOut(nil)
        toast = nil
    }
}
