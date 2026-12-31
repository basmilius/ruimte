import Foundation
import Observation
import RuimteIntelligentUI
import RuimtePulsar
import RuimteTransport

/// A page of another device a person wants here, once they said yes to losing the one that stands.
struct HomeTake: Equatable {
    let from: HomeDeviceEntry
    let baseRev: Int
    /// The page here was written while the person decided.
    var changed = false
}

/// What a person left on the Home of one machine. It outlives the store, which goes with the link and while the Home of
/// another machine shows.
@MainActor @Observable
final class HomeKept {
    /// What a person types before there is a chat, and an example they tapped. The composer of the chat takes it over.
    var draft = ""
    /// The first question is on its way, whichever store sent it.
    var asking = false
    let answer: HomeAnswer

    init(machineID: String, defaults: UserDefaults = .standard) {
        answer = HomeAnswer(machineID: machineID, defaults: defaults)
    }

    /// Puts back what did not go out, above what was typed since.
    func restore(_ message: String) {
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        draft = typed.isEmpty ? message : "\(message)\n\n\(draft)"
    }

    /// Adds a suggestion under what is typed, which it never replaces.
    static func adding(_ text: String, to draft: String) -> String {
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        if typed.isEmpty { return text }
        return typed.hasSuffix(text) ? draft : "\(typed)\n\n\(text)"
    }
}

/// The Home of this device on one machine: its page, its devices and the way to the chats behind it.
@MainActor @Observable
final class HomeStore {
    let client: any MachineRequesting
    let machineID: String
    let device: HomeDevice
    private(set) var state: HomeState? {
        didSet { if let state { memory.keep(state, on: machineID) } }
    }
    private(set) var connected = false
    /// The machine knows this device on the link that is up, which it has to before a card asks or answers.
    private(set) var ready = false
    /// The machine is there but has no Home, so it runs an older Ruimte.
    private(set) var tooOld = false
    /// The last read of the page failed on a link that is up.
    private(set) var unread = false
    var asking: Bool { kept.asking }
    /// Why there is no chat for the next question.
    private(set) var unprepared: String?
    /// The chat this link was asked for, which is loaded there and takes a message.
    private(set) var prepared: HomeChat?
    /// The machine was asked to keep the answer and has not said yes yet.
    private(set) var keeping = false
    /// What came with the last changes and is not on screen yet.
    @ObservationIgnored private var arrivals = HomeArrivals()
    var taking: HomeTake?
    /// Why what a person asked for did not happen. A read of the page leaves it standing.
    var problem: String?
    /// Whether the composer has nothing to show, so a line in the tab bar stands in for it.
    var resting = false
    /// The next message goes on in the last chat, which the line in the tab bar says as the composer does.
    var continues = false
    let kept: HomeKept
    var draft: String {
        get { kept.draft }
        set { kept.draft = newValue }
    }
    @ObservationIgnored private var failure: (any Error)?
    /// How many times the machine sent the page by itself.
    @ObservationIgnored private var changes = 0
    @ObservationIgnored private var watch: MachineSubscription?
    @ObservationIgnored private var blocks: [String: HomeBlock] = [:]
    // The watch itself answers the state, so it is asked in the read and not as the resource's own.
    @ObservationIgnored private lazy var live: LiveResource = LiveResource(
        client: client,
        events: [
            .apply(
                .homeChanged,
                raw: { [weak self] in
                    self?.changes += 1
                    self?.apply($0)
                }),
            .rejected(.homeChanged) { [weak self] _ in Task { await self?.live.refresh() } },
        ],
        connection: { [weak self] in
            self?.connected = $0
            self?.ready = false
            self?.prepared = nil
        },
        read: { [weak self] in await self?.load() })

    @ObservationIgnored private let choices: HomeChoices
    @ObservationIgnored private let memory: HomeChatMemory

    init(
        client: any MachineRequesting, machineID: String, device: HomeDevice, kept: HomeKept? = nil,
        choices: HomeChoices = .shared, memory: HomeChatMemory = HomeChatMemory()
    ) {
        self.kept = kept ?? HomeKept(machineID: machineID)
        self.client = client
        self.machineID = machineID
        self.device = device
        self.choices = choices
        self.memory = memory
    }

    var document: HomeDocument? { state?.document }

    func start() { live.start() }

    func stop() {
        live.stop()
        // Nothing says anymore when the link comes and goes, and a card reads on a clock while it is up.
        connected = false
        ready = false
        for block in blocks.values { block.model.stop() }
        let held = watch
        watch = nil
        Task { await held?.release() }
    }

    func refresh() async { await live.refresh() }

