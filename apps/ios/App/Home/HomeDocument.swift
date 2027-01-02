import Foundation
import RuimtePulsar
import UIKit

/// A card an agent wrote. Its block stays as the wire has it, since `UiBlockModel` reads it whole.
struct HomeCard: Identifiable, Equatable {
    enum Column { case first, second }

    let id: String
    let column: Column
    let wide: Bool
    let title: String
    let detail: String?
    let note: String?
    let icon: String?
    let tone: UiTone
    let projectID: String?
    /// The agent gave it a place and still writes what it says, so its block is empty.
    let pending: Bool
    let block: JSONValue
    let revision: String

    /// Nil for a card this app cannot read, which leaves the others standing.
    init?(_ json: JSONValue) {
        guard let id = json["id"]?.stringValue, let title = json["title"]?.stringValue, let block = json["block"],
            let revision = json["revision"]?.stringValue
        else { return nil }
        self.id = id
        self.title = title
        self.block = block
        self.revision = revision
        column = json["column"]?.stringValue == "second" ? .second : .first
        wide = json["wide"]?.boolValue == true
        detail = json["detail"]?.words
        note = json["note"]?.words
        icon = json["icon"]?.words
        tone = json["tone"]?.stringValue.flatMap(UiTone.init(rawValue:)) ?? .neutral
        projectID = json["projectId"]?.stringValue
        pending = json["pending"]?.boolValue == true
    }
}

