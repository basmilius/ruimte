import Foundation
import Observation
import RuimteShared

/// A chat a person can share into.
struct ShareTarget: Hashable, Identifiable {
    let machineID: String
    let chatID: String
    let title: String
    var id: String { "\(machineID)/\(chatID)" }
}

struct ShareSection: Identifiable {
    let id: String
    let name: String
    let machineName: String
    let targets: [ShareTarget]
}

@MainActor @Observable final class ShareModel {
    enum Phase: Equatable {
        case reading
        case choosing
        case waiting
    }

    struct Failure: Identifiable {
        let id = UUID()
        let name: String
        let problem: ShareProblem
    }

    private(set) var phase = Phase.reading
    private(set) var files: [SharedFile] = []
    private(set) var failures: [Failure] = []
    private(set) var tooMany = false
    private(set) var saveProblem: String?
    var text = ""
    var target: ShareTarget?
    var search = ""
    let projects: [ChatTargetProject]
    private let store: ShareStore?
    private let share = UUID()

    init(store: ShareStore?, projects: [ChatTargetProject]) {
        self.store = store
        self.projects = projects
    }

    /// Projects without a chat are left out. A search matches a chat's title or its project's name.
    var sections: [ShareSection] {
        projects.compactMap { project in
            let named = search.isEmpty || project.name.localizedStandardContains(search)
            let targets = project.chats.filter { named || $0.title.localizedStandardContains(search) }.map {
                ShareTarget(machineID: project.machineID, chatID: $0.id, title: $0.title)
            }
            guard !targets.isEmpty else { return nil }
            return ShareSection(
                id: project.id, name: project.name, machineName: project.machineName, targets: targets)
        }
    }

    var hasChats: Bool { projects.contains { !$0.chats.isEmpty } }

    /// Why this cannot go into one message.
    var problem: String? {
        if let saveProblem { return saveProblem }
        if tooMany { return String(localized: "Choose up to 8 files per message.") }
        if files.reduce(0, { $0 + $1.size }) > MessageLimits.bytes {
            return String(localized: "At most 10 MiB in total per message.")
        }
        if text.utf16.count > MessageLimits.characters {
            return String(localized: "Messages can contain at most 120,000 characters.")
        }
        return nil
    }

    var canAdd: Bool {
        let hasContent = !files.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return phase == .choosing && target != nil && hasContent && (problem == nil || saveProblem != nil)
    }

    /// One item after the other, so no two files are held at once.
    func read(_ providers: [NSItemProvider], note: String?) async {
        defer { phase = .choosing }
        guard let store else {
            saveProblem = String(localized: "Open Ruimte and try again.")
            return
        }
        store.sweep()
        let expected = providers.filter { provider in
            switch SharedItemType(offering: provider.registeredTypeIdentifiers) {
            case .file?, .fileAddress?: true
            default: false
            }
        }
        guard expected.count <= MessageLimits.files else {
            tooMany = true
            return
        }
        // A long text comes along as a file, and the note repeats it.
        let note = note.flatMap { $0.utf8.count > MessageLimits.inlineTextBytes ? nil : $0 } ?? ""
        var parts = [note.trimmingCharacters(in: .whitespacesAndNewlines)]
        let reader = ShareReader(store: store, share: share)
        for provider in providers {
            do {
                switch try await reader.read(provider) {
                case .file(let file): files.append(file)
                case .text(let part): if !parts.contains(where: { $0.contains(part) }) { parts.append(part) }
                }
            } catch {
                failures.append(
                    Failure(
                        name: provider.suggestedName ?? String(localized: "Attachment"), problem: ShareProblem(error)))
            }
        }
        text = parts.filter { !$0.isEmpty }.joined(separator: "\n")
    }

    func remove(_ file: SharedFile) {
        store?.discard(file, of: share)
        files.removeAll { $0.id == file.id }
    }

    /// Leaves it for the app, which alone reaches the chat.
    func add() {
        guard canAdd, let store, let target else { return }
        do {
            try store.commit(
                SharedContent(
                    id: share, machineID: target.machineID, chatID: target.chatID,
                    text: text.trimmingCharacters(in: .whitespacesAndNewlines), files: files))
            saveProblem = nil
            phase = .waiting
        } catch { saveProblem = error.localizedDescription }
    }

    func cancel() { store?.cancel(share) }
}