    /// A pull reads the page and the live data of every card on screen.
    func pull() async {
        await refresh()
        let reads = blocks.values.map { block in Task { await block.model.refresh() } }
        for read in reads { await read.value }
    }

    private func load() async {
        tooOld = !client.machineAnswers(.homeWatch)
        guard !tooOld else { return }
        let held =
            watch
            ?? client.acquireSubscription(
                LiveWatch(
                    start: .homeWatch, stop: .homeUnwatch, payload: HomePayload.watch(device),
                    stopPayload: .object([:])))
        watch = held
        let seen = changes
        do {
            let answer = try await held.refresh()
            guard !Task.isCancelled else { return }
            apply(answer, askedAt: seen)
            ready = true
            unread = false
            failure = nil
        } catch {
            guard !Task.isCancelled, connected else { return }
            unread = true
            failure = error
        }
    }

    /// Takes the page of an answer, unless one came by itself while the answer was on its way. That one is newer also at
    /// the same rev, which stands still when only the devices or the chat change.
    private func apply(_ answer: JSONValue, askedAt seen: Int) {
        if changes != seen, let state, let next = HomeState(answer), next.document.rev <= state.document.rev { return }
        apply(answer)
    }

    private func apply(_ json: JSONValue) {
        guard let next = HomeState(json), next.deviceID == device.id, next != state else { return }
        arrivals.take(next.document)
        state = next
        let kept = Set(next.document.cards.map(\.id))
        for (id, block) in blocks where !kept.contains(id) {
            block.model.stop()
            blocks.removeValue(forKey: id)
        }
    }

    /// The model of a card's block, kept while the card stands, so paging away and back loses no input.
    func block(for card: HomeCard) -> HomeBlock {
        if let block = blocks[card.id] { return block }
        let block = HomeBlock(
            card: card, deviceID: device.id, client: client
        ) { [choices, machineID] in
            choices.note($0, machineID: machineID, cardID: card.id)
        }
        blocks[card.id] = block
        return block
    }

    func arrives(_ card: HomeCard) -> Bool { arrivals.arrives(card.id) }

    /// How long a card that comes on screen waits for the ones before it; nil for one that was there.
    func enter(_ card: HomeCard) -> Double? { arrivals.enter(card.id) }

    /// The write that last emptied the card to be written anew, after which it comes in again.
    func laid(_ card: HomeCard) -> Int { arrivals.laid(card.id) }

    /// The choice a person sent from this version of the card, in any window.
    func choice(on card: HomeCard) -> JSONValue? { choices.answer(machineID: machineID, card: card) }

    /// Puts an example in the prompt box.
    func suggest(_ question: String) { draft = HomeKept.adding(question, to: draft) }

    /// Takes a page over at once where this one is empty, and asks first where something would be lost.
    func requestTake(from entry: HomeDeviceEntry) async {
        guard let state else { return }
        let take = HomeTake(from: entry, baseRev: state.document.rev)
        if state.knownEmpty { await self.take(take) } else { taking = take }
    }

    func take(_ take: HomeTake) async {
        taking = nil
        let seen = changes
        do {
            let payload = HomePayload.take(from: take.from.id, to: device.id, baseRev: take.baseRev)
            apply(try await client.request(.homeTake, payload: payload), askedAt: seen)
            problem = nil
        } catch {
            guard error.machineCode == .revConflict else {
                await refused(take.from, by: error)
                return
            }
            await refresh()
            guard let document else { return }
            taking = HomeTake(from: take.from, baseRev: document.rev, changed: true)
        }
    }

    func forget(_ entry: HomeDeviceEntry) async {
        do {
            _ = try await client.request(.homeForget, payload: HomePayload.forget(entry.id))
            problem = nil
            await refresh()
        } catch {
            await refused(entry, by: error)
        }
    }

    /// The list of devices the person chose from may be behind, so it is read again.
    private func refused(_ entry: HomeDeviceEntry, by error: any Error) async {
        switch error.machineCode {
        case .deviceInUse: problem = String(localized: "\(entry.name) has Home open now.")
        case .nothingToTake: problem = String(localized: "The Home of \(entry.name) is empty.")
        case .deviceNotFound: problem = String(localized: "\(entry.name) has no Home here anymore.")
        default: problem = Self.message(for: error)
        }
        await refresh()
    }

    static func message(for error: any Error) -> String {
        error.machineCode == .homeUnreadable
            ? String(localized: "This machine could not read your Home.") : NewChat.message(for: error)
    }

