import Foundation
import RuimtePulsar
import Testing

@testable import Ruimte

@Suite @MainActor struct DeviceToolsTests {
    private static let reference: JSONValue = .object([
        "platform": .string("ios"), "kind": .string("simulator"), "name": .string("iPhone 18 Pro"),
        "runtime": .string("iOS 27.0"),
    ])

    private static func device(
        kind: String = "simulator", platform: String = "ios", state: String = "booted", tools: [String]? = nil,
        permissions: [String]? = nil
    ) -> JSONValue {
        var capabilities: [String: JSONValue] = [
            "boot": .bool(true), "shutdown": .bool(true), "stream": .bool(true), "input": .bool(true),
            "screenshot": .bool(true),
        ]
        if let tools { capabilities["tools"] = .array(tools.map(JSONValue.string)) }
        if let permissions { capabilities["permissions"] = .array(permissions.map(JSONValue.string)) }
        return .object([
            "deviceId": .string("UDID-1"), "backendId": .string("simctl"), "platform": .string(platform),
            "kind": .string(kind), "name": .string("iPhone 18 Pro"), "runtime": .string("iOS 27.0"),
            "state": .string(state), "capabilities": .object(capabilities),
        ])
    }

    @Test func aDeviceHasTheToolsItAnnouncesAndNoneWithoutAList() {
        #expect(DeviceTools.tools(Self.device().deviceInfo).isEmpty)
        #expect(DeviceTools.tools(Self.device(tools: ["capture", "keyboard"]).deviceInfo) == ["capture", "keyboard"])
    }

