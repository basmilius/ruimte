import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A project's choice of accounts: the one a new chat starts on per CLI, and the ones it never offers. One person's,
/// kept in the private file and changed only with `project.setAccounts`.
@MainActor @Observable
final class ProjectAccountsModel {
    let workspace: MobileWorkspace
    let catalog: NewChatModel
    var problem: String?

    init(workspace: MobileWorkspace) {
        self.workspace = workspace
        catalog = NewChatModel(client: workspace.client, machineID: workspace.session.machine.id)
    }

    /// The machine sends the changed project to every client before it answers the one that asked, so this holds a
    /// save by the time it returns.
    private var accounts: JSONValue? { workspace.document["accounts"] }
    /// The accounts of the CLIs installed on the machine, since every CLI has a default account, installed or not. One
    /// the project already says something about stays, so the choice can be undone.
    var entries: [ProviderAccountEntry] {
        let installed = Set((catalog.providers ?? []).filter(\.installed).map(\.kind))
        return (catalog.accounts?.entries ?? []).filter {
            installed.contains($0.kind) || defaultAccount($0.kind) != nil || !off($0.kind).isEmpty
        }
    }

    func defaultAccount(_ kind: String) -> String? { accounts?[kind]?["default"]?.stringValue }
    func off(_ kind: String) -> [String] { accounts?[kind]?.list("off").compactMap(\.stringValue) ?? [] }

    /// The account the project starts on, the first CLI that names one.
    var chosen: ProviderAccountEntry? {
        entries.first { defaultAccount($0.kind) == $0.id }
    }

    var allowed: [ProviderAccountEntry] { entries.filter { !off($0.kind).contains($0.id) } }

    func setDefault(_ entry: ProviderAccountEntry?) async {
        let others = Set(entries.map(\.kind)).filter { $0 != entry?.kind && defaultAccount($0) != nil }
        for kind in others {
            guard await save(kind: kind, default: nil, off: off(kind)) else { return }
        }
        if let entry {
            await save(kind: entry.kind, default: entry.id, off: off(entry.kind).filter { $0 != entry.id })
        }
    }

    func toggle(_ entry: ProviderAccountEntry) async {
        var off = off(entry.kind)
        if let index = off.firstIndex(of: entry.id) { off.remove(at: index) } else { off.append(entry.id) }
        let fallback = defaultAccount(entry.kind).flatMap { off.contains($0) ? nil : $0 }
        await save(kind: entry.kind, default: fallback, off: off)
    }

    @discardableResult private func save(kind: String, default chosen: String?, off: [String]) async -> Bool {
        var seen: [String: JSONValue] = [:]
        if let current = defaultAccount(kind) { seen["default"] = .string(current) }
        if !self.off(kind).isEmpty { seen["off"] = .array(self.off(kind).map { .string($0) }) }
        let payload: JSONValue = .object([
            "projectId": .string(workspace.projectID), "kind": .string(kind),
            "default": chosen.map { .string($0) } ?? .null, "off": .array(off.map { .string($0) }),
            "seen": .object(seen),
        ])
        do {
            _ = try await workspace.client.request(.projectSetAccounts, payload: payload)
            problem = nil
            return true
        } catch {
            problem = error.localizedDescription
            return false
        }
    }

    func subtitle(_ entry: ProviderAccountEntry) -> String {
        let plan = ProviderAccountList.limitsEntry(catalog.limits, account: entry.id)?.plan?.capitalized
        return [AgentDirectory.shared.name(entry.kind), plan].compactMap { $0 }.joined(separator: " · ")
    }

    func name(_ entry: ProviderAccountEntry) -> String {
        entry.name(provider: AgentDirectory.shared.name(entry.kind))
    }
}

/// The accounts as Chat with lists them: Automatic first for a choice of one, then every account with its provider's
/// mark in its color, its name, and the provider with its plan under it. With `checks`, each account a box instead.
struct ProjectAccountList: View {
    let model: ProjectAccountsModel
    var checks = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        PageList {
            if !checks {
                PageGroup {
                    Button {
                        Task { await model.setDefault(nil) }
                        dismiss()
                    } label: {
                        PageRow(
                            title: String(localized: "Automatic"),
                            subtitle: String(localized: "Follows the project, then the machine")
                        ) {
                            PageGlyph(icon: "sparkles")
                        } trailing: {
                            if model.chosen == nil { check }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            if model.catalog.accounts == nil {
                MobileLoadingRow(String(localized: "Looking for accounts")).pageListLoose()
            }
            PageGroup(checks ? nil : String(localized: "Accounts")) {
                ForEach(model.entries, id: \.id) { entry in
                    let on = checks ? !model.off(entry.kind).contains(entry.id) : model.chosen?.id == entry.id
                    Button {
                        Task {
                            if checks { await model.toggle(entry) } else { await model.setDefault(entry) }
                        }
                        if !checks { dismiss() }
                    } label: {
                        PageRow(title: model.name(entry), subtitle: model.subtitle(entry)) {
                            ProviderMark(provider: entry.kind, accountColor: entry.color)
                        } trailing: {
                            if on { check }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            if let problem = model.problem {
                PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
            }
        }
        .navigationTitle(checks ? String(localized: "Allowed accounts") : String(localized: "Chat with"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var check: some View {
        LucideIcon(name: "check", size: 16).foregroundStyle(MobileStyle.text)
    }
}

/// Chat with and Allowed accounts in a project's settings.
struct ProjectAccountRows: View {
    let workspace: MobileWorkspace
    @State private var model: ProjectAccountsModel

    init(workspace: MobileWorkspace) {
        self.workspace = workspace
        _model = State(initialValue: ProjectAccountsModel(workspace: workspace))
    }

    var body: some View {
        Section {
            NavigationLink {
                ProjectAccountList(model: model)
            } label: {
                LabeledContent {
                    if let chosen = model.chosen {
                        HStack(spacing: 6) {
                            ProviderMark(provider: chosen.kind, accountColor: chosen.color, size: 16)
                            Text(verbatim: model.name(chosen))
                        }
                    } else {
                        Text("Automatic")
                    }
                } label: {
                    Text("Chat with")
                }
            }
            NavigationLink {
                ProjectAccountList(model: model, checks: true)
            } label: {
                LabeledContent {
                    Text(verbatim: model.allowed.map(model.name).formatted(.list(type: .and))).lineLimit(1)
                } label: {
                    Text("Allowed accounts")
                }
            }
            // A choice in Chat with closes that page before the machine answers.
            if let problem = model.problem { Text(problem).foregroundStyle(MobileStyle.statusError) }
        } header: {
            MobileSectionTitle("Agents")
        }
        .task(id: workspace.session.generation) {
            guard workspace.session.connected else { return }
            await model.catalog.load()
        }
    }
}