extension JSONValue {
    /// The text without the space around it; nil for one an agent left blank.
    fileprivate var words: String? {
        guard let text = stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    /// Epoch milliseconds as a moment.
    fileprivate var moment: Date? { numberValue.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

struct HomeHeading: Equatable {
    let title: String
    let from: String?
    let routine: Bool
    /// When it was written; nil from a machine that only says when the page changed.
    let at: Date?

    init?(_ json: JSONValue?) {
        guard let title = json?["title"]?.words else { return nil }
        self.title = title
        from = json?["from"]?.words
        routine = json?["routine"]?.boolValue == true
        at = json?["at"]?.moment
    }
}

struct HomeDocument: Equatable {
    let rev: Int
    let updatedAt: Date?
    let heading: HomeHeading?
    let cards: [HomeCard]

    init(_ json: JSONValue?) {
        rev = Int(json?["rev"]?.numberValue ?? 0)
        updatedAt = json?["updatedAt"]?.moment
        heading = HomeHeading(json?["heading"])
        cards = (json?["cards"]?.arrayValue ?? []).compactMap(HomeCard.init)
    }

    var isEmpty: Bool { heading == nil && cards.isEmpty }
}

/// A chat of Home, which holds one question of a device.
struct HomeChat: Hashable {
    let projectID: String
    let chatID: String

    init(projectID: String, chatID: String) {
        self.projectID = projectID
        self.chatID = chatID
    }

    init?(_ json: JSONValue?) {
        guard let projectID = json?["projectId"]?.stringValue, let chatID = json?["chatId"]?.stringValue else {
            return nil
        }
        self.init(projectID: projectID, chatID: chatID)
    }
}

/// A device of the person with a page of its own on the machine.
struct HomeDeviceEntry: Identifiable, Hashable {
    let id: String
    /// Told apart from another device with the same name, once `distinct` ran.
    private(set) var name: String
    /// When an agent last wrote its page.
    let updatedAt: Date?
    /// Whether an agent wrote its page, so there is something to take over.
    var written: Bool { updatedAt != nil }
    /// Whether the machine said that nothing is on its page. Leaving the time out says nothing.
    let empty: Bool

    init?(_ json: JSONValue) {
        guard let id = json["id"]?.stringValue, let name = json["name"]?.stringValue else { return nil }
        self.id = id
        self.name = name
        updatedAt = json["updatedAt"]?.moment
        empty = json["updatedAt"] == .null
    }

    /// iOS calls every iPhone "iPhone", so two of them also say when their page was written, and the end of their id
    /// where that is the same as well.
    static func distinct(_ devices: [HomeDeviceEntry]) -> [HomeDeviceEntry] {
        let dated = dated(devices)
        let names = Dictionary(grouping: dated, by: \.name)
        return dated.map { device in
            guard names[device.name, default: []].count > 1 else { return device }
            var told = device
            told.name = "\(device.name) (\(device.id.suffix(4)))"
            return told
        }
    }

    private static func dated(_ devices: [HomeDeviceEntry]) -> [HomeDeviceEntry] {
        let names = Dictionary(grouping: devices, by: \.name)
        return devices.map { device in
            guard names[device.name, default: []].count > 1 else { return device }
            var told = device
            told.name =
                device.updatedAt.map {
                    "\(device.name), \($0.formatted(.dateTime.day().month(.abbreviated).hour().minute()))"
                }
                ?? String(localized: "\(device.name), empty", comment: "%@ is a device whose Home has nothing on it")
            return told
        }
    }
}

struct HomeState: Equatable {
    let deviceID: String
    /// The chat this device last asked something in.
    var chat: HomeChat?
    /// The empty chat that waits for the next question, which makes it `chat`.
    var next: HomeChat?
    /// The chats a later question took the place of, while they still have something to do. An older machine names none.
    let leaving: [HomeChat]
    let document: HomeDocument
    let devices: [HomeDeviceEntry]

    init?(_ json: JSONValue) {
        guard let deviceID = json["deviceId"]?.stringValue else { return nil }
        self.deviceID = deviceID
        chat = HomeChat(json["chat"])
        next = HomeChat(json["next"])
        leaving = (json["leaving"]?.arrayValue ?? []).compactMap(HomeChat.init)
        document = HomeDocument(json["document"])
        devices = HomeDeviceEntry.distinct((json["devices"]?.arrayValue ?? []).compactMap(HomeDeviceEntry.init))
    }

    var otherDevices: [HomeDeviceEntry] { devices.filter { $0.id != deviceID } }

    /// Whether nothing is lost when another page comes here. By what the machine says, since this app may not know every
    /// kind of card that stands on the page.
    var knownEmpty: Bool { devices.first { $0.id == deviceID }?.empty == true }
}

/// This iPhone or iPad as it names itself to the machine. The id only says which page is meant.
struct HomeDevice: Equatable {
    let id: String
    let name: String
    let kind: String

    private static let idKey = "ruimte.ios.home.device"

    @MainActor static func current(defaults: UserDefaults = .standard) -> HomeDevice {
        HomeDevice(
            id: storedID(in: defaults), name: AppRuntime.deviceLabel, kind: MobileDevice.isPad ? "ipad" : "iphone")
    }

    /// Made once, so the page stays this device's own.
    static func storedID(in defaults: UserDefaults) -> String {
        if let id = defaults.string(forKey: idKey) { return id }
        let id = UUID().uuidString.lowercased()
        defaults.set(id, forKey: idKey)
        return id
    }
}

/// The payloads of `home.*`, as `packages/contracts/src/home.ts` has them.
enum HomePayload {
    static func watch(_ device: HomeDevice) -> JSONValue {
        .object([
            "device": .object(["id": .string(device.id), "name": .string(device.name), "kind": .string(device.kind)])
        ])
    }

    static func take(from: String, to deviceID: String, baseRev: Int) -> JSONValue {
        .object([
            "deviceId": .string(deviceID), "from": .string(from), "baseRev": .number(Double(baseRev)),
        ])
    }

    /// Without a CLI the chat starts as the last one of this device did.
    static func prepare(provider: String?, model: String?) -> JSONValue {
        guard let provider, let model else { return .object([:]) }
        return .object([
            "provider": .string(provider),
            "selection": .object(["model": .string(model), "options": .object([:])]),
        ])
    }

    static func forget(_ deviceID: String) -> JSONValue { .object(["deviceId": .string(deviceID)]) }

    /// What a block asks its chat, asked of the card it stands on; nil for a request Home has none of. `requestID`
    /// names one press of a choice, by which the machine knows a repeat of it.
    static func card(
        _ card: HomeCard, deviceID: String, request: WireRequest, payload: JSONValue, requestID: String? = nil
    ) -> (WireRequest, JSONValue)? {
        let routes: [WireRequest: (WireRequest, String)] = [
            .uiQuery: (.homeQuery, "query"), .uiLink: (.homeLink, "nodeId"), .chatUiChoice: (.homeChoose, "choiceId"),
        ]
        guard let (type, key) = routes[request], let subject = payload[key] else { return nil }
        var values: [String: JSONValue] = [
            "deviceId": .string(deviceID), "cardId": .string(card.id), "revision": .string(card.revision),
            "values": payload["values"] ?? .object([:]), key: subject,
        ]
        if type != .homeQuery { values["reads"] = payload["reads"] }
        if type == .homeChoose { values["requestId"] = requestID.map(JSONValue.string) }
        return (type, .object(values))
    }
}