    /// Makes the chat for the next question before there is one, so the prompt box has the model and the rest from the
    /// start, and has the machine load it on every link. This sends the agent nothing. Where it fails the box still
    /// takes a question, which tries again.
    func keepNext() async {
        guard connected, !tooOld, prepared == nil || prepared != state?.next else { return }
        do {
            try await prepare()
        } catch {
            guard !Task.isCancelled, connected else { return }
            unprepared = Self.message(for: error)
        }
    }

    /// Has the next question go to another CLI, which takes another chat.
    func switchNext(to provider: String, model: String) async {
        do { try await prepare(provider: provider, model: model) } catch { problem = Self.message(for: error) }
    }

    /// The empty chat for the next question, loaded so it takes a message.
    @discardableResult private func prepare(provider: String? = nil, model: String? = nil) async throws -> HomeChat {
        try await meet()
        let chat = try Self.chat(
            await client.request(.homePrepare, payload: HomePayload.prepare(provider: provider, model: model)))
        prepared = chat
        unprepared = nil
        return chat
    }

    /// Has the machine load the chat of the last question, which it puts away once it was quiet for a while, and says
    /// which chat that is: where its view was gone the machine makes another.
    @discardableResult func wake() async throws -> HomeChat? {
        // A new link knows nothing of a chat until the page came.
        try await meet()
        guard let chat = state?.chat else { return nil }
        let started = try await startChat()
        if started != chat {
            state?.chat = started
            await refresh()
        }
        return started
    }

    /// Asks what stands in the composer of the empty chat. Where another chat took its place, that one is asked.
    func ask(_ delivery: ChatDelivery?, in model: ChatModel) async throws {
        var next: HomeChat?
        var typing = false
        let replaced = DraftFailure(String(localized: "Your Home has a new conversation. Send your message again."))
        await model.send(delivery) {
            do { next = try await self.prepare() } catch { throw DraftFailure(Self.message(for: error)) }
            // The message is taken out by now, so this is what came after it, which nobody sent yet.
            typing = model.composition.hasContent
            if next?.chatID != model.chatID { throw replaced }
        }
        guard let next, next.chatID != model.chatID, model.composition.hasContent else { return }
        // The box says it in a line of its own, which stays when another composer takes over.
        model.sendProblem = nil
        // Its files move along with the box (`HomeBoxChats.carry`), and the person sends them there.
        guard model.attachments.isEmpty, !typing else { throw replaced }
        handOver(model)
        await ask()
    }

    /// Goes on in the chat of the last question. Where another chat took its place the message goes, files and all, to
    /// the composer that takes over from the one it was typed in: the one the box turns to, or that of the new chat.
    /// Throws when it did not go out for that.
    func send(_ delivery: ChatDelivery?, in model: ChatModel, atBox: Bool = true) async throws {
        let replaced = DraftFailure(String(localized: "Your Home has a new conversation. Send your message again."))
        await model.send(delivery) {
            let chat: HomeChat?
            do { chat = try await self.wake() } catch { throw DraftFailure(Self.message(for: error)) }
            if let chat, chat.chatID != model.chatID { throw replaced }
        }
        guard let chat = state?.chat, chat.chatID != model.chatID, !model.composition.isEmpty else { return }
        let uncertain = model.sendUncertain
        model.sendProblem = nil
        let successor = atBox ? state?.next ?? chat : chat
        await model.composition.move(to: ChatDraftInbox.draft(machineID: machineID, chatID: successor.chatID)).value
        // One that may have arrived is held in the composer it moved to, which says so and has the buttons to go on.
        if uncertain { return }
        // Whoever sent it shows what is thrown here.
        throw replaced
    }

    /// Whether the last answer can go on the page. One that was asked for already waits its turn on the machine.
    var keepable: Bool {
        connected && !keeping && !kept.answer.keepWaits && !kept.answer.working
            && kept.answer.exchange?.answered == true
    }

    /// Asks the agent of the last question to make a card of its answer, and takes the thread on screen to its end.
    func keepAnswer(in model: ChatModel?) async throws {
        guard !keeping, !kept.answer.keepWaits else { return }
        // Read before the waits, in which another answer may take the place of the one the person kept.
        let keepID = kept.answer.exchange?.newKeepID()
        keeping = true
        defer { keeping = false }
        guard let chat = try await wake() else { return }
        var message: [String: JSONValue] = [
            "chatId": .string(chat.chatID),
            "text": .string(String(localized: "Keep this answer on Home as a card.")),
        ]
        if let keepID { message["requestId"] = .string(keepID) }
        let answer = try await client.request(.chatSend, payload: .object(message))
        if let model, model.chatID == chat.chatID { model.presentation.sent(answer) }
        AppUsage.count(.messageSent)
    }

