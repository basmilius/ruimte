import Foundation
import Observation
import RuimtePulsar
import RuimteTransport
import SwiftUI

/// A version a chat saved to Output, as a row of its card in the thread.
struct ChatSavedVersion: Equatable {
    let artifactID: String
    let title: String
    let kind: String
    let version: OutputVersion
    let latest: Bool
}

/// The versions one turn of the chat saved, as one card among the thread's rows. It is the app's own row and never
/// a chat item, so the thread on the wire stays as it was.
struct ChatOutputCard: Equatable, Identifiable {
    let saved: [ChatSavedVersion]
    var id: String { "output:\(saved[0].version.id)" }
    /// At the last version, so a turn's card stands under the commands that made it.
    var at: Double { saved[saved.count - 1].version.created }
}

/// An Output item a card in the thread asked to open; nil `versionID` is its latest version.
struct ChatOutputOpen: Identifiable, Hashable {
    let artifactID: String
    let title: String
    let versionID: String?
    var id: String { "\(artifactID):\(versionID ?? "")" }
}

enum ChatOutputCards {
    /// The versions oldest first, one group for every turn that saved them, and else one for every run the thread
    /// places between the same two of its rows. A turn's commands fold away under its summary, so versions of one turn
    /// split by a command would otherwise read as two lists with a gap between, as `groupsBetweenItems` has it.
    static func groups(_ saved: [ChatSavedVersion], itemTimes: [Double]) -> [[ChatSavedVersion]] {
        var groups: [[ChatSavedVersion]] = []
        let sorted = saved.enumerated().sorted {
            $0.element.version.created == $1.element.version.created
                ? $0.offset < $1.offset : $0.element.version.created < $1.element.version.created
        }
        for entry in sorted.map(\.element) {
            guard let previous = groups.last?.last else {
                groups.append([entry])
                continue
            }
            let turnID = entry.version.provenance.turnId
            let sameTurn = turnID != nil && previous.version.provenance.turnId == turnID
            let apart =
                !sameTurn
                && itemTimes.contains { $0 > previous.version.created && $0 <= entry.version.created }
            if apart {
                groups.append([entry])
            } else {
                groups[groups.count - 1].append(entry)
            }
        }
        return groups
    }

    /// What of the read items this chat saved: every version an artifact of more than one was read with, and the
    /// latest of the rest.
    static func saved(chatID: String, items: [OutputItem], versions: [String: [OutputVersion]]) -> [ChatSavedVersion] {
        items.flatMap { item in
            let read = versions[item.id].map { versions in
                versions.enumerated().map { index, version in
                    ChatSavedVersion(
                        artifactID: item.id, title: item.title, kind: item.kind, version: version, latest: index == 0)
                }
            }
            return read ?? [
                ChatSavedVersion(
                    artifactID: item.id, title: item.title, kind: item.kind, version: item.latest, latest: true)
            ]
        }
        .filter { $0.version.provenance.chatId == chatID }
    }
}

/// What a chat saved to Output, read while its thread shows and only from a machine that names `artifact.list`:
/// the chat's items, and every version of an item with more than one, again whenever the machine says one changed.
/// What an older read found stays until the next lands, so a card never blinks out.
@MainActor final class ChatOutputWatch {
    private let client: any MachineRequesting
    private let chatID: String
    private let deliver: @MainActor ([ChatSavedVersion]) -> Void
    private var versions: [String: [OutputVersion]] = [:]
    private let watch = OutputWatch()
    private var loading: Task<Void, Never>?

    init(client: any MachineRequesting, chatID: String, deliver: @escaping @MainActor ([ChatSavedVersion]) -> Void) {
        self.client = client
        self.chatID = chatID
        self.deliver = deliver
    }

    func start() {
        watch.start(
            client, gated: true, changed: { [weak self] _ in self?.load() }, reload: { [weak self] in self?.load() })
    }

    func stop() {
        loading?.cancel()
        watch.stop()
    }

    private func load() {
        loading?.cancel()
        loading = Task { [weak self] in
            guard let self else { return }
            guard
                let answer = try? await client.request(
                    .artifactList, payload: .object(["chatId": .string(chatID)])
                ).decoded(as: ArtifactListResult.self)
            else { return }
            let items = answer.artifacts
            let several = Set(items.filter { $0.versionCount > 1 }.map(\.id))
            var versions = versions.filter { several.contains($0.key) }
            for item in items where several.contains(item.id) {
                guard
                    let read = try? await client.request(
                        .artifactGet, payload: .object(["artifactId": .string(item.id)])
                    ).decoded(as: ArtifactGetResult.self)
                else { continue }
                versions[item.id] = read.versions
            }
            guard !Task.isCancelled else { return }
            self.versions = versions
            deliver(ChatOutputCards.saved(chatID: chatID, items: items, versions: versions))
        }
    }
}

/// The versions a turn of a chat saved, a card each. An item's last version among them stands open with what it holds
/// when one of its files draws inline, since the agent's reply leaves out what this shows. Read only, as Output is on a
/// phone.
struct ChatOutputCardView: View {
    let card: ChatOutputCard
    let presentation: ChatPresentation
    let client: any MachineRequesting
    /// The versions a person folded.
    @State private var folded: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(card.saved.enumerated()), id: \.element.version.id) { index, entry in
                version(entry, preview: Self.preview(card.saved, at: index))
            }
        }
    }

    private func version(_ entry: ChatSavedVersion, preview: ChatSavedPreview?) -> some View {
        let id = entry.version.id
        let open = preview != nil && !folded.contains(id)
        return ChatLineCard(
            open: open,
            press: preview == nil
                ? .leads { self.open(entry) }
                : .folds { if !folded.insert(id).inserted { folded.remove(id) } }
        ) {
            Image(lucide: OutputKind.icon(entry.kind), size: ChatLineMetrics.icon)
        } words: {
            Text(verbatim: entry.title).chatLineName()
            Text("Saved to Output").chatLineAside()
        } side: {
            if entry.version.number > 1 {
                Text("version \(entry.version.number)", comment: "A version of an item of Output, lowercase")
                    .monospacedDigit()
            }
        } content: {
            if let preview {
                VStack(alignment: .leading, spacing: 8) {
                    ChatSavedPreviewView(entry: entry, preview: preview, client: client) { self.open(entry) }
                    Button("Open") { self.open(entry) }.buttonStyle(MobileCapsuleButtonStyle(size: .small))
                }
                .padding(.horizontal, ChatLineMetrics.cardPadding).padding(.bottom, 12)
            }
        }
    }

    /// Only the last version of an item in the block draws what it holds.
    static func preview(_ saved: [ChatSavedVersion], at index: Int) -> ChatSavedPreview? {
        let entry = saved[index]
        guard !saved[(index + 1)...].contains(where: { $0.artifactID == entry.artifactID }) else { return nil }
        return ChatSavedPreview.of(entry.version)
    }

    private func open(_ entry: ChatSavedVersion) {
        presentation.outputRequest = ChatOutputOpen(
            artifactID: entry.artifactID, title: entry.title, versionID: entry.latest ? nil : entry.version.id)
    }
}
