import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// Where a page of Output stands: the machine it reads from, how to reach it again, and what the project calls a chat.
struct OutputContext {
    let client: any MachineRequesting
    let machineName: String
    let reconnect: @MainActor () -> Void
    let chatName: @MainActor (String) -> String?

    @MainActor init(workspace: MobileWorkspace) {
        client = workspace.client
        machineName = workspace.session.machine.name
        let session = workspace.session
        reconnect = { if !session.connected { session.reconnect() } }
        chatName = { [weak workspace] chatID in
            workspace.flatMap { OutputContext.chatName($0.storedViews, chatID: chatID) }
        }
    }

    /// For a chat outside any project, which has no views to name a chat by.
    @MainActor init(session: SharedMachineSession, client: any MachineRequesting) {
        self.client = client
        machineName = session.machine.name
        reconnect = { if !session.connected { session.reconnect() } }
        chatName = { _ in nil }
    }

    static func chatName(_ views: [StoredView], chatID: String) -> String? {
        for view in views {
            if view.id == chatID { return view.name }
            if let node = view.nodes.first(where: { $0.id == chatID }) { return node.title }
        }
        return nil
    }
}

/// What a project saved of its work on the machine, newest first in runs of Today, This week and Earlier. Read only
/// on a phone: an item opens with its versions and where it came from.
struct OutputPage: View {
    @State private var store: ProjectOutput
    @State private var opened: String?
    @State private var query = ""
    @State private var kind: String?
    @State private var maker: ArtifactProvenanceMaker?
    @State private var period: OutputGroup.Period?
    private let context: OutputContext
    /// Named under the title on an iPhone, whose sheet stands over the project.
    private let projectName: String?

    init(context: OutputContext, projectID: String, projectName: String? = nil) {
        _store = State(initialValue: ProjectOutput(client: context.client, projectID: projectID))
        self.context = context
        self.projectName = projectName
    }

    var body: some View {
        PageList {
            if store.reachable, let items = store.items, !items.isEmpty {
                filters
                TimelineView(.periodic(from: .now, by: 60)) { timeline in
                    let shown = OutputFilter(query: query, kind: kind, maker: maker, period: period)
                        .apply(items, now: timeline.date)
                    ForEach(OutputGroup.groups(shown, now: timeline.date)) { group in
                        PageGroup(group.title) {
                            ForEach(group.items) { item in row(item, now: timeline.date) }
                        }
                    }
                    PageNote(
                        text: String(
                            localized:
                                "\(shown.count) shown · \(mobileByteCount(Double(shown.reduce(0) { $0 + $1.totalBytes })))"
                        ))
                }
            }
        }
        .overlay { state }
        .searchable(text: $query, prompt: Text("Search Output"))
        .navigationTitle("Output")
        .navigationSubtitle(projectName ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $opened) { id in
            OutputItemPage(
                context: context, artifactID: id, title: store.items?.first { $0.id == id }?.title ?? "")
        }
        .onAppear { store.start() }
        .onDisappear { store.stop() }
        .refreshable { await store.load() }
    }

    @ViewBuilder private var state: some View {
        if !store.reachable {
            OutputUnreachableView(machineName: context.machineName) {
                context.reconnect()
                Task { await store.load() }
            }
        } else if let items = store.items {
            if items.isEmpty {
                ContentUnavailableView(
                    String(localized: "Nothing saved yet"), lucideIcon: "package",
                    description: Text("Shows what agents publish and the pages and images you save from a chat."))
            }
        } else if let problem = store.problem {
            ContentUnavailableView {
                Label(String(localized: "Could not load Output."), lucideIcon: "triangle-alert", iconSize: 48)
            } description: {
                Text(problem)
            } actions: {
                Button("Try again") { Task { await store.load() } }
            }
        } else {
            MobileLoadingRow(String(localized: "Loading"))
        }
    }

