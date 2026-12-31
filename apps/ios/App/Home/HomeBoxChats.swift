import Observation
import RuimtePulsar
import SwiftUI

/// The chat of the last question, with what it and the chats it opened ask the person.
@MainActor final class HomeLastChat {
    let model: ChatModel
    let prompts: ChatPromptState
    let feed: ChatPromptFeed

    init(model: ChatModel, session: SharedMachineSession) {
        self.model = model
        prompts = ChatPromptState(machineID: model.machineID, chatID: model.chatID, drafts: .shared)
        feed = ChatPromptFeed(session: session)
    }
}

/// The two chats at the prompt box: the one of the last question, whose answer stands over the box, and the empty one
/// for the next, whose composer the box shows. A question takes the empty one, so another follows at once. While a card
/// of the last one waits, the box shows that one, since another question would take the card away.
@MainActor @Observable
final class HomeBoxChats {
    private(set) var last: HomeLastChat?
    /// The chat whose composer the box shows. It stays until the one after it was read, so the box never loses its
    /// controls between two questions.
    private(set) var boxed: ChatModel?
    /// The chat the box goes to.
    private var coming: ChatModel?
    /// The last chat and the one for the next question, as the page names them now.
    private var current: Set<String> = []
    /// A card of the last chat, or of an agent under it, waits on the person.
    private var held = false
    /// Whether a message goes on in the last chat.
    var continues: Bool { held && boxed != nil && boxed === last?.model }
    @ObservationIgnored private let session: SharedMachineSession
    @ObservationIgnored private var models: [String: ChatModel] = [:]

    init(session: SharedMachineSession) { self.session = session }

    /// Whether the box may go to the chat that comes. What is on its way out still belongs to the one it has.
    var turns: Bool {
        guard let coming, coming !== boxed else { return false }
        return boxed == nil || (coming.info != nil && boxed?.sending == false)
    }

    func follow(chat: HomeChat?, next: HomeChat?, held: Bool) {
        self.held = held
        let before = coming
        current = Set([chat, next].compactMap { $0?.chatID })
        if last?.model.chatID != chat?.chatID {
            last?.feed.stop()
            last = chat.map { HomeLastChat(model: hold($0.chatID), session: session) }
        }
        coming = (held ? chat ?? next : next ?? chat).map { hold($0.chatID) }
        // Replaced before the box got to it, with what already went there.
        if let before, let coming, before !== coming, before !== boxed, !current.contains(before.chatID) {
            Self.carry(from: before, to: coming, joining: true)
        }
        turn()
    }

    func turn() {
        if turns, let coming {
            // Nobody comes back to a chat that was replaced, so nothing may stay behind in it.
            if let boxed { Self.carry(from: boxed, to: coming, joining: !current.contains(boxed.chatID)) }
            boxed = coming
        }
        let standing = [last?.model, coming, boxed].compactMap(\.self)
        for (id, model) in models where !standing.contains(where: { $0 === model }) {
            models.removeValue(forKey: id)
            session.releaseChat(model)
        }
    }

    /// Leaves a command about a thread in the composer of the last chat. While a card holds the box, it was typed there.
    func passOn(_ command: String, from model: ChatModel) {
        guard let last = last?.model, last !== model else { return }
        if !last.composition.hasContent { last.draft = command }
        model.draft = ""
    }

    /// Reads what the machine refused to say before it had the chat loaded.
    func attach() {
        for model in models.values where !model.isAttached { model.attach() }
    }

    /// Lets the last chat go while Home is away. The one in the box stays, or its composer would be made anew in the
    /// middle of the way back.
    func rest() {
        last?.feed.stop()
        last = nil
        coming = boxed
        turn()
    }

    func letGo() {
        rest()
        models.values.forEach(session.releaseChat)
        models = [:]
        boxed = nil
        coming = nil
    }

    isolated deinit { letGo() }

    /// Takes the chat the session holds, so the draft here is the one every other screen of it has.
    private func hold(_ id: String) -> ChatModel {
        if let model = models[id] { return model }
        let model = session.retainChat(ChatModel(client: session.rpc, chatID: id, machineID: session.machine.id))
        model.steersByDefault = { [weak session] in session?.icons.steerMessages ?? false }
        model.ruimteSkills = { [weak session] in session?.skills.skills ?? [] }
        models[id] = model
        return model
    }

    /// What a person typed while the box went on to another chat is meant for their next question. A message that may
    /// have arrived stays with the chat it went to. `joining` takes that one along too, and puts all of it above what
    /// stands in the other already.
    static func carry(from: ChatModel, to: ChatModel, joining: Bool = false) {
        guard !from.composition.isEmpty, joining || (!from.sendUncertain && !to.composition.hasContent) else { return }
        from.composition.move(to: to.composition)
    }
}
