import Foundation
import Observation
import RuimtePulsar

/// A prompt a person put away for later.
struct ChatStashed: Codable, Equatable, Identifiable, Sendable {
    let id: UUID
    let draft: DraftContent
    /// What was attached. The files themselves are not kept.
    let files: [String]
    /// The chat it was written in, the only one where its quotes still lead to their reply.
    let chatID: String
    let createdAt: Date

    /// Its first line with words, for a row in a menu.
    var title: String { Self.title(of: ChatDraftBody(content: draft).text) }

    static func title(of text: String) -> String {
        let words = text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
        return String((words ?? "").prefix(60))
    }
}

/// The prompts put away on this device, one shelf for every chat, since a prompt often moves to another one.
@MainActor @Observable final class ChatStash {
    static let shared = ChatStash()
    /// Past this the list is an archive nobody reads.
    static let limit = 20

    private(set) var prompts: [ChatStashed]
    @ObservationIgnored private let defaults: UserDefaults
    private static let key = "ruimte.ios.chat.stash"

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        prompts =
            defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([ChatStashed].self, from: $0) } ?? []
    }

    func takes(_ composition: ChatComposition) -> Bool {
        !composition.isBusy && !composition.importing && composition.content != nil
    }

    /// Takes the draft out of the composer. False when it holds nothing to put away.
    @discardableResult func put(_ composition: ChatComposition, at date: Date = .now) -> Bool {
        guard takes(composition), let draft = composition.content else { return false }
        let entry = ChatStashed(
            id: UUID(), draft: draft, files: composition.uploads.map(\.name), chatID: composition.chatID,
            createdAt: date)
        write(Array(([entry] + prompts).prefix(Self.limit)))
        composition.clear()
        return true
    }

    /// Puts a prompt back under what the composer holds, and takes it off the shelf.
    func restore(_ prompt: ChatStashed, in composition: ChatComposition) {
        guard !composition.isBusy else { return }
        composition.add(prompt.draft, ownChat: prompt.chatID == composition.chatID)
        forget(prompt.id)
    }

    func forget(_ id: UUID) { write(prompts.filter { $0.id != id }) }

    private func write(_ next: [ChatStashed]) {
        prompts = next
        defaults.set(try? JSONEncoder().encode(next), forKey: Self.key)
    }
}