    func stopAnswer() async {
        guard let chat = state?.chat else { return }
        do {
            _ = try await client.request(.chatCancel, payload: .object(["chatId": .string(chat.chatID)]))
        } catch { problem = Self.message(for: error) }
    }

    /// Leaves what is typed in a chat that made place for another to the composer of that one, but not its attachments.
    func handOver(_ model: ChatModel) {
        guard !model.draft.isEmpty else { return }
        draft = HomeKept.adding(model.draft, to: draft)
        model.draft = ""
    }

    /// The machine starts the chat for the device it knows on this link.
    private func meet() async throws {
        if !ready { await refresh() }
        guard ready else { throw failure ?? MachineClientError.disconnected }
    }

    private func startChat() async throws -> HomeChat {
        try await meet()
        return try Self.chat(await client.request(.homeStart, payload: .object([:])))
    }

    private static func chat(_ answer: JSONValue) throws -> HomeChat {
        guard let chat = HomeChat(answer) else {
            throw MachineClientError.invalid(String(localized: "The machine did not say where the chat is."))
        }
        return chat
    }

    /// Sends the draft as a question while no composer of a chat stands in the box. Text the machine did not take stands
    /// in the draft of the chat it went to, or here while there is none.
    func ask() async {
        let message = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, !asking else { return }
        // Before the chat is there, since its composer takes over whatever still stands here.
        draft = ""
        kept.asking = true
        problem = nil
        defer { kept.asking = false }
        let chat: HomeChat
        do {
            chat = try await prepare()
        } catch {
            problem = Self.message(for: error)
            kept.restore(message)
            return
        }
        do {
            _ = try await client.request(
                .chatSend, payload: .object(["chatId": .string(chat.chatID), "text": .string(message)]))
            AppUsage.count(.messageSent)
        } catch {
            // The composer holds back what may have arrived after all, and says so itself.
            let uncertain = ChatModel.mayHaveArrived(error)
            let kept = await NotificationReply.keep(
                message, uncertain: uncertain, in: ChatDraftInbox.draft(machineID: machineID, chatID: chat.chatID))
            if !kept { self.kept.restore(message) }
            if !kept || !uncertain { problem = error.localizedDescription }
            // A link that went down brings no page that names the chat, and the text stands in its composer.
            state?.next = chat
        }
        await refresh()
    }
}

/// The choices a person sent from cards. They outlive the page and its stores, so a card that comes back in another
/// window or after another machine kept Home does not offer an answered choice again.
@MainActor @Observable
final class HomeChoices {
    static let shared = HomeChoices()
    private var answers: [String: JSONValue] = [:]

    func note(_ answer: JSONValue, machineID: String, cardID: String) { answers[Self.key(machineID, cardID)] = answer }

    /// What `UiBlockModel.update` takes as its answer; nil once the card says something else.
    func answer(machineID: String, card: HomeCard) -> JSONValue? {
        guard let answer = answers[Self.key(machineID, card.id)], answer["revision"] == card.block["revision"] else {
            return nil
        }
        return answer
    }

    private static func key(_ machineID: String, _ cardID: String) -> String { "\(machineID):\(cardID)" }
}

/// The block of a card with its model, whose requests go to the version of the card the model holds.
@MainActor final class HomeBlock {
    let model: UiBlockModel
    private let version: Version

    @MainActor private final class Version {
        var card: HomeCard
        weak var model: UiBlockModel?
        /// The press whose answer never came, and the id it went under. The same press again is a repeat to the
        /// machine, which may have taken the first.
        var unanswered: (press: JSONValue, id: String)?
        init(_ card: HomeCard) { self.card = card }

        func requestID(for press: JSONValue) -> String {
            if let unanswered, unanswered.press == press { return unanswered.id }
            return UUID().uuidString.lowercased()
        }
    }

    init(
        card: HomeCard, deviceID: String, client: any MachineRequesting,
        chosen: @escaping @MainActor (JSONValue) -> Void
    ) {
        let version = Version(card)
        self.version = version
        model = UiBlockModel(chatID: "", itemID: card.id, block: card.block, reopens: true) { request, payload in
            // The place of a row in a live list says nothing about which row it is, so the press holds what it showed.
            let press: [String: JSONValue] = [
                "revision": payload["revision"] ?? .null, "choiceId": payload["choiceId"] ?? .null,
                "values": payload["values"] ?? .object([:]),
                "shown": payload["choiceId"]?.stringValue.flatMap { version.model?.shown(choice: $0) } ?? .null,
                "says": payload["choiceId"]?.stringValue.flatMap { version.model?.says(choice: $0) } ?? .null,
            ]
            let id = version.requestID(for: .object(press))
            guard
                let (type, home) = HomePayload.card(
                    version.card, deviceID: deviceID, request: request, payload: payload, requestID: id)
            else { throw MachineClientError.invalid(request.rawValue) }
            guard type == .homeChoose else { return try await client.request(type, payload: home) }
            do {
                let response = try await client.request(type, payload: home)
                version.unanswered = nil
                let state = response["queued"]?.boolValue == true ? "queued" : "sent"
                chosen(.object(press.merging(["state": .string(state)]) { _, new in new }))
                return response
            } catch {
                version.unanswered = ChatModel.mayHaveArrived(error) ? (.object(press), id) : nil
                throw error
            }
        }
        version.model = model
    }

