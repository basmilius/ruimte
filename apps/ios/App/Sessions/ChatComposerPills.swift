import RuimtePulsar
import RuimteShared
import SwiftUI
import UIKit

/// What the controls around the field ask it to open. The pickers stay with the field, since they fill its draft.
@MainActor @Observable final class ChatComposerSheets {
    var photos = false
    var camera = false
    var files = false
    /// The trigger of the context picker: `@`, `#`, `$` or `/`.
    var picker: String?
    var settings = false
    var queue = false
}

/// The row under the field: attach and mention, the queue, and how the next turn runs, one pill for each part. Each
/// setting is a menu that grows out of its pill.
struct ChatComposerPills: View {
    @Bindable var model: ChatModel
    let sheets: ChatComposerSheets
    @Binding var focused: Bool
    /// Moves the conversation to a model of another agent. Nil where the chat keeps its own.
    var switchAgent: ((ProviderInfo, ProviderModel) -> Void)?

    @Environment(\.movedOn) private var movedOn

    private var effort: ProviderSelectOption? { model.selectedModel?.selectOption("effort") }

    var body: some View {
        ScrollView(.horizontal) {
            // No GlassEffectContainer: since iOS 26.1 a menu inside one no longer morphs out of its label.
            HStack(spacing: 8) {
                addMenu
                if !model.queue.isEmpty { queuePill }
                Group {
                    modelMenu
                    if let effort { effortMenu(effort) }
                    permissionsMenu
                    if let accounts = model.accounts, accounts.hasChoice(model.provider), model.accountSwitchable {
                        accountMenu(accounts)
                    }
                }
                .disabled(!model.canConfigure)
            }
            .frame(minHeight: 44)
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .disabled(model.queueBusy)
    }

    private var addMenu: some View {
        Menu {
            if model.canAttach {
                ControlGroup {
                    Button(String(localized: "Photos"), lucideIcon: "image") { open { sheets.photos = true } }
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        Button(String(localized: "Camera"), lucideIcon: "camera") { open { sheets.camera = true } }
                    }
                    Button(String(localized: "File"), lucideIcon: "paperclip") { open { sheets.files = true } }
                }
            }
            Section {
                Button(String(localized: "Mention file"), lucideIcon: "at-sign") {
                    open { sheets.picker = "@" }
                }
                Button(String(localized: "Refer to view or node"), lucideIcon: "hash") {
                    open { sheets.picker = "#" }
                }
                Button(String(localized: "Use skill"), lucideIcon: "zap") { open { sheets.picker = "$" } }
                Button(String(localized: "Command"), lucideIcon: "square-slash") { open { sheets.picker = "/" } }
            }
            .disabled(!model.connected)
            ChatPromptMenus(model: model, stash: .shared) { focused = true }
        } label: {
            Image(lucide: "plus", size: 18).foregroundStyle(MobileStyle.text)
                .frame(width: 38, height: 38)
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .circle))
        .accessibilityLabel("Add context")
    }

    /// A message the agent did not get waits for the person, so it takes the place of the count.
    private var queuePill: some View {
        let undelivered = model.undelivered
        return Button {
            movedOn()
            focused = false
            sheets.queue = true
        } label: {
            HStack(spacing: 6) {
                Text("\(undelivered > 0 ? undelivered : model.queue.count)").font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18)
                    .background(MobileStyle.text.opacity(0.14), in: Capsule())
                Text(undelivered > 0 ? String(localized: "Not sent") : String(localized: "In queue"))
            }
            .modifier(ChatComposerPill())
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .capsule))
        .accessibilityLabel(
            undelivered > 0
                ? String(localized: "\(undelivered) messages not sent to the agent")
                : String(localized: "\(model.queue.count) messages in queue"))
    }

    private var modelMenu: some View {
        let slug = model.selectedSlug
        let name = slug.isEmpty ? String(localized: "Choose model") : ModelName.of(slug, in: model.models)
        let live = model.models.filter { !$0.legacy }
        let legacy = model.models.filter(\.legacy)
        let choice = Binding(get: { slug }, set: { if $0 != slug { movedOn.then(model.chooseModel)($0) } })
        return Menu {
            Picker("Model", selection: choice) { modelRows(live) }.pickerStyle(.inline)
            if !legacy.isEmpty {
                Menu {
                    Picker("Legacy models", selection: choice) { modelRows(legacy) }.pickerStyle(.inline)
                } label: {
                    Text("Legacy models")
                    if let current = legacy.first(where: { $0.slug == slug }) {
                        Text(current.name)
                    }
                }
            }
            if let switchAgent, !others.isEmpty {
                Section("Other agents") {
                    ForEach(others, id: \.kind) { agent in
                        Menu(agent.name) {
                            ForEach(agent.models.filter { !$0.legacy }, id: \.slug) { option in
                                Button(option.name, action: movedOn.then { switchAgent(agent, option) })
                            }
                        }
                    }
                }
            }
            Section {
                Button(String(localized: "Run settings"), lucideIcon: "settings") {
                    open { sheets.settings = true }
                }
            }
        } label: {
            HStack(spacing: 6) {
                Group {
                    if model.provider.isEmpty {
                        Image(lucide: "settings", size: 14)
                    } else {
                        ProviderMark(provider: model.provider, size: 14, tint: model.accountTint)
                    }
                }
                .foregroundStyle(model.accountTint ?? MobileStyle.muted)
                Text(ModelName.short(name, in: model.models)).lineLimit(1)
                Image(lucide: "chevron-down", size: 12).foregroundStyle(MobileStyle.muted)
            }
            .modifier(ChatComposerPill())
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .capsule))
        .accessibilityLabel("Model, \(name)")
        .accessibilityValue(model.accountChoice?.name(provider: usageProviderName(model.provider)) ?? "")
        .accessibilityAction(named: "Run settings") { open { sheets.settings = true } }
    }

    private var others: [ProviderInfo] {
        AgentCatalog.installedChats(model.providers).filter {
            $0.kind != model.provider && ChatTagSuggestions.signedIn(model.accounts, kind: $0.kind)
        }
    }

    private func modelRows(_ models: [ProviderModel]) -> some View {
        ForEach(Array(models.enumerated()), id: \.offset) { _, option in
            Text(option.name).tag(option.slug)
        }
    }

    private func effortMenu(_ option: ProviderSelectOption) -> some View {
        let current = model.selectedOption("effort") ?? option.defaultChoice
        let choices = option.choices
        let label = choices.first { $0.id == current }?.label ?? current
        return Menu {
            Picker(
                option.label,
                selection: Binding(
                    get: { current },
                    set: { if $0 != current { model.chooseOption("effort", value: .string($0)) } })
            ) {
                ForEach(Array(choices.enumerated()), id: \.offset) { _, choice in
                    Label {
                        Text(choice.label)
                        if let description = choice.description, !description.isEmpty { Text(description) }
                    } icon: {
                        EmptyView()
                    }
                    .tag(choice.id)
                }
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 6) {
                Image(lucide: "sliders-horizontal", size: 14).foregroundStyle(MobileStyle.muted)
                Text(label).lineLimit(1)
            }
            .modifier(ChatComposerPill())
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .capsule))
        .accessibilityLabel(option.label)
        .accessibilityValue(label)
    }

    private var permissionsMenu: some View {
        let mode = model.runtimeMode
        let full = mode == "full-access"
        return Menu {
            Picker(
                "Permissions", selection: Binding(get: { mode }, set: { if $0 != mode { model.chooseMode($0) } })
            ) {
                ForEach(ChatRuntimeMode.all, id: \.self) { value in
                    Label {
                        Text(ChatRuntimeMode.label(value))
                        Text(ChatRuntimeMode.hint(value))
                    } icon: {
                        Image(lucide: ChatRuntimeMode.icon(value), size: 16)
                    }
                    .tag(value)
                }
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 6) {
                Image(lucide: ChatRuntimeMode.icon(mode), size: 14)
                    .foregroundStyle(full ? MobileStyle.statusNeedsYou : MobileStyle.muted)
                Text(ChatRuntimeMode.short(mode)).lineLimit(1)
                    .foregroundStyle(full ? MobileStyle.statusNeedsYou : MobileStyle.text)
            }
            .modifier(ChatComposerPill())
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .capsule))
        .accessibilityLabel("Permissions")
        .accessibilityValue(ChatRuntimeMode.label(mode))
    }

    /// The account the chat starts under, shown only while it is still empty.
    private func accountMenu(_ accounts: ProviderAccountList) -> some View {
        let kind = model.provider
        let current = model.accountID
        let provider = usageProviderName(kind)
        let name = model.accountChoice?.name(provider: provider) ?? current
        return Menu {
            Picker(
                "Account",
                selection: Binding(get: { current }, set: { if $0 != current { model.chooseAccount($0) } })
            ) {
                ForEach(accounts.offered(kind, current: current)) { account in
                    Label {
                        Text(account.name(provider: provider))
                        if let window = ProviderAccountList.sessionWindow(model.limits, account: account.id) {
                            Text(ChatLimits.sessionLine(window))
                        }
                    } icon: {
                        EmptyView()
                    }
                    .tag(account.id)
                }
            }
            .pickerStyle(.inline)
        } label: {
            HStack(spacing: 6) {
                AccountDot(color: model.accountChoice?.color)
                Text(name).lineLimit(1)
            }
            .modifier(ChatComposerPill())
        }
        .buttonStyle(MobileGlassButtonStyle(shape: .capsule))
        .accessibilityLabel("Account")
        .accessibilityValue(name)
        .task(id: model.connected) { await model.readLimits() }
    }

    /// Lets the keyboard go before a picker comes up, so the two do not animate over each other.
    private func open(_ presentation: () -> Void) {
        movedOn()
        focused = false
        presentation()
    }
}

private struct ChatComposerPill: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.subheadline.weight(.medium)).foregroundStyle(MobileStyle.text)
            .padding(.horizontal, 13).frame(minHeight: 38)
    }
}
