import Foundation
import Observation
import RuimtePulsar
import RuimteShared
import RuimteTransport

enum DraftChoice { case mine, theirs, both }

/// The drafts of one machine's chats on every device of the person. The copy on this iPhone stays the source: a change
/// goes to the machine once the typing pauses, and what another device saved replaces the copy here only when nothing
/// was typed here since the two were last the same. Mirrors the desktop's `draft-sync.ts`.
@MainActor @Observable final class DraftSync {
    /// How long a person has to stop typing before their draft leaves, and before another one may take its place.
    static let pauseMilliseconds = 1_000.0
    /// `DRAFT_LIMITS.bytes`. A longer draft stays on this iPhone.
    static let maxBytes = 64 * 1024

    private final class Shown {
        weak var composition: ChatComposition?

        init(_ composition: ChatComposition) { self.composition = composition }
    }

    private final class Entry {
        weak var sync: DraftSync?

        init(_ sync: DraftSync) { self.sync = sync }
    }

    private static var started: [String: Entry] = [:]

    /// What another device saved while something else stands here, until a person chooses. By chat.
    private(set) var conflicts: [String: StoredDraft] = [:]
    /// The draft in the composer came from another device and nobody touched it since. By chat.
    private(set) var arrived: [String: StoredDraft] = [:]
    @ObservationIgnored private let client: any MachineRequesting
    @ObservationIgnored private let machineID: String
    @ObservationIgnored private let scheduler: any TransportScheduling
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let root: URL?
    @ObservationIgnored private var held: [String: StoredDraft] = [:] {
        didSet {
            let next = Set(held.values.filter { $0.draft != nil }.map(\.chatId))
            if next != holding { holding = next }
        }
    }
    /// The chats the machine holds a draft of, for the mark beside them in a list.
    private(set) var holding: Set<String> = []
    @ObservationIgnored private var shown: [String: Shown] = [:]
    @ObservationIgnored private var pauses: [String: () -> Void] = [:]
    @ObservationIgnored private var sending: [String: Task<Void, Never>] = [:]
    /// The chats whose draft changed here and has not reached the machine, by id alone, so a change made while the link
    /// was down leaves on the next one, also when the chat is not opened again.
    @ObservationIgnored private var unsent: Set<String> {
        didSet { if unsent != oldValue { defaults.set(unsent.sorted(), forKey: unsentKey) } }
    }
    /// Whether the machine listed its drafts on this link. Before that, what it holds is not known.
    private(set) var listed = false
    @ObservationIgnored private var listing = false
    /// Something changed while the list was read, which nothing brings up again if that read fails.
    @ObservationIgnored private var missed = false
    @ObservationIgnored private var linked = false
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private lazy var live = LiveResource(
        client: client,
        events: [.apply(.draftChanged, as: StoredDraft.self) { [weak self] in self?.receive($0) }],
        connection: { [weak self] in
            self?.linkChanged()
            self?.linked = $0
        },
        read: { [weak self] in await self?.refresh() })

    private var unsentKey: String { "ruimte.ios.unsentDrafts.\(machineID)" }

    /// The running sync of a machine. A composition only knows its machine by id.
    static func of(_ machineID: String) -> DraftSync? { started[machineID]?.sync }

    init(
        client: any MachineRequesting, machineID: String, scheduler: any TransportScheduling = TaskTransportScheduler(),
        defaults: UserDefaults = .standard, root: URL? = nil
    ) {
        self.client = client
        self.machineID = machineID
        self.scheduler = scheduler
        self.defaults = defaults
        self.root = root
        unsent = Set(defaults.stringArray(forKey: "ruimte.ios.unsentDrafts.\(machineID)") ?? [])
    }

    func start() {
        guard !live.isStarted else { return }
        Self.started[machineID] = Entry(self)
        live.start()
    }

    func stop() {
        guard live.isStarted else { return }
        live.stop()
        linkChanged()
        for pause in pauses.values { pause() }
        pauses = [:]
        held = [:]
        conflicts = [:]
        arrived = [:]
        if Self.of(machineID) === self { Self.started[machineID] = nil }
    }