    func update(_ card: HomeCard, answered: JSONValue? = nil) async {
        version.card = card
        await model.update(block: card.block, answered: answered)
    }
}

/// Which machine keeps the Home of this device, and its page there. With one machine that one; otherwise the one a
/// person picked, remembered here.
@MainActor @Observable
final class HomeModel {
    private(set) var machineID: String?
    private(set) var store: HomeStore?
    /// Here and not on the page, which goes when an iPad shows something else.
    var pager: HomePager
    /// Whether the person types in the prompt box, which a tap on the field in the tab bar starts.
    var typing = false
    /// How much of the title in the bar shows; it comes as the page starts to scroll.
    var titleOpacity = 0.0
    private(set) var session: SharedMachineSession?
    /// The chats of the machines Home was on before, which may still wait on the person.
    private var elsewhere: [String: [HomeChat]] = [:]
    @ObservationIgnored private var kept: [String: HomeKept] = [:]
    @ObservationIgnored private var active = false
    @ObservationIgnored private let defaults: UserDefaults
    private static let machineKey = "ruimte.ios.home.machine"

    init(own: Bool = true, defaults: UserDefaults = .standard) {
        pager = HomePager(own: own)
        self.defaults = defaults
    }

    /// The machine of this Home while its columns say that it is away.
    var away: String? { if case .away = HomeAgentState(self) { machineID } else { nil } }

    /// Nil until its page was read once, unless Home was on another machine before.
    var standing: HomeStanding? {
        let state = store?.state
        guard state != nil || !elsewhere.isEmpty else { return nil }
        return HomeStanding(
            machineID: machineID, last: state?.chat, replaced: state?.leaving ?? [], elsewhere: elsewhere)
    }

    var machineName: String { session.map { $0.endpoint.label ?? $0.machine.name } ?? "" }

    /// Whether there is a prompt box to type in.
    var takesQuestions: Bool { session != nil && store?.tooOld == false }

    /// Whether a person has to pick the machine of this Home first.
    func asksMachine(_ runtime: AppRuntime) -> Bool { session == nil && runtime.machines.count > 1 }

    static func machine(among ids: [String], picked: String?) -> String? {
        ids.count == 1 ? ids[0] : picked.flatMap { ids.contains($0) ? $0 : nil }
    }

    func reconcile(runtime: AppRuntime, active: Bool) {
        let id = Self.machine(among: runtime.machines.map(\.id), picked: defaults.string(forKey: Self.machineKey))
        let next = id.flatMap { runtime.session(machineID: $0) }
        if next !== session {
            store?.kept.answer.leave()
            stop()
            machineID = id
            session = next
            store = next.map {
                HomeStore(
                    client: $0.rpc, machineID: $0.machine.id, device: .current(defaults: defaults),
                    kept: left(on: $0.machine.id), memory: HomeChatMemory(defaults: defaults))
            }
        }
        let memory = HomeChatMemory(defaults: defaults)
        let others = runtime.machines.map(\.id).filter { $0 != id }.map { ($0, memory.chats(on: $0)) }
        let before = Dictionary(uniqueKeysWithValues: others.filter { !$0.1.isEmpty })
        if elsewhere != before { elsewhere = before }
        guard active != self.active else { return }
        self.active = active
        if active {
            session?.retain()
            store?.start()
        } else {
            store?.stop()
            session?.release()
        }
    }

    private func left(on machineID: String) -> HomeKept {
        let left = kept[machineID] ?? HomeKept(machineID: machineID, defaults: defaults)
        kept[machineID] = left
        return left
    }

    func pick(_ machineID: String, runtime: AppRuntime) {
        defaults.set(machineID, forKey: Self.machineKey)
        reconcile(runtime: runtime, active: true)
    }

    func stop() {
        guard active else { return }
        active = false
        store?.stop()
        session?.release()
    }
}
