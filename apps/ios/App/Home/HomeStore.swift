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

/// The Home of this device on one machine: its page, its devices and the way to the one chat behind it.
@MainActor @Observable
final class HomeStore {
    let client: any MachineRequesting
    let device: HomeDevice
    private(set) var state: HomeState?
    private(set) var connected = false
    /// The machine is there but has no Home, so it runs an older Ruimte.
    private(set) var tooOld = false
    /// The last read of the page failed on a link that is up.
    private(set) var unread = false
    private(set) var asking = false
    var taking: HomeTake?
    /// Why what a person asked for did not happen. A read of the page leaves it standing.
    var problem: String?
    /// What a person types before there is a chat, and an example they tapped. The composer of the chat takes it over.
    var draft = ""
    @ObservationIgnored private var watch: MachineSubscription?
    @ObservationIgnored private var blocks: [String: HomeBlock] = [:]
    // The watch itself answers the state, so it is asked in the read and not as the resource's own.
    @ObservationIgnored private lazy var live: LiveResource = LiveResource(
        client: client,
        events: [
            .apply(.homeChanged, raw: { [weak self] in self?.apply($0) }),
            .rejected(.homeChanged) { [weak self] _ in Task { await self?.live.refresh() } },
        ],
        connection: { [weak self] in self?.connected = $0 },
        read: { [weak self] in await self?.load() })

    init(client: any MachineRequesting, device: HomeDevice) {
        self.client = client
        self.device = device
    }

    var document: HomeDocument? { state?.document }

    func start() { live.start() }

    func stop() {
        live.stop()
        let held = watch
        watch = nil
        Task { await held?.release() }
    }

    func refresh() async { await live.refresh() }

    private func load() async {
        tooOld = !client.machineAnswers(.homeWatch)
        guard !tooOld else { return }
        let held = watch ?? client.acquireSubscription(.area(.homeWatch, payload: HomePayload.watch(device)))
        watch = held
        do {
            let answer = try await held.refresh()
            guard !Task.isCancelled else { return }
            apply(answer)
            unread = false
        } catch {
            guard !Task.isCancelled, connected else { return }
            unread = true
        }
    }

    private func apply(_ json: JSONValue) {
        guard let next = HomeState(json), next.deviceID == device.id, next != state else { return }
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
        let block = HomeBlock(card: card, deviceID: device.id, client: client)
        blocks[card.id] = block
        return block
    }

    /// Takes a page over at once where this one is empty, and asks first where something would be lost.
    func requestTake(from entry: HomeDeviceEntry) async {
        guard let document else { return }
        let take = HomeTake(from: entry, baseRev: document.rev)
        if document.isEmpty { await self.take(take) } else { taking = take }
    }

    func take(_ take: HomeTake) async {
        taking = nil
        do {
            let payload = HomePayload.take(from: take.from.id, to: device.id, baseRev: take.baseRev)
            apply(try await client.request(.homeTake, payload: payload))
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
        default: problem = error.localizedDescription
        }
        await refresh()
    }

    /// Has the machine load the chat, which it puts away once it was quiet for a while. A failure shows on the message
    /// that needed it.
    func wake() async {
        guard let chat = state?.chat, let answer = try? await client.request(.homeStart, payload: .object([:])) else {
            return
        }
        // Its view was gone, so the machine made another.
        if let started = HomeChat(answer), started != chat { await refresh() }
    }

    /// Sends the draft as the first question, which makes the chat. Later ones go through the composer of that chat.
    /// Text the machine did not take stands in the draft of the chat, or here while there is none.
    func ask(machineID: String) async {
        let message = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, !asking else { return }
        // Before the chat is there, since its composer takes over whatever still stands here.
        draft = ""
        asking = true
        problem = nil
        defer { asking = false }
        let chat: HomeChat
        do {
            let answer = try await client.request(.homeStart, payload: .object([:]))
            guard let started = HomeChat(answer) else {
                throw MachineClientError.invalid(String(localized: "The machine did not say where the chat is."))
            }
            chat = started
        } catch {
            problem = NewChat.message(for: error)
            draft = message
            return
        }
        do {
            _ = try await client.request(
                .chatSend, payload: .object(["chatId": .string(chat.chatID), "text": .string(message)]))
            AppUsage.count(.messageSent)
        } catch {
            problem = error.localizedDescription
            // A second copy in the draft would be sent again once the first did arrive.
            if !ChatModel.mayHaveArrived(error) {
                let draft = ChatComposition(machineID: machineID, chatID: chat.chatID)
                draft.text = message
                await draft.flush()
            }
        }
        await refresh()
    }
}

/// The block of a card with its model, whose requests go to the version of the card the model holds.
@MainActor final class HomeBlock {
    let model: UiBlockModel
    private let version: Version

    @MainActor private final class Version {
        var card: HomeCard
        init(_ card: HomeCard) { self.card = card }
    }

    init(card: HomeCard, deviceID: String, client: any MachineRequesting) {
        let version = Version(card)
        self.version = version
        model = UiBlockModel(chatID: "", itemID: card.id, block: card.block) { request, payload in
            guard
                let (type, home) = HomePayload.card(
                    version.card, deviceID: deviceID, request: request, payload: payload)
            else { throw MachineClientError.invalid(request.rawValue) }
            return try await client.request(type, payload: home)
        }
    }

    func update(_ card: HomeCard) async {
        version.card = card
        await model.update(block: card.block)
    }
}

/// Which machine keeps the Home of this device, and its page there. With one machine that one; otherwise the one a
/// person picked, remembered here.
@MainActor @Observable
final class HomeModel {
    private(set) var machineID: String?
    private(set) var store: HomeStore?
    /// Here and not on the page, which goes when an iPad shows something else.
    var pager = HomePager()
    private(set) var session: SharedMachineSession?
    @ObservationIgnored private var active = false
    @ObservationIgnored private let defaults: UserDefaults
    private static let machineKey = "ruimte.ios.home.machine"

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    var machineName: String { session.map { $0.endpoint.label ?? $0.machine.name } ?? "" }

    static func machine(among ids: [String], picked: String?) -> String? {
        ids.count == 1 ? ids[0] : picked.flatMap { ids.contains($0) ? $0 : nil }
    }

    func reconcile(runtime: AppRuntime, active: Bool) {
        let id = Self.machine(among: runtime.machines.map(\.id), picked: defaults.string(forKey: Self.machineKey))
        let next = id.flatMap { runtime.session(machineID: $0) }
        if next !== session {
            stop()
            machineID = id
            session = next
            store = next.map { HomeStore(client: $0.rpc, device: .current(defaults: defaults)) }
        }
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
