import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport
import SwiftUI

/// What a machine keeps in Output, as `artifact.storage` answers it, and the cleanups `artifact.cleanup` proposes.
@MainActor @Observable final class MachineStorage {
    struct Project: Identifiable, Equatable {
        let id: String
        let name: String
        let artifacts: Int
        let bytes: Double
    }

    struct Version: Identifiable, Equatable {
        let id: String
        let number: Int
        let createdAt: Date
        let bytes: Double
    }

    struct Proposal: Identifiable, Equatable {
        let id: String
        let artifactID: String
        let title: String
        let versions: [Version]
        let bytes: Double
    }

    private(set) var projects: [Project] = []
    private(set) var total: Double = 0
    private(set) var disk: (free: Double, size: Double)?
    private(set) var proposals: [Proposal] = []
    private(set) var loaded = false
    /// The proposals put off with Not now, for as long as the page lives, as the desktop keeps them.
    private(set) var deferred: Set<String> = []
    let state = RemotePageState()
    @ObservationIgnored let client: any MachineRequesting

    init(client: any MachineRequesting) {
        self.client = client
    }

    var shown: [Proposal] { proposals.filter { !deferred.contains($0.id) } }

    func load() async {
        await state.read(loaded: loaded) { stillTheLatest in
            let storage = try await client.request(.artifactStorage)
            let cleanup =
                (client as? MachineFeatures)?.answers(.artifactCleanup) == true
                ? try await client.request(.artifactCleanup, payload: .object(["mode": .string("preview")])) : nil
            try stillTheLatest()
            projects = storage.list("projects").map { project in
                Project(
                    id: project.text("projectId"), name: project.text("projectName"),
                    artifacts: Int(project.number("artifacts")), bytes: project.number("bytes"))
            }
            .sorted { $0.bytes > $1.bytes }
            total = storage["total"]?.number("bytes") ?? 0
            disk = storage["disk"].flatMap { disk in
                disk["size"] == nil ? nil : (disk.number("free"), disk.number("size"))
            }
            proposals = (cleanup?.list("proposals") ?? []).map(Self.proposal)
            loaded = true
        }
    }

    func putOff(_ proposal: Proposal) {
        deferred.insert(proposal.id)
    }

    /// Removes the versions a person kept checked; the machine checks them again against what it never proposes.
    func remove(_ versions: [Version], of proposal: Proposal) async -> Bool {
        var removed = false
        await state.perform {
            let refs = versions.map { version in
                JSONValue.object(["artifactId": .string(proposal.artifactID), "versionId": .string(version.id)])
            }
            _ = try await client.request(
                .artifactCleanup, payload: .object(["mode": .string("confirm"), "versions": .array(refs)]))
            removed = true
        }
        if removed { await load() }
        return removed
    }

    private static func proposal(_ value: JSONValue) -> Proposal {
        Proposal(
            id: value.text("id"), artifactID: value.text("artifactId"), title: value.text("title"),
            versions: value.list("versions").map { version in
                Version(
                    id: version.text("versionId"), number: Int(version.number("number")),
                    createdAt: Date(timeIntervalSince1970: version.number("createdAt") / 1000),
                    bytes: version.number("bytes"))
            },
            bytes: value.number("bytes"))
    }
}

/// The desktop's Storage of a machine: Output on its disk as a bar per project, what it proposes to clean up, and
/// what each project keeps.
struct MachineStoragePage: View {
    let client: any MachineRequesting
    let session: SharedMachineSession
    let machineName: String
    let projects: [ProjectSummary]
    @State private var storage: MachineStorage
    @State private var reviewing: MachineStorage.Proposal?
    @State private var watch = OutputWatch()

    init(session: SharedMachineSession, machineName: String, projects: [ProjectSummary]) {
        client = session.rpc
        self.session = session
        self.machineName = machineName
        self.projects = projects
        _storage = State(initialValue: MachineStorage(client: session.rpc))
    }

