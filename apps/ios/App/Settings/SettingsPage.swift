import RuimtePulsar
import SwiftUI
import UIKit

/// Settings, a sheet behind the avatar, a form sheet on an iPad. It holds what counts for this
/// device: the account, the app itself, its chats and support. What belongs to one machine stands on that machine's
/// page. The sheet is opaque, since it is content and not a control.
struct MobileSettings: View {
    let runtime: AppRuntime
    let projects: UnifiedProjects
    @Environment(\.dismiss) private var dismiss
    @AppStorage(Settings.appearance) private var appearance
    @AppStorage(Settings.terminalFontSize) private var fontSize
    @AppStorage(Settings.diffLayout) private var diffLayout
    @AppStorage(Settings.chatStreaming) private var streaming
    @AppStorage(ChatToolCallsSetting.key) private var hidesToolCalls = false

    var body: some View {
        NavigationStack { content }
            .onAppear { AppUsage.screen(.screenSettings) }
    }

    private var content: some View {
        PageList {
            NavigationLink {
                AccountSettingsPage(runtime: runtime, closeSettings: { dismiss() })
            } label: {
                AccountCard(runtime: runtime)
            }
            .navigationLinkIndicatorVisibility(.hidden)
            .pageListLoose()
            .accessibilityIdentifier("settings.account")
            app
            chats
            support
        }
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                CloseButton { dismiss() }
            }
        }
    }

    private var app: some View {
        PageGroup(String(localized: "App")) {
            SettingMenu(
                title: String(localized: "Appearance"), options: AppAppearance.allCases, label: { $0.label },
                selection: $appearance
            ) { PageGlyph(icon: "sun") }
            SettingLink(
                title: String(localized: "Notifications and sounds"),
                value: runtime.notifications.enabled
                    ? String(localized: "On", comment: "Notifications are turned on")
                    : String(localized: "Off", comment: "Notifications are turned off")
            ) {
                NotificationsSettingsPage(
                    runtime: runtime, coordinator: runtime.notifications, projects: projects)
            } leading: {
                PageGlyph(icon: "bell")
            }
            if runtime.voice.declaresMicrophone {
                SettingLink(title: String(localized: "Voice")) {
                    VoiceSettingsPage(runtime: runtime)
                } leading: {
                    PageGlyph(icon: "mic")
                }
                .accessibilityIdentifier("settings.voice")
            }
            SettingLink(
                title: String(localized: "Files and Git"),
                value: MobileDevice.isPad
                    ? diffLayout == "split" ? String(localized: "Split") : String(localized: "Stacked") : nil
            ) {
                FilesAndGitSettingsPage()
            } leading: {
                PageGlyph(icon: "git-compare")
            }
            .accessibilityIdentifier("settings.filesAndGit")
            PageRow(title: String(localized: "Terminal font size")) {
                PageGlyph(icon: "square-terminal")
            } trailing: {
                Text(verbatim: "\(Int(fontSize))").monospacedDigit().accessibilityHidden(true)
                Stepper(String(localized: "Terminal font size"), value: $fontSize, in: 10...26).labelsHidden()
                    .accessibilityValue(Text(verbatim: "\(Int(fontSize))"))
            }
        }
    }

    private var chats: some View {
        PageGroup(String(localized: "Chats")) {
            SettingLink(title: String(localized: "New chats")) {
                NewChatsPage(runtime: runtime)
            } leading: {
                PageGlyph(icon: "message-square-plus")
            }
            .accessibilityIdentifier("settings.newChats")
            // The setting hides; the row asks whether to show, so on means more, as on the desktop.
            SettingToggle(
                title: String(localized: "Show what an agent reads and runs"), icon: "eye",
                isOn: Binding(get: { !hidesToolCalls }, set: { hidesToolCalls = !$0 })
            )
            .accessibilityIdentifier("settings.showToolCalls")
            SettingMenu(
                title: String(localized: "Show replies"), options: ChatStreamingMode.allCases, label: { $0.label },
                selection: $streaming
            ) { PageGlyph(icon: "text-cursor") }
            .accessibilityIdentifier("settings.showReplies")
        }
    }

    private var support: some View {
        PageGroup(String(localized: "Support")) {
            SettingLink(title: String(localized: "Connection diagnostics")) {
                ConnectionScreen(runtime: runtime)
            } leading: {
                PageGlyph(icon: "wifi")
            }
            SettingLink(title: String(localized: "About"), value: AppVersion.marketing) {
                AboutPage()
            } leading: {
                PageGlyph(icon: "info")
            }
            .accessibilityIdentifier("settings.about")
            #if DEBUG
                SettingLink(title: "Watch timings") {
                    WatchTimingPage()
                } leading: {
                    PageGlyph(icon: "timer")
                }
            #endif
        }
    }
}

/// The account on top of Settings: its picture or initial, its name and how it signed in, and how many machines this
/// phone reaches.
private struct AccountCard: View {
    let runtime: AppRuntime

    var body: some View {
        HStack(spacing: 12) {
            AccountPicture(account: runtime.account, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(AccountAvatar.title(of: runtime.account))
                    .font(.body.weight(.semibold)).lineLimit(1)
                Text(subtitle).font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            PageChevron()
        }
        .padding(.horizontal, PageMetrics.margin)
        .frame(minHeight: 78)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        let machines = runtime.machines.count
        guard let account = runtime.account else { return String(localized: "Sign in to reach your machines.") }
        return String(
            localized: "Signed in with \(AccountSettingsPage.providerName(account.provider)) · \(machines) machines",
            comment: "%@ is the sign-in provider, GitHub or Apple")
    }
}

struct AccountPicture: View {
    let account: Account?
    let size: CGFloat

    var body: some View {
        Group {
            if let picture = AccountPictures.shared.picture(for: account) {
                Image(uiImage: picture).resizable().scaledToFill()
            } else if let initial = AccountAvatar.initial(of: AccountAvatar.name(of: account)) {
                Text(initial).font(.system(size: size * 0.4, weight: .semibold)).foregroundStyle(MobileStyle.text)
            } else {
                Image(lucide: "user", size: size * 0.5).foregroundStyle(MobileStyle.muted)
            }
        }
        .frame(width: size, height: size)
        .background(MobileStyle.active, in: .circle)
        .clipShape(.circle)
        .accessibilityHidden(true)
        .task(id: account?.id) { await AccountPictures.shared.load(for: account) }
    }
}
