import Foundation
import RuimtePulsar

/// The chats of this device's Home, which no project lists.
struct HomeStanding: Equatable {
    /// The machine Home is on; nil while a person still has to pick one.
    let machineID: String?
    var last: HomeChat?
    var replaced: [HomeChat] = []
    /// The chats of the machines Home was on before, by machine.
    var elsewhere: [String: [HomeChat]] = [:]
}

/// A chat of Home or an agent under it, which no list shows either.
struct HomeAsker: Equatable {
    let chatID: String
    /// What the agent works on, by the name its parent gave it; nil for the chat of Home itself.
    let subagent: String?

    /// The chat of Home and every agent under it, the nearest first.
    static func all(under chatID: String, sources: AgentTree.Sources) -> [HomeAsker] {
        var found = [HomeAsker(chatID: chatID, subagent: nil)]
        var seen: Set = [chatID]
        var next = 0
        while next < found.count {
            let parent = found[next].chatID
            for agent in sources.subagents[parent] ?? [] {
                guard let id = sources.agent(of: AgentCall(agent), in: parent)?.id, seen.insert(id).inserted else {
                    continue
                }
                found.append(HomeAsker(chatID: id, subagent: agent.title))
            }
            next += 1
        }
        return found
    }
}

extension SharedMachineSession {
    func askers(under chatID: String) -> [HomeAsker] {
        HomeAsker.all(under: chatID, sources: .init(tasks: tasks, attention: attention))
    }

    /// Those with a card of Ruimte's own up.
    func cardHolders(under chatID: String) -> [HomeAsker] {
        let holding = Set(proposals.waiting.compactMap(\.chatID))
        return holding.isEmpty ? [] : askers(under: chatID).filter { holding.contains($0.chatID) }
    }

    /// The first that waits on a person. An app an agent asks for leaves its chat running, so a card counts beside the
    /// status. One that is snoozed is quiet here as everywhere, and found only when asked for.
    func asker(under chatID: String, snoozed: Bool = false) -> HomeAsker? {
        let holding = Set(proposals.waiting.compactMap(\.chatID))
        return askers(under: chatID).first {
            (snoozes.standing[$0.chatID] != nil) == snoozed
                && (attention.needsYou($0.chatID) || attention.waits[$0.chatID] != nil || holding.contains($0.chatID))
        }
    }
}

/// Where on Home a chat of this device asks the person something.
enum HomeChatPlace: Equatable {
    case box, needsYou
}

/// The chats of this device's Home by machine. Kept on the device, since a notification may open the app before Home
/// was read.
struct HomeChatMemory {
    private static let key = "ruimte.ios.home.chats"
    private static let box = "box"
    private static let replaced = "replaced"
    private static let project = "project"
    var defaults = UserDefaults.standard

    func keep(_ state: HomeState, on machineID: String) {
        var machines = stored
        let box = [state.chat, state.next].compactMap(\.self)
        let chats = [
            Self.box: box.map(\.chatID), Self.replaced: state.leaving.map(\.chatID),
            // Every chat of Home is in the one project a machine has for chats.
            Self.project: (box + state.leaving).prefix(1).map(\.projectID),
        ]
        guard machines[machineID] != chats else { return }
        machines[machineID] = chats
        defaults.set(machines, forKey: Self.key)
    }

    /// The last chat of a Home first, then the ones it replaced. An earlier version kept no project, which leaves its
    /// id empty here.
    func chats(on machineID: String) -> [HomeChat] {
        guard let chats = stored[machineID] else { return [] }
        let project = chats[Self.project]?.first ?? ""
        return ((chats[Self.box] ?? []) + (chats[Self.replaced] ?? [])).map {
            HomeChat(projectID: project, chatID: $0)
        }
    }

    /// Nil for a chat that is not of this device's Home, nor of an agent one of them started.
    func place(
        of chatID: String, on machineID: String, sources: AgentTree.Sources = .init()
    ) -> HomeChatPlace? {
        guard let chats = stored[machineID] else { return nil }
        func holds(_ list: String) -> Bool {
            (chats[list] ?? []).contains { root in
                HomeAsker.all(under: root, sources: sources).contains { $0.chatID == chatID }
            }
        }
        return holds(Self.box) ? .box : holds(Self.replaced) ? .needsYou : nil
    }

    private var stored: [String: [String: [String]]] {
        defaults.dictionary(forKey: Self.key) as? [String: [String: [String]]] ?? [:]
    }
}