    @Test func permissionsKeepTheirOrderAndOnlyWhatTheDeviceNames() {
        #expect(
            DeviceTools.permissions(Self.device().deviceInfo) == [
                "camera", "microphone", "photos", "contacts", "calendar", "reminders", "location", "motion",
                "media-library",
                "faceid",
            ])
        #expect(
            DeviceTools.permissions(Self.device(permissions: ["photos", "camera", "teleport"]).deviceInfo) == [
                "camera", "photos",
            ])
    }

    @Test func onlyASimulatorOrEmulatorThatAnnouncesEraseCanBeErased() {
        #expect(DeviceTools.canErase(Self.device(tools: ["erase"]).deviceInfo))
        #expect(!DeviceTools.canErase(Self.device(tools: ["capture"]).deviceInfo))
        #expect(!DeviceTools.canErase(Self.device(kind: "physical", tools: ["erase"]).deviceInfo))
    }

    @Test func anActionCarriesTheTargetAndItsFields() {
        let payload = DeviceTools.action(Self.device().deviceInfo, "setAppearance", ["value": .string("dark")])
        #expect(
            payload
                == .object([
                    "deviceId": .string("UDID-1"), "backendId": .string("simctl"), "platform": .string("ios"),
                    "action": .string("setAppearance"), "value": .string("dark"),
                ]))
    }

    @Test func commandChordsStayTheAppsExceptPaste() {
        #expect(DeviceKeys.route(usage: 0x04, command: false) == .key(0x04))
        #expect(DeviceKeys.route(usage: 0x19, command: true) == .paste)
        #expect(DeviceKeys.route(usage: 0x04, command: true) == .pass)
        #expect(DeviceKeys.route(usage: 0xE3, command: false) == .pass)
        #expect(DeviceKeys.route(usage: 0, command: false) == .pass)
    }

    @Test func aScreenshotIsNamedAfterTheDeviceAndTheMoment() {
        let previous = NSTimeZone.default
        NSTimeZone.default = TimeZone(secondsFromGMT: 0)!
        defer { NSTimeZone.default = previous }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        var components = DateComponents()
        (components.year, components.month, components.day) = (2026, 10, 15)
        (components.hour, components.minute, components.second) = (9, 41, 7)
        let date = calendar.date(from: components)!
        #expect(DeviceTools.captureName("iPad/Pro: 13", at: date) == "iPad-Pro- 13 2026-10-15 at 09.41.07.png")
    }

    @Test func aChangeGoesOutAsAnActionAndTheAnswerIsTheNewSettings() async {
        func detail(appearance: JSONValue?) -> JSONValue {
            .object([
                "deviceId": .string("UDID-1"), "backendId": .string("simctl"), "platform": .string("ios"),
                "settings": .object(["appearance": appearance ?? .null]),
            ])
        }
        let machine = ScriptedMachine([
            .deviceDetail: { _ in detail(appearance: .string("light")) },
            .deviceAction: { detail(appearance: $0["value"]) },
        ])
        let model = DeviceToolsModel(client: machine, device: Self.device(tools: ["appearance"]).deviceInfo)
        await model.load()
        #expect(model.settings?.appearance == .light)

        #expect(await model.act("setAppearance", ["value": .string("dark")]))
        #expect(model.settings?.appearance == .dark)
        #expect(machine.sent.last?.payload["action"] == .string("setAppearance"))

        machine.refusals[.deviceAction] = "device-action-unavailable"
        #expect(!(await model.act("setAppearance", ["value": .string("light")])))
        #expect(model.problem != nil)
    }

    @Test func aClipboardActionThatWorksClearsTheErrorBeforeIt() async {
        let machine = ScriptedMachine([.deviceClipboard: { _ in .object(["text": .string("")]) }])
        machine.refusals[.deviceAction] = "device-action-unavailable"
        let model = DeviceToolsModel(client: machine, device: Self.device(tools: ["clipboard"]).deviceInfo)
        await model.act("setAppearance", ["value": .string("dark")])
        #expect(model.problem != nil)
        await model.copyClipboard()
        #expect(model.problem == nil)
    }

    @Test func aRefusedShakeSaysWhyUntilTheNextPress() async {
        let machine = ScriptedMachine.streaming(Self.device(tools: ["shake"]))
        machine.refusals[.deviceAction] = "device-action-unavailable"
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        model.start()
        await waitForNativeState { model.phase == .streaming }

        await model.act("shake")
        #expect(model.problem != nil)
        model.press("home")
        #expect(model.problem == nil)
        model.stop()
    }

    @Test func eraseStopsARunningSimulatorErasesItAndStartsItAgain() async {
        let machine = ScriptedMachine.streaming(Self.device(tools: ["erase"]))
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        #expect(model.canErase)

        await model.erase()

        let steps = machine.requests.filter { [.deviceShutdown, .deviceAction, .deviceBoot].contains($0) }
        #expect(steps == [.deviceShutdown, .deviceAction, .deviceBoot])
        #expect(machine.sent.first { $0.type == .deviceAction }?.payload["action"] == .string("erase"))
    }

    @Test func writtenTextBecomesKeysAndPastesWhatNoKeyWrites() {
        #expect(
            DeviceKeys.typed("aA?\n\u{8}")
                == [
                    .keys([
                        DeviceKeyStroke(usage: 0x04), DeviceKeyStroke(usage: 0x04, shift: true),
                        DeviceKeyStroke(usage: 0x38, shift: true), DeviceKeyStroke(usage: 0x28),
                        DeviceKeyStroke(usage: 0x2A),
                    ])
                ])
        #expect(
            DeviceKeys.typed("0é👍🏽.") == [
                .keys([DeviceKeyStroke(usage: 0x27)]), .text("é👍🏽"), .keys([DeviceKeyStroke(usage: 0x37)]),
            ])
    }

    @Test func typedTextAfterAPasteWaitsForIt() async {
        let machine = ScriptedMachine.streaming(Self.device(tools: ["keyboard", "clipboard"]))
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        machine.features = [.deviceClipboard]
        machine.hold(.deviceClipboard)

        model.type("é")
        model.type("n")
        await machine.waitForRequest(.deviceClipboard)
        #expect(machine.sent.first { $0.type == .deviceClipboard }?.payload["paste"] == .bool(true))
        #expect(!machine.requests.contains(.deviceInput))

        machine.release(.deviceClipboard)
        await machine.waitForRequest(.deviceInput, count: 2)
    }

    @Test func restartStopsADeviceAndStartsIt() async {
        let machine = ScriptedMachine.streaming(Self.device(tools: []))
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        #expect(model.canRestart)
        machine.answers[.deviceShutdown] = { _ in Self.device(tools: []).setting("state", .string("shutdown")) }
        machine.answers[.deviceBoot] = { _ in Self.device(tools: []) }

        await model.restart()

        #expect(
            machine.requests.filter { [.deviceShutdown, .deviceBoot].contains($0) } == [.deviceShutdown, .deviceBoot])
    }

    @Test func keysGoOutOnlyToADeviceThatAnnouncesTheKeyboard() async {
        let machine = ScriptedMachine.streaming(Self.device(tools: ["keyboard"]))
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        #expect(model.takesKeys)
        model.key("down", usage: 0x04)
        await machine.waitForRequest(.deviceInput)
        #expect(
            machine.sent.first { $0.type == .deviceInput }?.payload["input"]
                == .object(["kind": .string("key"), "phase": .string("down"), "usage": .number(4)]))

        let unsupported = ScriptedMachine.streaming(Self.device())
        let plain = DeviceViewModel(client: unsupported, reference: Self.reference.deviceReference)
        await plain.refresh()
        #expect(!plain.takesKeys)
        let unsupportedInput = NativeTaskDrain { plain.key("down", usage: 0x04) }
        await unsupportedInput.finish()
        model.key("up", usage: 0x04)
        await machine.waitForRequest(.deviceInput, count: 2)
        #expect(!unsupported.requests.contains(.deviceInput))
    }
}
