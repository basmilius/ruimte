import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Search, as the iPhone's Search tab and the iPad's palette. Its field is the tab bar's or the palette's, so this page
/// only lists. Without text it offers what waits and works, a few actions and what was opened from here before; with
/// text it finds views, files, actions and messages over every machine.
struct SearchPage: View {
    let now: NowModel
    let projects: UnifiedProjects
    let runtime: AppRuntime
    let navigator: any PaletteNavigator
    @Binding var query: String
    /// The iPad's palette, which names the keys of what has one and opens the first view on Return.
    var palette = false
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var files = PaletteFiles()
    @State private var messages = SearchMessages()
    @State private var recents = SearchRecents.load()
    @State private var newChat: NewChatTarget?
    @State private var usage: NewChatTarget?
    @AppStorage(Settings.appearance) private var appearance
    @Environment(\.openMobileWorkspace) private var openWorkspace

    private var typed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        if palette {
            VStack(spacing: 0) {
                PaletteField(query: $query) { openFirst() }
                list
            }
        } else {
            list.navigationTitle("Search")
        }
    }

    private var list: some View {
        let typed = typed
        let commands = PaletteCommands.all(projects: projects.open, machines: runtime.machines, appearance: appearance)
        return PageList {
            if typed.isEmpty {
                suggestions
                PageGroup(String(localized: "Actions")) {
                    ForEach(PaletteCommands.actions(commands)) { command in commandRow(command) }
                }
                if !recents.isEmpty {
                    PageGroup(String(localized: "Recent")) {
                        ForEach(recents) { recent in recentRow(recent) }
                    }
                }
            } else {
                results(typed, commands: commands)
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

    @ViewBuilder private var suggestions: some View {
        let board = now.board
        let waiting = Array(board.needsYou.prefix(3))
        let working = Array(board.working.prefix(3))
        if !waiting.isEmpty || !working.isEmpty {
            PageGroup(String(localized: "Suggestions")) {
                ForEach(waiting) { entry in
                    viewRow(entry, detail: String(localized: "\(place(entry)) · needs you"), tone: .waiting)
                }
                ForEach(working) { entry in
                    viewRow(entry, detail: String(localized: "\(place(entry)) · working"), tone: .working)
                }
            }
        }
    }

    @ViewBuilder private func results(_ typed: String, commands: [PaletteCommand]) -> some View {
        let views = PaletteRanking.rank(now.entries, query: typed, text: \.title, extra: \.projectName)
        let found = PaletteRanking.rank(
            projects.open + projects.recent, query: typed, text: { $0.summary.name }, extra: { $0.machine.name })
        let fileResults = files.query == typed ? files.results : []
        let matching = PaletteRanking.rank(commands, query: typed, text: \.title)
        let hits = messages.query == typed ? messages.hits : []
        let searching =
            typed.count >= PaletteFiles.shortest
            && (files.query != typed || files.searching || messages.query != typed || messages.searching)
        if !views.isEmpty || !found.isEmpty {
            PageGroup(palette ? String(localized: "Chats and views") : String(localized: "Views")) {
                ForEach(views.prefix(8)) { entry in
                    viewRow(
                        entry, detail: "\(place(entry)) · \(ProjectKinds.label(entry.kind))",
                        tone: palette ? ProjectOverview.tone(entry) : nil, opensOnReturn: palette && entry == views.first)
                }
                ForEach(found.prefix(4)) { row in projectRow(row) }
            }
        }
        if !fileResults.isEmpty {
            PageGroup(String(localized: "Files")) {
                ForEach(fileResults) { file in fileRow(file) }
            }
        }
        if !matching.isEmpty {
            PageGroup(String(localized: "Actions")) {
                ForEach(matching.prefix(6)) { command in commandRow(command) }
            }
        }
        if !hits.isEmpty {
            PageGroup(String(localized: "Messages")) {
                ForEach(hits) { hit in messageRow(hit) }
            }
        }
        if searching {
            MobileLoadingRow(String(localized: "Searching…")).pageListLoose()
        } else if views.isEmpty && found.isEmpty && fileResults.isEmpty && matching.isEmpty && hits.isEmpty {
            ContentUnavailableView.search(for: typed).pageListLoose()
        }
    }

    private func place(_ entry: ProjectViewEntry) -> String { entry.place }

    private func viewRow(
        _ entry: ProjectViewEntry, detail: String, tone: MobileTone?, opensOnReturn: Bool = false
    ) -> some View {
        Button {
            show(entry)
        } label: {
            PageRow(title: entry.title, subtitle: detail) {
                ViewGlyph(kind: entry.kind, icon: entry.iconName, provider: entry.agent?.provider, artwork: entry.artwork)
            } trailing: {
                HStack(spacing: MobileSpacing.small) {
                    if let tone { MobileStateMark(tone: tone) }
                    if opensOnReturn {
                        LucideIcon(name: "corner-down-left", size: 15).accessibilityLabel("Return")
                    }
                }
            }
        }
        .buttonStyle(.plain)
    }

    private func show(_ entry: ProjectViewEntry) {
        recents = SearchRecents.add(
            .view(entry.target, title: entry.title, detail: place(entry), icon: entry.iconName), to: recents)
        navigator.show(view: entry.target)
    }

    /// Return in the palette: the first view it found, or else the query kept for Recent.
    private func openFirst() {
        let typed = typed
        if let first = PaletteRanking.rank(now.entries, query: typed, text: \.title, extra: \.projectName).first {
            show(first)
        } else {
            recents = SearchRecents.add(.query(typed), to: recents)
        }
    }

    private func projectRow(_ row: UnifiedProjectRow) -> some View {
        Button {
            openWorkspace(row.workspace(runtime))
        } label: {
            PageRow(
                title: row.summary.name, subtitle: "\(row.machine.name) · \(String(localized: "Project"))",
                muted: !row.connected
            ) {
                ProjectBadge(summary: row.summary, session: runtime.session(for: row.machine), size: 24)
            }
        }
        .buttonStyle(.plain)
    }

    private func fileRow(_ file: PaletteFile) -> some View {
        Button {
            let target = ProjectFileTarget(
                machineID: file.project.machineID, projectID: file.project.projectID, path: file.absolutePath)
            recents = SearchRecents.add(
                .file(target, title: file.name, detail: "\(file.projectName) · \(String(localized: "file"))"),
                to: recents)
            navigator.show(file: target)
        } label: {
            PageRow(title: file.name, subtitle: "\(file.projectName) · \(file.place)") {
                FileIcon(path: file.path, size: 18).frame(width: PageMetrics.glyph)
            }
        }
        .buttonStyle(.plain)
    }

    private func commandRow(_ command: PaletteCommand) -> some View {
        Button {
            run(command.action)
        } label: {
            PageRow(title: command.title) {
                PageGlyph(icon: command.icon)
            } trailing: {
                if palette, let keys = PadKeys.shortcut(for: command.action) {
                    Text(verbatim: keys).monospacedDigit().accessibilityLabel("Shortcut \(keys)")
                }
            }
        }
        .buttonStyle(.plain)
    }

    private func messageRow(_ hit: SearchMessages.Hit) -> some View {
        Button {
            navigator.show(view: hit.target)
        } label: {
            PageRow(
                title: "\u{201C}\(hit.snippet)\u{201D}",
                subtitle: "\(hit.chatTitle) · \(Format.moment(hit.createdAt))"
            ) {
                PageGlyph(icon: "message-square")
            }
        }
        .buttonStyle(.plain)
    }

    private func recentRow(_ recent: SearchRecent) -> some View {
        Button {
            switch recent.kind {
            case .query: query = recent.title
            case .view:
                if let target = recent.viewTarget { navigator.show(view: target) }
            case .file:
                if let target = recent.fileTarget { navigator.show(file: target) }
            }
        } label: {
            PageRow(title: recent.title, subtitle: recent.detail) {
                PageGlyph(icon: "rotate-ccw-clock")
            }
        }
        .buttonStyle(.plain)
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

/// The palette's own field at its top, focused as the palette opens so typing starts at once.
private struct PaletteField: View {
    @Binding var query: String
    let submit: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(lucide: "search", size: 16).foregroundStyle(MobileStyle.muted)
            TextField("Projects, views, files, actions", text: $query)
                .font(.title3)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .focused($focused)
                .onSubmit(submit)
                .accessibilityIdentifier("palette.field")
        }
        .padding(.horizontal, MobileSpacing.large)
        .frame(height: 48)
        .background(MobileStyle.fill, in: .capsule)
        .padding([.horizontal, .top], 14)
        .padding(.bottom, 6)
        .onAppear { focused = true }
    }
}

/// What Search found inside chats, a few per project, with `chat.search` on every machine that answers it.
@MainActor @Observable
final class SearchMessages {
    struct Hit: Identifiable {
        let target: ProjectViewTarget
        let chatTitle: String
        let snippet: String
        let createdAt: Date
        var id: String { "\(target.id):\(snippet)" }
    }

    static let shortest = 3
    static let perProject = 3
    private(set) var query = ""
    private(set) var hits: [Hit] = []
    private(set) var searching = false

    func invalidate(_ query: String) {
        guard query != self.query else { return }
        self.query = query
        hits = []
        searching = query.count >= Self.shortest
    }

    func search(_ query: String, projects: [UnifiedProjectRow], client: (Machine) -> any MachineRequesting) async {
        guard query.count >= Self.shortest else {
            searching = false
            return
        }
        let asked = projects.filter { $0.connected && !$0.summary.isChats }.prefix(8)
        var found: [Hit] = []
        for row in asked {
            let machine = client(row.machine)
            guard (machine as? MachineFeatures)?.answers(.chatSearch) == true else { continue }
            let payload: JSONValue = .object([
                "projectId": .string(row.summary.projectId), "query": .string(query),
                "searchId": .string(UUID().uuidString), "limit": .number(Double(Self.perProject)),
            ])
            guard let result = try? await machine.request(.chatSearch, payload: payload), self.query == query else {
                continue
            }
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
                        chatTitle: titles[chatID] ?? "", snippet: hit.text("snippet"),
                        createdAt: Date(timeIntervalSince1970: hit.number("createdAt") / 1000)))
            }
        }
        guard self.query == query else { return }
        hits = Array(found.sorted { $0.createdAt > $1.createdAt }.prefix(8))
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

    static func view(_ target: ProjectViewTarget, title: String, detail: String, icon: String) -> Self {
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
