import Foundation
import RuimteShared

/// Puts what a person shared in the draft of the chat they picked, and only then clears it from the app group.
@MainActor final class ShareLanding {
    static let shared = ShareLanding(store: ShareStore())
    /// A person who opens the app this soon after sharing comes for that chat.
    static let opensWithin: TimeInterval = 10 * 60

    /// Nil in a build without the app group.
    private let store: ShareStore?
    private let draftRoot: URL?
    private var landing = Set<UUID>()
    private var opened = Set<UUID>()

    init(store: ShareStore?, draftRoot: URL? = nil) {
        self.store = store
        self.draftRoot = draftRoot
    }

    /// Lands everything that waits. Answers the share made just now, whose chat the app opens once, also when its
    /// draft has no room, since the composer says so.
    func landAll(now: Date = .now) async -> SharedContent? {
        guard let store else { return nil }
        store.sweep(now: now)
        let waiting = store.waiting()
        for share in waiting where landing.insert(share.id).inserted {
            await land(share, store: store)
            landing.remove(share.id)
        }
        guard let last = waiting.last, now.timeIntervalSince(last.createdAt) < Self.opensWithin,
            opened.insert(last.id).inserted
        else { return nil }
        return last
    }

    /// Lands what waits for the chat on screen, for a share its draft had no room for or was held from earlier.
    func land(in composition: ChatComposition, machineID: String, chatID: String) async {
        guard let store, !composition.isHeld else { return }
        for share in store.waiting() where share.machineID == machineID && share.chatID == chatID {
            guard landing.insert(share.id).inserted else { continue }
            await land(share, store: store)
            landing.remove(share.id)
        }
    }

    private func land(_ share: SharedContent, store: ShareStore) async {
        while true {
            let draft = ChatDraftInbox.draft(machineID: share.machineID, chatID: share.chatID, root: draftRoot)
            guard !draft.isHeld else { return }
            do {
                try await draft.add(share, file: { store.url(of: $0, in: share.id) })
            } catch {
                draft.problem = String(
                    localized: "What you shared does not fit in this message yet. \(error.localizedDescription)")
                return
            }
            // A chat that opened meanwhile read the draft from before this, and would write over it.
            if ChatDraftInbox.isOpen(draft, machineID: share.machineID, chatID: share.chatID) { break }
        }
        try? store.remove(share.id)
    }
}