    func composition(_ chatID: String) -> ChatComposition? { shown[chatID]?.composition }

    /// The composer of a chat came on screen, or something is about to be added to its draft.
    func show(_ composition: ChatComposition) {
        shown = shown.filter { $0.value.composition != nil }
        shown[composition.chatID] = Shown(composition)
        settle(composition.chatID)
    }

    /// A person changed the draft here. One that was sent or emptied leaves at once, since nothing more is coming.
    func changed(_ composition: ChatComposition) {
        let chatID = composition.chatID
        unsent.insert(chatID)
        arrived[chatID] = nil
        pauses.removeValue(forKey: chatID)?()
        pauses[chatID] = scheduler.after(milliseconds: composition.hasContent ? Self.pauseMilliseconds : 0) {
            [weak self] in
            self?.pauses[chatID] = nil
            self?.settle(chatID)
        }
    }

    func choose(_ choice: DraftChoice, chatID: String) {
        guard let theirs = conflicts[chatID], let composition = opened(chatID) else { return }
        pauses.removeValue(forKey: chatID)?()
        conflicts[chatID] = nil
        switch choice {
        case .theirs:
            take(theirs, in: composition)
            return
        case .both: composition.join(theirs.draft, rev: theirs.rev)
        case .mine: composition.base = ChatDraftBase(rev: theirs.rev, draft: theirs.draft)
        }
        unsent.insert(chatID)
        settle(chatID)
    }

    /// Sends what waits for a pause in the typing, and returns once the machine answered or the link is gone. For an
    /// app that leaves the screen.
    func finish() async {
        for (chatID, pause) in pauses {
            pause()
            pauses[chatID] = nil
            settle(chatID)
        }
        for send in Array(sending.values) { await send.value }
    }

    /// Whether a list marks the chat as having a draft: the one on the machine, unless what is saved here is newer.
    func holdsDraft(_ chatID: String, saved: ChatDraftRecord?) -> Bool {
        guard let theirs = held[chatID], !unsent.contains(chatID) else { return saved?.holdsMessage == true }
        return theirs.draft != nil || saved?.uploads.isEmpty == false || saved?.leaving?.isEmpty == false
    }

    private func linkChanged() {
        generation += 1
        linked = false
        listed = false
        listing = false
        sending = [:]
    }

    private func opened(_ chatID: String) -> ChatComposition? {
        composition(chatID) ?? ChatDraftInbox.opened(machineID: machineID, chatID: chatID)
    }

    private func receive(_ draft: StoredDraft) {
        guard draft.rev > held[draft.chatId]?.rev ?? -1 else { return }
        held[draft.chatId] = draft
        settle(draft.chatId)
    }

    private func refresh() async {
        guard client.machineAnswers(.draftList), client.machineAnswers(.draftSet) else { return }
        guard !listing else {
            missed = true
            return
        }
        let current = generation
        let before = held
        listing = true
        missed = false
        defer {
            if current == generation {
                listing = false
                if !listed && missed { Task { await refresh() } }
            }
        }
        guard
            let answer = try? await client.request(.draftList, payload: .object([:]))
                .decoded(as: DraftListResult.self), current == generation
        else { return }
        var drafts = Dictionary(answer.drafts.map { ($0.chatId, $0) }) { $0.rev > $1.rev ? $0 : $1 }
        // A save told while the list was on its way is the newer of the two, also of a chat the list does not name yet.
        for (chatID, draft) in held where draft.rev > drafts[chatID]?.rev ?? before[chatID]?.rev ?? -1 {
            drafts[chatID] = draft
        }
        held = drafts
        listed = true
        for chatID in unsent.union(shown.keys) { settle(chatID) }
    }

