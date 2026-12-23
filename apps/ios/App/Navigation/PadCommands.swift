import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// What the menu bar works on: the iPad window in front.
@MainActor struct PadCommandTarget {
    let router: PadRouter
    let now: NowModel
    let settings: () -> Void

    /// The chat in the content whose turn runs.
    var runningChat: (id: String, workspace: MobileWorkspace)? {
        guard router.detail == .project, let id = router.shownID, let workspace = router.project?.workspace,
            workspace.item(id)?.kind == "chat", workspace.session.attention.statuses[id] == .running
        else { return nil }
        return (id, workspace)
    }

    func stopTurn() {
        guard let (id, workspace) = runningChat else { return }
        Task {
            do {
                _ = try await workspace.client.request(.chatCancel, payload: .object(["chatId": .string(id)]))
            } catch {
                workspace.problem = error.localizedDescription
            }
        }
    }

    /// ⌘K clears the terminal that has the keyboard, as on the desktop, and opens the palette anywhere else.
    func search() {
        if TerminalContainer.clearFocused() { return }
        router.palette = true
    }
}

extension FocusedValues {
    @Entry var padCommands: PadCommandTarget?
}

/// The iPad's menu bar, with the desktop's key where the desktop has one.
struct PadCommands: Commands {
    @FocusedValue(\.padCommands) private var target
    @Environment(\.openWindow) private var openWindow

    private var router: PadRouter? { target?.router }

    var body: some Commands {
        CommandGroup(replacing: .appSettings) {
            button("Settings", PadKeys.settings) { $0.settings() }
        }
        CommandGroup(after: .newItem) {
            button("New chat", PadKeys.newChat) { $0.router.startNewChat() }
            Button("Open in new window") {
                if let place = router?.place { openWindow(value: NewWindow(place: place)) }
            }
            .disabled(router?.place == nil)
        }
        CommandGroup(replacing: .sidebar) {
            button(router?.sidebarShown == true ? "Hide sidebar" : "Show sidebar", PadKeys.sidebar) {
                $0.router.toggleSidebar()
            }
            Divider()
            button("Files", PadKeys.files, enabled: router?.offersFilesAndGit == true) { $0.router.toggle(.files) }
            button("Git", PadKeys.git, enabled: router?.offersFilesAndGit == true) { $0.router.toggle(.git) }
        }
        CommandMenu("Go") {
            button("Search", PadKeys.search) { $0.search() }
            button("Inbox", PadKeys.inbox) { $0.router.detail = .now }
            button("Needs you", PadKeys.needsYou) { target in
                target.router.showNeedsYou(waiting: target.now.board.needsYou.map(\.target.itemID))
            }
            Divider()
            button("Previous view", PadKeys.previousView, enabled: router?.canStep == true) { $0.router.step(-1) }
            button("Next view", PadKeys.nextView, enabled: router?.canStep == true) { $0.router.step(1) }
            Divider()
            button("Stop turn", PadKeys.stopTurn, enabled: target?.runningChat != nil) { $0.stopTurn() }
        }
    }

    private func button(
        _ title: LocalizedStringKey, _ shortcut: KeyboardShortcut, enabled: Bool = true,
        action: @escaping (PadCommandTarget) -> Void
    ) -> some View {
        Button(title) { target.map(action) }
            .keyboardShortcut(shortcut)
            .disabled(target == nil || !enabled)
    }
}

/// The keys of the iPad's own commands, which the palette names beside them.
enum PadKeys {
    static let search = KeyboardShortcut("k", modifiers: .command)
    static let newChat = KeyboardShortcut("n", modifiers: [.command, .option])
    static let settings = KeyboardShortcut(",", modifiers: .command)
    static let sidebar = KeyboardShortcut("b", modifiers: .command)
    static let previousView = KeyboardShortcut("[", modifiers: [.command, .shift])
    static let nextView = KeyboardShortcut("]", modifiers: [.command, .shift])
    static let needsYou = KeyboardShortcut("p", modifiers: [.command, .option, .shift])
    // The desktop has no key for these.
    static let inbox = KeyboardShortcut("i", modifiers: [.command, .shift])
    static let files = KeyboardShortcut("e", modifiers: [.command, .shift])
    static let git = KeyboardShortcut("g", modifiers: [.command, .shift])
    static let stopTurn = KeyboardShortcut(".", modifiers: .command)

    static let all = [
        search, newChat, settings, sidebar, previousView, nextView, needsYou, inbox, files, git, stopTurn,
    ]

    static func shortcut(for action: PaletteCommand.Action) -> String? {
        guard MobileDevice.isPad else { return nil }
        switch action {
        case .newChat: return "⌥⌘N"
        case .settings: return "⌘,"
        default: return nil
        }
    }
}