    var body: some View {
        PageList {
            RemotePageStatus(state: storage.state) { Task { await storage.load() } }.pageListLoose()
            if storage.loaded {
                output
                ForEach(storage.shown) { proposal in
                    proposalCard(proposal)
                }
                PageGroup(String(localized: "Per project")) {
                    ForEach(Array(storage.projects.enumerated()), id: \.element.id) { index, project in
                        PageRow(title: project.name) {
                            badge(project, index: index)
                        } trailing: {
                            Text(verbatim: "\(itemCount(project.artifacts)) · \(mobileByteCount(project.bytes))")
                                .monospacedDigit()
                        }
                    }
                    if storage.projects.isEmpty {
                        PageNote(text: String(localized: "Nothing saved yet."))
                    }
                }
                PageNote(text: String(localized: "Output stays on this machine and is never shared with your team."))
            }
        }
        .navigationTitle(String(localized: "Storage"))
        .navigationSubtitle(machineName)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            watch.start(client, gated: true, changed: { _ in }, reload: { [storage] in await storage.load() })
        }
        .onDisappear { watch.stop() }
        .refreshable { await storage.load() }
        .mobileSheet(item: $reviewing) { proposal in
            CleanupReviewSheet(storage: storage, proposal: proposal, machineName: machineName)
        }
    }

    private var output: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("Output").font(.callout)
                Spacer(minLength: MobileSpacing.small)
                Text(verbatim: outputValue).font(.subheadline).foregroundStyle(MobileStyle.muted).monospacedDigit()
            }
            if storage.total > 0 {
                StorageBar(parts: storage.projects.enumerated().map { ($0.element.bytes, Self.color($0.offset)) })
                Text(
                    verbatim: storage.projects.map { "\($0.name) \(mobileByteCount($0.bytes))" }.joined(
                        separator: " · ")
                )
                .font(.footnote).foregroundStyle(MobileStyle.muted).lineLimit(2)
            }
        }
        .padding(.horizontal, PageMetrics.margin)
        .padding(.top, MobileSpacing.small)
        .padding(.bottom, MobileSpacing.medium)
        .pageListLoose()
    }

    private var outputValue: String {
        guard let disk = storage.disk else { return mobileByteCount(storage.total) }
        return String(
            localized: "\(mobileByteCount(disk.free)) of \(mobileByteCount(disk.size)) free disk",
            comment: "The free space of a machine's disk beside its Output")
    }

    private func proposalCard(_ proposal: MachineStorage.Proposal) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.medium) {
                LucideIcon(name: "hard-drive", size: 16).foregroundStyle(MobileStyle.muted)
                    .centeredOnFirstLine(of: .callout)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Older versions of \(proposal.title)").font(.callout.weight(.semibold))
                    Text(
                        "Frees \(mobileByteCount(proposal.bytes)), \(versionCount(proposal.versions.count))",
                        comment: "%1$@ is a size, %2$@ a count of versions"
                    )
                    .font(.footnote).foregroundStyle(MobileStyle.muted)
                }
            }
            HStack(spacing: MobileSpacing.small) {
                Button("Not now") { storage.putOff(proposal) }
                    .buttonStyle(.mobileCapsuleSmall)
                Button("Review") { reviewing = proposal }
                    .buttonStyle(.mobileCapsuleSmallProminent)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MobileStyle.panel, in: .rect(cornerRadius: MobileMetrics.cardRadius))
        .overlay(RoundedRectangle(cornerRadius: MobileMetrics.cardRadius).strokeBorder(MobileStyle.hairline))
        .padding(.horizontal, MobileSpacing.large)
        .padding(.vertical, 4)
        .pageListLoose()
    }

    @ViewBuilder private func badge(_ project: MachineStorage.Project, index: Int) -> some View {
        if let summary = projects.first(where: { $0.projectId == project.id }) {
            ProjectBadge(summary: summary, session: session, size: PageMetrics.glyph, tile: false)
        } else {
            Circle().fill(Self.color(index)).frame(width: 8, height: 8).frame(width: PageMetrics.glyph)
        }
    }

    private func itemCount(_ count: Int) -> String {
        String(localized: "\(count) items", comment: "Saved results of a project in Output")
    }

    private func versionCount(_ count: Int) -> String {
        String(localized: "\(count) versions")
    }

    /// A project per shade in the order of their size, the largest the brightest, as the design draws the bar.
    static func color(_ index: Int) -> Color {
        [MobileStyle.text, MobileStyle.muted, MobileStyle.faint][min(index, 2)]
    }
}

/// One bar for the whole of Output, a part per project.
private struct StorageBar: View {
    let parts: [(Double, Color)]

    var body: some View {
        GeometryReader { proxy in
            let sum = max(1, parts.reduce(0) { $0 + $1.0 })
            HStack(spacing: 1) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                    Rectangle().fill(part.1).frame(width: proxy.size.width * part.0 / sum)
                }
                Spacer(minLength: 0)
            }
        }
        .frame(height: 6)
        .background(MobileStyle.border)
        .clipShape(.capsule)
        .accessibilityHidden(true)
    }
}

/// A cleanup as its versions, each checked to start with. Only the checked ones go, and the machine checks them again.
private struct CleanupReviewSheet: View {
    let storage: MachineStorage
    let proposal: MachineStorage.Proposal
    let machineName: String
    @State private var unchecked: Set<String> = []
    @Environment(\.dismiss) private var dismiss

    private var picked: [MachineStorage.Version] { proposal.versions.filter { !unchecked.contains($0.id) } }

    var body: some View {
        NavigationStack {
            PageList {
                PageNote(text: String(localized: "Checked versions are removed from \(machineName) for good."))
                PageGroup(
                    String(localized: "\(picked.count) of \(proposal.versions.count)", comment: "Checked versions"),
                    value: mobileByteCount(picked.reduce(0) { $0 + $1.bytes })
                ) {
                    ForEach(proposal.versions) { version in
                        Button {
                            if unchecked.contains(version.id) {
                                unchecked.remove(version.id)
                            } else {
                                unchecked.insert(version.id)
                            }
                        } label: {
                            PageRow(
                                title: String(localized: "Version \(version.number)"),
                                subtitle: version.createdAt.formatted(date: .abbreviated, time: .shortened)
                            ) {
                                PageGlyph(
                                    icon: unchecked.contains(version.id) ? "circle" : "circle-check",
                                    color: unchecked.contains(version.id) ? MobileStyle.faint : MobileStyle.text)
                            } trailing: {
                                Text(verbatim: mobileByteCount(version.bytes)).monospacedDigit()
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(unchecked.contains(version.id) ? [] : .isSelected)
                    }
                }
                if let problem = storage.state.problem {
                    PageNote(text: problem).foregroundStyle(MobileStyle.statusError)
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(role: .destructive) {
                    Task {
                        if await storage.remove(picked, of: proposal) { dismiss() }
                    }
                } label: {
                    Text("Remove \(picked.count) versions", comment: "Removes the checked versions of a cleanup")
                }
                .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                .disabled(picked.isEmpty || storage.state.busy)
                .padding(.horizontal, 20)
                .padding(.bottom, 12)
            }
            .navigationTitle(String(localized: "Older versions of \(proposal.title)"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button(role: .close) { dismiss() } }
            }
        }
    }
}
