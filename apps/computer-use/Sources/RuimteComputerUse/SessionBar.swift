import ComputerUseCore
import Phantom

/// The menu bar item and the hot keys, which every session shares: they come with the first and go with the last.
@MainActor
final class SessionBar {
    /// How often the person stopped every agent at once, so a daemon can tell the ones that had no session yet.
    private(set) var stops = 0
    private var sessions: [(overlay: Overlay, content: StatusMenu.Content)] = []
    private let menu = StatusMenu()
    private lazy var hotkeys = Hotkeys { [weak self] action in
        switch action {
        case .togglePause:
            self?.togglePauseAll()
        case .stop:
            self?.stopAll()
        }
    }

    init() {
        menu.onTogglePause = { [weak self] id in
            if let id {
                self?.overlay(id)?.togglePause()
            } else {
                self?.togglePauseAll()
            }
        }
        menu.onTakeOver = { [weak self] id in
            self?.overlay(id)?.takeOver()
        }
        menu.onStop = { [weak self] id in
            if let id {
                self?.overlay(id)?.stop()
            } else {
                self?.stopAll()
            }
        }
    }

    func show(_ content: StatusMenu.Content, of overlay: Overlay, config: OverlayConfig) {
        if sessions.isEmpty {
            hotkeys.register()
        }
        if let index = sessions.firstIndex(where: { $0.overlay === overlay }) {
            sessions[index].content = content
        } else {
            sessions.append((overlay, content))
        }
        update(config)
    }

    func remove(_ overlay: Overlay, config: OverlayConfig) {
        sessions.removeAll { $0.overlay === overlay }
        if sessions.isEmpty {
            hotkeys.unregister()
        }
        update(config)
    }

    private func update(_ config: OverlayConfig) {
        guard !sessions.isEmpty else {
            menu.hide()
            return
        }
        // With one agent there is nobody to tell it from.
        for (session, name) in zip(sessions, AgentTag.names(of: sessions.map(\.content.tag), unnamed: config.agent)) {
            session.overlay.wear(sessions.count > 1 ? name : nil)
        }
        let keys = hotkeys.registered
        menu.show(sessions.map(\.content), keys: StatusMenu.Keys(pause: keys.contains(.togglePause), stop: keys.contains(.stop)), config: config)
    }

    private func overlay(_ id: String) -> Overlay? {
        sessions.first { $0.content.id == id }?.overlay
    }

    /// Pauses whoever still works; only once nobody does, the same key lets them all go on.
    private func togglePauseAll() {
        let overlays = sessions.map(\.overlay)
        let working = overlays.filter { $0.control.mode == .running }
        for overlay in working.isEmpty ? overlays : working {
            overlay.togglePause()
        }
    }

    func stopAll() {
        stops += 1
        for overlay in sessions.map(\.overlay) {
            overlay.stop()
        }
    }
}