    /// Brings the copy here and the one on the machine together, unless a person is typing or a save is on its way.
    private func settle(_ chatID: String) {
        guard listed else {
            // The read at the start of this link failed, or is still on its way.
            if linked { Task { await refresh() } }
            return
        }
        guard pauses[chatID] == nil, sending[chatID] == nil else { return }
        let open = opened(chatID)
        // A chat nobody has open follows once it is opened. Only what was typed in it here leaves without that.
        guard open != nil || unsent.contains(chatID) else { return }
        let composition = open ?? ChatComposition(machineID: machineID, chatID: chatID, root: root)
        guard !composition.restoreFailed, !composition.isBusy else { return }
        let mine = composition.content
        let base = composition.base
        guard let theirs = held[chatID] else {
            if let mine { send(mine, of: composition, over: nil) } else { unsent.remove(chatID) }
            return
        }
        if Self.same(mine, theirs.draft) {
            settled(composition, over: ChatDraftBase(rev: theirs.rev, draft: mine))
        } else if let base, base.rev == theirs.rev {
            conflicts[chatID] = nil
            if Self.same(mine, base.draft) {
                unsent.remove(chatID)
            } else {
                send(mine, of: composition, over: theirs.rev)
            }
        } else if mine == nil || (base != nil && Self.same(mine, base?.draft)) {
            if open == nil { unsent.remove(chatID) } else { take(theirs, in: composition) }
        } else if theirs.draft == nil {
            // Sent over there, and what was typed here since is something else.
            conflicts[chatID] = nil
            send(mine, of: composition, over: theirs.rev)
        } else if open != nil {
            conflicts[chatID] = theirs
        }
    }

    private func settled(_ composition: ChatComposition, over base: ChatDraftBase) {
        conflicts[composition.chatID] = nil
        unsent.remove(composition.chatID)
        guard composition.base != base else { return }
        composition.base = base
        Task { await composition.flush() }
    }

    private func take(_ theirs: StoredDraft, in composition: ChatComposition) {
        composition.take(theirs.draft, rev: theirs.rev)
        conflicts[theirs.chatId] = nil
        arrived[theirs.chatId] = theirs.draft == nil ? nil : theirs
        unsent.remove(theirs.chatId)
        Task { await composition.flush() }
    }

    private func send(_ draft: DraftContent?, of composition: ChatComposition, over rev: Int64?) {
        // It stays on this iPhone, as every draft did before.
        guard let size = try? JSONEncoder().encode(draft).count, size <= Self.maxBytes else { return }
        let chatID = composition.chatID
        let files = composition.uploads.count
        var payload: [String: JSONValue] = [
            "chatId": .string(chatID), "baseRev": rev.map { .number(Double($0)) } ?? .null, "draft": .null,
        ]
        if let draft, let value = try? JSONValue(encoding: draft) {
            payload["draft"] = value
            if files > 0 { payload["files"] = .number(Double(files)) }
        }
        let current = generation
        sending[chatID] = Task {
            do {
                let answer = try await client.request(.draftSet, payload: .object(payload))
                    .decoded(as: DraftSetResult.self)
                guard current == generation else { return }
                // One told by an event meanwhile may already be newer than this answer.
                if answer.current.rev >= held[chatID]?.rev ?? 0 { held[chatID] = answer.current }
                if answer.saved {
                    let now = opened(chatID) ?? composition
                    now.base = ChatDraftBase(rev: answer.current.rev, draft: draft)
                    await now.flush()
                    guard current == generation else { return }
                }
                sending[chatID] = nil
                // Refused over the very save it named: asking again would only repeat it.
                if answer.saved || answer.current.rev != rev { settle(chatID) }
            } catch {
                guard current == generation else { return }
                sending[chatID] = nil
                // No open project has the chat, so there is nobody to keep a draft for.
                if case .server("node-not-found", _)? = error as? MachineClientError { unsent.remove(chatID) }
            }
        }
    }

    /// The names a pick was spelled with stand in the text, so they count for nothing on their own. The words of a quote
    /// do too, and a machine from before `quotes` drops their places, so comparing those would save without end.
    private static func same(_ first: DraftContent?, _ second: DraftContent?) -> Bool {
        guard let first, let second else { return first == nil && second == nil }
        return ChatDraftBody(content: first).text == ChatDraftBody(content: second).text
            && Set(first.mentions ?? []) == Set(second.mentions ?? [])
            && Set(first.skills ?? []) == Set(second.skills ?? [])
            && Set(first.chats ?? []) == Set(second.chats ?? [])
            && Set(first.references ?? []) == Set(second.references ?? [])
    }
}
