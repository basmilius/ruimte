import AppIntents

/// What Siri, Spotlight and the Action button offer without setting anything up.
///
/// No intent approves or answers what an agent asks, and none reaches a terminal: a person has to see what they allow.
struct RuimteShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartVoiceIntent(),
            phrases: ["Start Voice in \(.applicationName)", "Talk to \(.applicationName)"],
            shortTitle: "Start Voice", systemImageName: "mic")
        AppShortcut(
            intent: NewChatIntent(),
            phrases: ["New chat in \(.applicationName)", "Start a chat in \(.applicationName)"],
            shortTitle: "New Chat", systemImageName: "plus.message")
        AppShortcut(
            intent: OpenNeedsYouIntent(),
            phrases: ["What needs me in \(.applicationName)", "Open Needs You in \(.applicationName)"],
            shortTitle: "Needs You", systemImageName: "bell.badge")
        AppShortcut(
            intent: OpenProjectIntent(),
            phrases: ["Open \(\.$project) in \(.applicationName)", "Open a project in \(.applicationName)"],
            shortTitle: "Open Project", systemImageName: "folder")
        AppShortcut(
            intent: SendToChatIntent(),
            phrases: ["Send a message in \(.applicationName)", "Send to a chat in \(.applicationName)"],
            shortTitle: "Send to Chat", systemImageName: "paperplane")
    }
}
