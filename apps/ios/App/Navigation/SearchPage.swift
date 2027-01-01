import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Search, as the iPhone's Search tab and in the iPad's sidebar. Its field is the tab bar's or the sidebar's, so this page
/// only lists. Without text it offers what waits and works, a few actions and what was opened from here before; with
/// text it finds views, files, actions and messages over every machine.
struct SearchPage: View {
    let now: NowModel
    let projects: UnifiedProjects
    let runtime: AppRuntime
    let navigator: any PaletteNavigator
    @Binding var query: String
    /// The view beside the results, whose row is marked.
    var shownID: String?
    /// Goes up with every Return in the iPad's field, which opens the first result for a person at a keyboard.
    var returns = 0
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var files = PaletteFiles()
    @State private var messages = SearchMessages()
    @State private var recents = SearchRecents.load()
    @State private var newChat: NewChatTarget?
    @State private var usage: NewChatTarget?
    @AppStorage(Settings.appearance) private var appearance
    @Environment(\.openMobileWorkspace) private var openWorkspace
    @Environment(\.movedOn) private var movedOn

    private var typed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        list(groups).navigationTitle("Search")
    }

    private var groups: [PaletteItemGroup] {
        let commands = PaletteCommands.all(projects: projects.open, machines: runtime.machines, appearance: appearance)
        return (typed.isEmpty ? suggestions(commands) : results(commands)).filter { !$0.items.isEmpty }
    }

    private func list(_ groups: [PaletteItemGroup]) -> some View {
        let typed = typed
        return PageList {
            ForEach(groups) { group in
                PageGroup(group.title) {
                    ForEach(group.items) { item in row(item).id(item.id) }
                }
            }
            if searching {
                MobileLoadingRow(String(localized: "Searching…")).pageListLoose()
            } else if !failures.isEmpty {
                PageNote(
                    text: String(
                        localized: "Could not search all of \(failures.formatted(.list(type: .and))).",
                        comment: "One or more project names")
                )
                .foregroundStyle(MobileStyle.statusError)
            } else if groups.isEmpty && !typed.isEmpty {
                ContentUnavailableView.search(for: typed).pageListLoose()
            }
        }
        .task(id: typed) {
            files.invalidate(typed)
            messages.invalidate(typed)
            if typed.count >= PaletteFiles.shortest {
                do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
            }
            async let found: Void = files.search(typed, projects: projects.open) { runtime.session(for: $0).rpc }
            async let said: Void = messages.search(typed, projects: projects.open) { runtime.session(for: $0).rpc }
            _ = await (found, said)
        }
        .onSubmit(of: .search) {
            recents = SearchRecents.add(.query(typed), to: recents)
        }
        .onChange(of: returns) { _, _ in
            if !typed.isEmpty, let first = groups.first?.items.first { open(first) }
        }
        .mobileSheet(item: $newChat) { target in
            if let session = runtime.session(machineID: target.machineID) {
                NewChatSheet(session: session) { place in
                    openWorkspace(MobileWorkspace(session: session, projectID: place.projectID), view: place.viewID)
                }
            }
        }
        .mobileSheet(item: $usage) { target in
            if let session = runtime.session(machineID: target.machineID) {
                ClosablePage(isPresented: $usage.isPresent()) { MachineUsagePage(client: session.rpc) }
            }
        }
        .onAppear { AppUsage.screen(.screenSearch) }
    }

    private func suggestions(_ commands: [PaletteCommand]) -> [PaletteItemGroup] {
        let board = now.board
        let waiting = board.needsYou.filter { !$0.target.isLaunch }.prefix(3).map { entry in
            PaletteItem.view(entry, detail: String(localized: "\(entry.projectName) · needs you"), tone: .waiting)
        }
        let working = board.atWork.prefix(3).map { entry in
            PaletteItem.view(
                entry, detail: String(localized: "\(entry.projectName) · working"),
                tone: ProjectOverview.tone(entry))
        }
        return [
            PaletteItemGroup(title: String(localized: "Suggestions"), items: waiting + working),
            PaletteItemGroup(
                title: String(localized: "Actions"), items: PaletteCommands.actions(commands).map(PaletteItem.command)),
            PaletteItemGroup(title: String(localized: "Recent"), items: recents.map(PaletteItem.recent)),
        ]
    }

    private func results(_ commands: [PaletteCommand]) -> [PaletteItemGroup] {
        let typed = typed
        let views = PaletteRanking.rank(
            now.entries.filter { $0.designID == nil }, query: typed, text: \.title, extra: \.projectName
        )
        .prefix(8).map { entry in
            PaletteItem.view(
                entry, detail: "\(entry.projectName) · \(ProjectKinds.label(entry.kind))", tone: nil)
        }
        let found = PaletteRanking.rank(
            projects.open + projects.recent, query: typed, text: { $0.summary.name }, extra: { $0.machine.name }
        ).prefix(4).map(PaletteItem.project)
        let matching = PaletteRanking.rank(commands, query: typed, text: \.title).prefix(6)
        return [
            PaletteItemGroup(
                title: String(localized: "Views"), items: views + found),
            PaletteItemGroup(
                title: String(localized: "Files"),
                items: files.query == typed ? files.results.map(PaletteItem.file) : []),
            PaletteItemGroup(title: String(localized: "Actions"), items: matching.map(PaletteItem.command)),
            PaletteItemGroup(
                title: String(localized: "Messages"),
                items: messages.query == typed ? messages.hits.map(PaletteItem.message) : []),
        ]
    }

    private var searching: Bool {
        let typed = typed
        return typed.count >= PaletteFiles.shortest
            && (files.query != typed || files.searching || messages.query != typed || messages.searching)
    }

    /// The projects whose files or messages were not all searched, each named once.
    private var failures: [String] {
        files.failures + messages.failures.filter { !files.failures.contains($0) }
    }

    private func row(_ item: PaletteItem) -> some View {
        Button {
            open(item)
        } label: {
            face(item)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private func face(_ item: PaletteItem) -> some View {
        switch item {
        case .view(let entry, let detail, let tone):
            PageRow(title: entry.title, subtitle: detail, picked: entry.target.itemID == shownID) {
                ViewGlyph(entry: entry)
            } trailing: {
                if let tone { MobileStateMark(tone: tone) }
            }
        case .project(let project):
            PageRow(
                title: project.summary.name, subtitle: "\(project.machine.name) · \(String(localized: "Project"))",
                muted: !project.connected
            ) {
                ProjectBadge(summary: project.summary, session: runtime.session(for: project.machine), size: 24)
            } trailing: {
                EmptyView()
            }
        case .file(let file):
            PageRow(title: file.name, subtitle: "\(file.projectName) · \(file.place)") {
                FileIcon(path: file.path, size: 18).frame(width: PageMetrics.glyph)
            } trailing: {
                EmptyView()
            }
        case .command(let command):
            PageRow(title: command.title) {
                PageGlyph(icon: command.icon)
            } trailing: {
                EmptyView()
            }
        case .message(let hit):
            PageRow(
                title: "\u{201C}\(hit.snippet)\u{201D}",
                subtitle: "\(hit.chatTitle) · \(Format.moment(hit.createdAt))"
            ) {
                PageGlyph(icon: "message-square")
            } trailing: {
                EmptyView()
            }
        case .recent(let recent):
            PageRow(title: recent.title, subtitle: recent.detail) {
                PageGlyph(icon: "rotate-ccw-clock")
            } trailing: {
                EmptyView()
            }
        }
    }

    private func open(_ item: PaletteItem) {
        movedOn()
        switch item {
        case .view(let entry, _, _):
            recents = SearchRecents.add(
                .view(entry.target, title: entry.title, detail: entry.projectName), to: recents)
            navigator.show(view: entry.target)
        case .project(let project): openWorkspace(project.workspace(runtime))
        case .file(let file):
            let target = ProjectFileTarget(
                machineID: file.project.machineID, projectID: file.project.projectID, path: file.absolutePath)
            recents = SearchRecents.add(
                .file(target, title: file.name, detail: "\(file.projectName) · \(String(localized: "file"))"),
                to: recents)
            navigator.show(file: target)
        case .command(let command): run(command.action)
        case .message(let hit): navigator.show(view: hit.target)
        case .recent(let recent):
            switch recent.kind {
            case .query: query = recent.title
            case .view:
                if let target = recent.viewTarget { navigator.show(view: target) }
            case .file:
                if let target = recent.fileTarget { navigator.show(file: target) }
            }
        }
    }

    private func run(_ action: PaletteCommand.Action) {
        switch action {
        case .newChat(let machineID): newChat = NewChatTarget(machineID: machineID)
        case .usage(let machineID): usage = NewChatTarget(machineID: machineID)
        case .openFolder(let machineID): navigator.showMachine(machineID)
        case .recentlyClosed: navigator.showRecentProjects()
        case .addMachine: addMachine()
        case .settings: showSettings()
        case .appearance(let value): appearance = value
        case .project(let id, let projectAction):
            guard let row = projects.open.first(where: { $0.id == id }) else { return }
            let navigation = navigator.openProject(row.workspace(runtime))
            switch projectAction {
            case .newView: navigation.pendingSheet = .newView
            case .newTerminal: navigation.pendingKind = "terminal"
            case .files: navigation.pendingSheet = .files
            case .git: navigation.pendingSheet = .git
            case .launches: navigation.pendingSheet = .launches
            case .settings: navigation.pendingSheet = .settings
            }
        }
    }
}

/// What Search found inside chats, a few per project, with `chat.search` on every machine that answers it.
@MainActor @Observable
final class SearchMessages {
    struct Hit: Identifiable {
        let target: ProjectViewTarget
        /// The message in the chat, since two of them may read the same.
        let messageID: String
        let chatTitle: String
        let snippet: String
        let createdAt: Date
        var id: String { "\(target.id):\(messageID)" }
    }

    static let shortest = 3
    static let perProject = 3
    private(set) var query = ""
    private(set) var hits: [Hit] = []
    /// The names of the projects a machine could not search, or not every chat of.
    private(set) var failures: [String] = []
    private(set) var searching = false

    func invalidate(_ query: String) {
        guard query != self.query else { return }
        self.query = query
        hits = []
        failures = []
        searching = query.count >= Self.shortest
    }

    func search(_ query: String, projects: [UnifiedProjectRow], client: (Machine) -> any MachineRequesting) async {
        guard query.count >= Self.shortest else {
            searching = false
            return
        }
        let asked = projects.filter { $0.connected && !$0.summary.isChats }.prefix(8)
        var found: [Hit] = []
        var failed: [String] = []
        for row in asked {
            let machine = client(row.machine)
            guard machine.machineAnswers(.chatSearch) else { continue }
            let payload: JSONValue = .object([
                "projectId": .string(row.summary.projectId), "query": .string(query),
                "searchId": .string(UUID().uuidString), "limit": .number(Double(Self.perProject)),
            ])
            let result: JSONValue
            do {
                result = try await machine.request(.chatSearch, payload: payload)
            } catch {
                failed.append(row.summary.name)
                continue
            }
            guard self.query == query else { return }
            if !result.list("failed").isEmpty { failed.append(row.summary.name) }
            let titles = Dictionary(
                result.list("chats").compactMap { chat in
                    chat["chatId"]?.stringValue.map { ($0, chat.text("title")) }
                }, uniquingKeysWith: { first, _ in first })
            for hit in result.list("hits") {
                guard let chatID = hit["chatId"]?.stringValue else { continue }
                found.append(
                    Hit(
                        target: ProjectViewTarget(
                            machineID: row.machine.id, projectID: row.summary.projectId, viewID: chatID,
                            itemID: chatID),
                        messageID: hit.text("itemId"), chatTitle: titles[chatID] ?? "", snippet: hit.text("snippet"),
                        createdAt: Date(timeIntervalSince1970: hit.number("createdAt") / 1000)))
            }
        }
        // A page left halfway cancels every request, which says nothing about the machines.
        guard self.query == query, !Task.isCancelled else { return }
        hits = Array(found.sorted { $0.createdAt > $1.createdAt }.prefix(8))
        failures = failed
        searching = false
    }
}

/// Something opened or searched from Search, kept on this iPhone for its Recent group.
struct SearchRecent: Codable, Identifiable, Equatable {
    enum Kind: String, Codable { case query, view, file }

    let kind: Kind
    let title: String
    var detail: String?
    var machineID: String?
    var projectID: String?
    var viewID: String?
    var itemID: String?
    var path: String?

    var id: String { [kind.rawValue, title, machineID ?? "", itemID ?? path ?? ""].joined(separator: ":") }

    var viewTarget: ProjectViewTarget? {
        guard let machineID, let projectID, let viewID, let itemID else { return nil }
        return ProjectViewTarget(machineID: machineID, projectID: projectID, viewID: viewID, itemID: itemID)
    }

    var fileTarget: ProjectFileTarget? {
        guard let machineID, let projectID, let path else { return nil }
        return ProjectFileTarget(machineID: machineID, projectID: projectID, path: path)
    }

    static func query(_ text: String) -> Self { Self(kind: .query, title: text) }

    static func view(_ target: ProjectViewTarget, title: String, detail: String) -> Self {
        Self(
            kind: .view, title: title, detail: detail, machineID: target.machineID, projectID: target.projectID,
            viewID: target.viewID, itemID: target.itemID)
    }

    static func file(_ target: ProjectFileTarget, title: String, detail: String) -> Self {
        Self(
            kind: .file, title: title, detail: detail, machineID: target.machineID, projectID: target.projectID,
            path: target.path)
    }
}

enum SearchRecents {
    private static let key = "ruimte.ios.search.recent"
    static let kept = 6

    static func load(_ defaults: UserDefaults = .standard) -> [SearchRecent] {
        guard let data = defaults.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([SearchRecent].self, from: data)) ?? []
    }

    /// The newest first, each once, at most `kept`; an empty query is not kept.
    static func add(_ recent: SearchRecent, to list: [SearchRecent], defaults: UserDefaults = .standard)
        -> [SearchRecent]
    {
        guard !recent.title.isEmpty else { return list }
        let next = Array(([recent] + list.filter { $0.id != recent.id }).prefix(kept))
        if let data = try? JSONEncoder().encode(next) { defaults.set(data, forKey: key) }
        return next
    }
}