    /// Kind, source and time, as pills under the search; each narrows the list on the phone.
    private var filters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MobileSpacing.small) {
                pill(kind.map(OutputKind.label) ?? String(localized: "Kind"), picked: kind != nil) {
                    Button(String(localized: "Every kind")) { kind = nil }
                    ForEach(OutputKind.known, id: \.self) { value in
                        Button(OutputKind.label(value), lucideIcon: OutputKind.icon(value)) { kind = value }
                    }
                }
                // "Source" already names a file's source text, so the pill says who made an item.
                pill(maker.map(OutputKind.makerLabel) ?? String(localized: "Made by"), picked: maker != nil) {
                    Button(String(localized: "Anyone")) { maker = nil }
                    ForEach([ArtifactProvenanceMaker.agent, .routine, .person], id: \.self) { value in
                        Button(OutputKind.makerLabel(value), lucideIcon: OutputKind.makerIcon(value)) { maker = value }
                    }
                }
                pill(period.map(OutputGroup.title) ?? String(localized: "Time"), picked: period != nil) {
                    Button(String(localized: "Any time")) { period = nil }
                    ForEach([OutputGroup.Period.today, .week, .earlier], id: \.self) { value in
                        Button(OutputGroup.title(value)) { period = value }
                    }
                }
            }
            .padding(.horizontal, PageMetrics.margin)
        }
        .scrollClipDisabled()
        .padding(.vertical, MobileSpacing.xSmall)
        .pageListLoose()
    }

    private func pill<Items: View>(_ title: String, picked: Bool, @ViewBuilder items: () -> Items) -> some View {
        Menu {
            items()
        } label: {
            HStack(spacing: 6) {
                Text(verbatim: title)
                LucideIcon(name: "chevron-down", size: 14).foregroundStyle(MobileStyle.muted)
            }
        }
        .buttonStyle(MobileCapsuleButtonStyle(prominent: picked))
    }

    private func row(_ item: OutputItem, now: Date) -> some View {
        Button {
            opened = item.id
        } label: {
            PageRow(
                title: item.title,
                subtitle: [
                    OutputKind.label(item.kind), OutputKind.makerLabel(item.latest.provenance.maker),
                    String(localized: "\(item.versionCount) versions"),
                ].joined(separator: " · ")
            ) {
                OutputKindGlyph(kind: item.kind)
            } trailing: {
                Text(Format.moment(item.latest.date, now: now)).monospacedDigit()
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("output.item.\(item.id)")
        .contextMenu {
            Button(String(localized: "Open"), lucideIcon: "eye") { opened = item.id }
        }
    }
}

/// What the search and the pills of Output leave of its items.
struct OutputFilter {
    var query = ""
    var kind: String?
    var maker: ArtifactProvenanceMaker?
    var period: OutputGroup.Period?

    func apply(_ items: [OutputItem], now: Date) -> [OutputItem] {
        let needle = query.trimmingCharacters(in: .whitespaces)
        return items.filter { item in
            (needle.isEmpty || item.title.localizedCaseInsensitiveContains(needle))
                && (kind == nil || OutputKind.drawn(item.kind) == kind)
                && (maker == nil || item.latest.provenance.maker == maker)
                && (period == nil || OutputGroup.period(item.latest.date, now: now) == period)
        }
    }
}

struct OutputKindGlyph: View {
    let kind: String

    var body: some View {
        MobileStatusGlyph(tone: .idle, symbol: OutputKind.icon(kind)).accessibilityHidden(true)
    }
}

/// Who made a version as a mark: a person, a routine, or an agent's CLI.
struct OutputMakerIcon: View {
    let provenance: OutputProvenance
    var size: CGFloat = 14

    var body: some View {
        if provenance.maker == .agent, let agent = provenance.agent {
            ChatProviderMark(provider: agent, size: size).accessibilityHidden(true)
        } else {
            Image(lucide: OutputKind.makerIcon(provenance.maker), size: size).accessibilityHidden(true)
        }
    }
}

/// Output never leaves its machine, so a phone without a link to it has nothing to show and says so.
struct OutputUnreachableView: View {
    let machineName: String
    let retry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(String(localized: "\(machineName) is not reachable"), lucideIcon: "wifi-off", iconSize: 48)
        } description: {
            Text("Output stays on that machine. It shows here again once \(machineName) is online.")
        } actions: {
            Button("Try again", action: retry)
        }
    }
}
