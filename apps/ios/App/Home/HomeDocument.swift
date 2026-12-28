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
        detail = json["detail"]?.stringValue
        note = json["note"]?.stringValue
        icon = json["icon"]?.stringValue
        tone = json["tone"]?.stringValue.flatMap(UiTone.init(rawValue:)) ?? .neutral
        projectID = json["projectId"]?.stringValue
    }
}

struct HomeHeading: Equatable {
    let title: String
    let from: String?
    let routine: Bool

    init?(_ json: JSONValue?) {
        guard let title = json?["title"]?.stringValue else { return nil }
        self.title = title
        from = json?["from"]?.stringValue
        routine = json?["routine"]?.boolValue == true
    }
}

struct HomeDocument: Equatable {
    let rev: Int
    let updatedAt: Date?
    let heading: HomeHeading?
    let cards: [HomeCard]

    init(_ json: JSONValue?) {
        rev = Int(json?["rev"]?.numberValue ?? 0)
        updatedAt = json?["updatedAt"]?.numberValue.map { Date(timeIntervalSince1970: $0 / 1000) }
        heading = HomeHeading(json?["heading"])
        cards = (json?["cards"]?.arrayValue ?? []).compactMap(HomeCard.init)
    }

    var isEmpty: Bool { heading == nil && cards.isEmpty }
}

/// The one chat of every Home on a machine.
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
    let name: String
    /// Whether an agent wrote its page, so there is something to take over.
    let written: Bool

    init?(_ json: JSONValue) {
        guard let id = json["id"]?.stringValue, let name = json["name"]?.stringValue else { return nil }
        self.id = id
        self.name = name
        written = json["updatedAt"]?.numberValue != nil
    }
}

struct HomeState: Equatable {
    let deviceID: String
    let chat: HomeChat?
    let document: HomeDocument
    let devices: [HomeDeviceEntry]

    init?(_ json: JSONValue) {
        guard let deviceID = json["deviceId"]?.stringValue else { return nil }
        self.deviceID = deviceID
        chat = HomeChat(json["chat"])
        document = HomeDocument(json["document"])
        devices = (json["devices"]?.arrayValue ?? []).compactMap(HomeDeviceEntry.init)
    }

    var otherDevices: [HomeDeviceEntry] { devices.filter { $0.id != deviceID } }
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

    static func forget(_ deviceID: String) -> JSONValue { .object(["deviceId": .string(deviceID)]) }

    /// What a block asks its chat, asked of the card it stands on; nil for a request Home has none of.
    static func card(
        _ card: HomeCard, deviceID: String, request: WireRequest, payload: JSONValue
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
        return (type, .object(values))
    }
}
