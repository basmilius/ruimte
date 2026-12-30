import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// What the menu bar works on: the iPad window in front.
@MainActor struct PadCommandTarget {
    let router: PadRouter
    let waiting: () -> [String]
    let settings: () -> Void
    var movedOn = MovedOnAction()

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

    /// ⌘K clears the terminal that has the keyboard, as on the desktop, and goes to the field of the sidebar anywhere else.
    func search() {
        if TerminalContainer.clearFocused() { return }
        movedOn()
        router.search()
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
            button("Settings", .settings) { $0.settings() }
        }
        CommandGroup(after: .newItem) {
            button("New chat", .newChat, leads: true) { $0.router.newChat = true }
            Button("Open in new window") {
                if let place = router?.place { openWindow(value: NewWindow(place: place)) }
            }
            .disabled(router?.place == nil)
        }
        CommandGroup(replacing: .sidebar) {
            button(router?.sidebarShown == true ? "Hide sidebar" : "Show sidebar", .sidebar) {
                $0.router.toggleSidebar()
            }
            Divider()
            button("Files", .files, enabled: router?.offersFilesAndGit == true, leads: true) {
                $0.router.toggle(.files)
            }
            button("Git", .git, enabled: router?.offersFilesAndGit == true, leads: true) { $0.router.toggle(.git) }
        }
        CommandMenu("Go") {
            button("Search", .search) { $0.search() }
            button("Home", .home, leads: true) { $0.router.detail = .now }
            button("Needs you", .needsYou, leads: true) { $0.router.showNeedsYou(waiting: $0.waiting()) }
            Divider()
            button("Previous view", .previousView, enabled: router?.canStep == true, leads: true) { $0.router.step(-1) }
            button("Next view", .nextView, enabled: router?.canStep == true, leads: true) { $0.router.step(1) }
            Divider()
            button("Stop turn", .stopTurn, enabled: target?.runningChat != nil) { $0.stopTurn() }
        }
    }

    /// `leads` marks the commands that take the window somewhere else.
    private func button(
        _ title: LocalizedStringKey, _ key: PadKey, enabled: Bool = true, leads: Bool = false,
        action: @escaping (PadCommandTarget) -> Void
    ) -> some View {
        Button(title) {
            guard let target else { return }
            if leads { target.movedOn() }
            action(target)
        }
        .keyboardShortcut(key.shortcut)
        .disabled(target == nil || !enabled)
    }
}

/// The keys of the iPad's own commands.
enum PadKey: CaseIterable {
    case search, newChat, settings, sidebar, previousView, nextView, needsYou, home
    // The desktop has no key for these.
    case files, git, stopTurn

    var shortcut: KeyboardShortcut {
        switch self {
        case .search: KeyboardShortcut("k", modifiers: .command)
        case .newChat: KeyboardShortcut("n", modifiers: [.command, .option])
        case .settings: KeyboardShortcut(",", modifiers: .command)
        case .sidebar: KeyboardShortcut("b", modifiers: .command)
        case .previousView: KeyboardShortcut("[", modifiers: [.command, .shift])
        case .nextView: KeyboardShortcut("]", modifiers: [.command, .shift])
        case .needsYou: KeyboardShortcut("p", modifiers: [.command, .option, .shift])
        case .home: KeyboardShortcut("o", modifiers: [.command, .option])
        case .files: KeyboardShortcut("e", modifiers: [.command, .shift])
        case .git: KeyboardShortcut("g", modifiers: [.command, .shift])
        case .stopTurn: KeyboardShortcut(".", modifiers: .command)
        }
    }
}
