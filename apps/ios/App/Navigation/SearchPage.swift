import RuimtePulsar
import SwiftUI

/// The desktop's command palette as the Search tab: views, projects, files and commands over every project of every
/// machine, in one list. Text inside chats is not searched.
struct SearchPage: View {
    let now: NowModel
    let projects: UnifiedProjects
    let runtime: AppRuntime
    let navigator: any PaletteNavigator
    let showSettings: () -> Void
    let addMachine: () -> Void
    @State private var query = ""
    @State private var files = PaletteFiles()
    @State private var searchAttempt = 0
    @State private var newChat: NewChatTarget?
    @State private var usage: NewChatTarget?
    @AppStorage(Settings.appearance) private var appearance
    @Environment(\.openMobileWorkspace) private var openWorkspace

    var body: some View {
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let fileResults = files.query == typed ? files.results : []
        let fileFailures = files.query == typed ? files.failures : []
        let fileSearching = typed.count >= PaletteFiles.shortest && (files.query != typed || files.searching)
        let commands = PaletteCommands.all(projects: projects.open, machines: runtime.machines, appearance: appearance)
        MobileList {
            if typed.isEmpty {
                let waiting = now.board.needsYou.prefix(5)
                if !waiting.isEmpty {
                    MobileSection("Needs you") {
                        ForEach(Array(waiting)) { entry in viewRow(entry, query: "") }
                    }
                }
                MobileSection("Commands") {
                    ForEach(PaletteCommands.featured(commands)) { command in commandRow(command, query: "") }
                }
            } else {
                let views = PaletteRanking.rank(now.entries, query: typed, text: \.title, extra: \.projectName)
                let found = PaletteRanking.rank(
                    projects.open + projects.recent, query: typed, text: { $0.summary.name },
                    extra: { $0.machine.name })
                let matching = PaletteRanking.rank(commands, query: typed, text: \.title)
                if !views.isEmpty {
                    MobileSection("Views") {
                        ForEach(views.prefix(8)) { entry in viewRow(entry, query: typed) }
                    }
                }
                if !found.isEmpty {
                    MobileSection("Projects") {
                        ForEach(found.prefix(5)) { row in projectRow(row) }
                    }
                }
                if !fileResults.isEmpty {
                    MobileSection("Files") {
                        ForEach(fileResults) { file in fileRow(file, query: typed) }
                    }
                }
                if !matching.isEmpty {
                    MobileSection("Commands") {
                        ForEach(matching.prefix(8)) { command in commandRow(command, query: typed) }
                    }
                }
                if fileSearching {
                    MobileSection("Files") { ProgressView("Searching files…") }
                }
                if !fileFailures.isEmpty {
                    MobileSection("Could not search files") {
                        ForEach(fileFailures) { failure in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(failure.name).font(.headline)
                                Text(failure.message).font(.caption).foregroundStyle(MobileStyle.muted)
                            }
                        }
                        Button("Try again") { searchAttempt += 1 }
                    }
                }
                if views.isEmpty && found.isEmpty && fileResults.isEmpty && matching.isEmpty && !fileSearching
                    && fileFailures.isEmpty
                {
                    ContentUnavailableView.search(for: typed)
                }
            }
        }
        .navigationTitle("Search")
        .searchable(text: $query, prompt: "Views, files and commands")
        .task(id: "\(typed):\(searchAttempt)") {
            files.invalidate(typed)
            if typed.count >= PaletteFiles.shortest {
                do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
            }
            await files.search(typed, projects: projects.open) { runtime.session(for: $0).rpc }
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

    private func viewRow(_ entry: ProjectViewEntry, query: String) -> some View {
        Button {
            navigator.show(view: entry.target)
        } label: {
            PaletteRow(
                title: entry.title, query: query, detail: viewDetail(entry), icon: entry.iconName)
        }
    }

    private func projectRow(_ row: UnifiedProjectRow) -> some View {
        Button {
            openWorkspace(row.workspace(runtime))
        } label: {
            ProjectHomeRow(
                summary: row.summary, machine: row.machine.name, connected: row.connected,
                session: runtime.session(for: row.machine))
        }
    }

    private func fileRow(_ file: PaletteFile, query: String) -> some View {
        Button {
            navigator.show(
                file: ProjectFileTarget(
                    machineID: file.project.machineID, projectID: file.project.projectID, path: file.absolutePath))
        } label: {
            PaletteRow(
                title: file.name, query: query, detail: file.place, icon: FileKinds.icon(name: file.name, kind: "file"))
        }
    }

    private func commandRow(_ command: PaletteCommand, query: String) -> some View {
        Button {
            run(command.action)
        } label: {
            PaletteRow(title: command.title, query: query, detail: nil, icon: command.icon)
        }
    }

    private func viewDetail(_ entry: ProjectViewEntry) -> String {
        let place = runtime.machines.count > 1 ? "\(entry.projectName) · \(entry.machineName)" : entry.projectName
        if entry.status == .needsYou && entry.snoozedUntil == nil {
            return String(localized: "\(place) · needs you", comment: "%@ is the project, maybe with its machine")
        }
        if entry.status == .running {
            return String(localized: "\(place) · working", comment: "%@ is the project, maybe with its machine")
        }
        return place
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

/// A row of the palette: its mark, its name with the typed words marked, and where it is.
private struct PaletteRow: View {
    let title: String
    let query: String
    let detail: String?
    let icon: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(lucide: icon, size: 15).foregroundStyle(MobileStyle.muted).centeredOnFirstLine(of: .body)
            VStack(alignment: .leading, spacing: 1) {
                Text(marked).foregroundStyle(MobileStyle.text).lineLimit(1).truncationMode(.tail)
                if let detail, !detail.isEmpty {
                    Text(detail).font(.caption).foregroundStyle(MobileStyle.muted).lineLimit(1).truncationMode(.middle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(minHeight: 40)
        .accessibilityElement(children: .combine)
    }

    private var marked: AttributedString {
        var text = AttributedString(title)
        for range in PaletteRanking.highlights(query, in: title) {
            guard let lower = AttributedString.Index(range.lowerBound, within: text),
                let upper = AttributedString.Index(range.upperBound, within: text)
            else { continue }
            text[lower..<upper].backgroundColor = MobileStyle.accent.opacity(0.22)
        }
        return text
    }
}
