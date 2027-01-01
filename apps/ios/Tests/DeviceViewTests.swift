import CoreGraphics
import Foundation
import RuimtePulsar
import RuimteTransport
import Testing
import UIKit

@testable import Ruimte

@Suite @MainActor struct DeviceViewTests {
    fileprivate static let reference: JSONValue = .object([
        "platform": .string("ios"), "kind": .string("simulator"), "name": .string("iPhone 17 Pro"),
        "runtime": .string("iOS 26.1"),
    ])

    fileprivate static func device(state: String = "booted", stream: Bool = true, buttons: [String]? = nil) -> JSONValue
    {
        var capabilities: [String: JSONValue] = [
            "boot": .bool(true), "shutdown": .bool(true), "stream": .bool(stream), "input": .bool(true),
            "screenshot": .bool(true),
        ]
        if let buttons { capabilities["buttons"] = .array(buttons.map(JSONValue.string)) }
        return .object([
            "deviceId": .string("UDID-1"), "backendId": .string("ios-simulator"), "platform": .string("ios"),
            "kind": .string("simulator"), "name": .string("iPhone 17 Pro"), "runtime": .string("iOS 26.1"),
            "state": .string(state), "capabilities": .object(capabilities),
        ])
    }

    @Test func aReferenceFindsTheDeviceByWhatAPersonCallsIt() {
        let other = Self.device().setting("runtime", .string("iOS 18.4"))
        #expect(
            DeviceView.resolve(Self.reference.deviceReference, in: [other.deviceInfo, Self.device().deviceInfo])
                == Self.device().deviceInfo)
        #expect(DeviceView.resolve(Self.reference.deviceReference, in: [other.deviceInfo]) == nil)
    }

    @Test func aDeviceInTheListSaysWhatThePageShows() {
        #expect(DeviceView.phase(for: Self.device().deviceInfo) == .starting)
        #expect(DeviceView.phase(for: Self.device(state: "shutdown").deviceInfo) == .stopped)
        #expect(DeviceView.phase(for: Self.device(state: "transitioning").deviceInfo) == .starting)
        if case .noStream = DeviceView.phase(for: Self.device(stream: false).deviceInfo) {
        } else {
            Issue.record("A device without a stream should say so")
        }
        #expect(DeviceView.canBoot(Self.device(state: "shutdown").deviceInfo))
        #expect(!DeviceView.canBoot(Self.device().deviceInfo))
    }

    @Test func refusalsOfOpeningBecomeStatesAPersonCanReadOrRetry() {
        let format = MachineClientError.server(code: "device-format-unsupported", message: "Update Ruimte")
        #expect(DeviceView.phase(forOpenError: format) == .unsupportedFormat)
        #expect(
            DeviceView.phase(forOpenError: MachineClientError.server(code: "device-not-booted", message: ""))
                == .stopped)
        #expect(
            DeviceView.phase(forOpenError: MachineClientError.server(code: "device-not-found", message: ""))
                == .notOnMachine)
        #expect(
            DeviceView.phase(forOpenError: MachineClientError.server(code: "device-helper-failed", message: "Broke"))
                == .failed("Broke"))
    }

    @Test func buttonsKeepWhatThisVersionKnowsAndDefaultToAnIPhonesOwn() {
        #expect(DeviceView.buttons(Self.device().deviceInfo) == ["home", "swipeHome", "appSwitcher", "lock", "siri"])
        #expect(DeviceView.buttons(Self.device(buttons: ["back", "home", "teleport"]).deviceInfo) == ["back", "home"])
    }

    @Test func aTouchLandsAsAShareOfTheFittedScreen() {
        let screen = DeviceView.fitted(CGSize(width: 100, height: 200), in: CGRect(x: 0, y: 0, width: 300, height: 400))
        #expect(screen == CGRect(x: 50, y: 0, width: 200, height: 400))
        #expect(DeviceView.position(of: CGPoint(x: 100, y: 100), in: screen.size) == CGPoint(x: 0.5, y: 0.25))
        #expect(DeviceView.position(of: CGPoint(x: -10, y: 500), in: screen.size) == CGPoint(x: 0, y: 1))
        let pointer = DeviceView.pointer("down", at: CGPoint(x: 0.5, y: 0.95), fromBottom: true)
        #expect(pointer["edge"] == .string("bottom"))
        #expect(DeviceView.pointer("up", at: .zero)["edge"] == nil)
    }

    @Test func aBootedSimulatorOpensAsJPEGEventsAndTakesTaps() async {
        let machine = ScriptedMachine.streaming(Self.device())
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        #expect(model.phase == .streaming)
        let open = machine.sent.first { $0.type == .deviceOpen }?.payload
        #expect(open?["stream"] == .string("events"))
        #expect(open?["formats"] == .array([.string("jpeg")]))

        model.touch(.pointer(.down, CGPoint(x: 0.5, y: 0.96)))
        await machine.waitForRequest(.deviceInput)
        let input = machine.sent.first { $0.type == .deviceInput }?.payload
        #expect(input?["deviceId"] == .string("UDID-1"))
        #expect(input?["input"]?["edge"] == .string("bottom"))
        #expect(input?["input"]?["phase"] == .string("down"))
        #expect(input?["input"]?["x"] == .number(0.5))
        #expect(input?["input"]?["y"] == .number(0.96))
    }

    @Test func oneFingerIsAPointerThatWaitsToSeeWhetherASecondFollows() {
        let start = CGPoint(x: 0.5, y: 0.5)
        let far = CGPoint(x: 0.5, y: 0.2)
        var touches = DeviceTouches<Int>()
        #expect(touches.began(1, at: start).isEmpty)
        #expect(touches.ended(1, at: start) == [.pointer(.down, start), .pointer(.up, start)])

        #expect(touches.began(2, at: start).isEmpty)
        #expect(touches.settle() == [.pointer(.down, start)])
        #expect(touches.settle().isEmpty)
        #expect(touches.moved(2, to: far) == [.pointer(.move, far)])
        #expect(touches.ended(2, at: far) == [.pointer(.up, far)])

        #expect(touches.began(3, at: start).isEmpty)
        #expect(touches.moved(3, to: far) == [.pointer(.down, start), .pointer(.move, far)])
    }

    @Test func twoFingersAreAPinchUntilTheFirstOneLifts() {
        let first = CGPoint(x: 0.4, y: 0.5)
        let second = CGPoint(x: 0.6, y: 0.5)
        let wide = CGPoint(x: 0.9, y: 0.5)
        var touches = DeviceTouches<Int>()
        #expect(touches.began(1, at: first).isEmpty)
        #expect(touches.began(2, at: second) == [.pinch(.down, first, second)])
        #expect(touches.began(3, at: wide).isEmpty)
        #expect(touches.moved(2, to: wide) == [.pinch(.move, first, wide)])
        #expect(touches.ended(1, at: first) == [.pinch(.up, first, wide)])
        #expect(touches.moved(2, to: second).isEmpty)
        #expect(touches.ended(2, at: second).isEmpty)

        _ = touches.began(4, at: first)
        _ = touches.settle()
        #expect(touches.began(5, at: second) == [.pointer(.up, first), .pinch(.down, first, second)])
    }

    @Test func aDevicePickedInAListIsThatOneWhenTwoShareAName() async {
        let twin = Self.device().setting("deviceId", .string("UDID-2"))
        let machine = ScriptedMachine.streaming(Self.device())
        machine.list([Self.device(), twin])
        let model = DeviceViewModel(
            client: machine, reference: Self.reference.deviceReference, deviceID: twin.deviceInfo.id)
        await model.refresh()
        #expect(machine.sent.first { $0.type == .deviceOpen }?.payload["deviceId"] == .string("UDID-2"))
    }

    @Test func aDeviceThatStreamsVideoOrIsMissingSaysSoInsteadOfAScreen() async {
        let machine = ScriptedMachine.streaming(Self.device())
        machine.refusals[.deviceOpen] = "device-format-unsupported"
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        await model.refresh()
        #expect(model.phase == .unsupportedFormat)
        await model.refresh()
        #expect(machine.requests.filter { $0 == .deviceOpen }.count == 1)

        machine.list([])
        await model.refresh()
        #expect(model.phase == .notOnMachine)

        machine.list([Self.device(state: "shutdown")])
        await model.refresh()
        #expect(model.phase == .stopped)
        #expect(model.canBoot)
    }

    @Test func aViewWithoutADeviceNeverAsksTheMachine() async {
        let machine = ScriptedMachine()
        let model = DeviceViewModel(client: machine, reference: nil)
        await model.refresh()
        #expect(model.phase == .noReference)
        #expect(machine.requests.isEmpty)
    }

    @Test func aPreviewFrameDoesNotDecodeAndPublishOnTheEventCallback() async throws {
        let machine = ScriptedMachine.streaming(Self.device())
        let preview = MachineDevicePreview(client: machine, device: Self.device().deviceInfo)
        await preview.start()
        defer { preview.stop() }
        machine.emit(.deviceFrame, Self.frame(Self.jpeg().base64EncodedString()))

        #expect(preview.image == nil)
    }

    @Test func theDefaultDecoderReadsJPEGAndRejectsInvalidBytes() async {
        let image = await DeviceFrameDecoder.image(Self.jpeg().base64EncodedString())
        #expect(image?.size == CGSize(width: 2, height: 3))
        #expect(await DeviceFrameDecoder.image("not base64") == nil)
        #expect(await DeviceFrameDecoder.image(Data("not an image".utf8).base64EncodedString()) == nil)
    }

    @Test func decodingKeepsOnlyTheLatestPendingFrameAndSurvivesABadImage() async {
        let probe = FrameProbe()
        let decoder = DeviceFrameDecoder(decode: { await probe.decode($0) }, show: probe.show)
        let first = UIImage()
        let last = UIImage()
        decoder.submit("first")
        await probe.waitForRequests(1)
        decoder.submit("superseded")
        decoder.submit("bad-image")
        #expect(probe.inputs == ["first"])
        probe.complete(0, image: first)
        await probe.waitForRequests(2)
        #expect(probe.inputs == ["first", "bad-image"])
        #expect(probe.images.count == 1 && probe.images.first === first)

        decoder.submit("last")
        probe.complete(1, image: nil)
        await probe.waitForRequests(3)
        #expect(probe.images.count == 1 && probe.images.first === first)
        probe.complete(2, image: last)
        await probe.waitForImages(2)
        #expect(probe.inputs == ["first", "bad-image", "last"])
        #expect(probe.images.last === last)
    }

    @Test func aResetDiscardsOldWorkBeforeDecodingTheRestartedStreamsLatestFrame() async {
        let probe = FrameProbe()
        let decoder = DeviceFrameDecoder(decode: { await probe.decode($0) }, show: probe.show)
        decoder.submit("old")
        await probe.waitForRequests(1)
        decoder.submit("old-pending")
        decoder.reset()
        decoder.submit("new-superseded")
        decoder.submit("new")
        #expect(probe.inputs == ["old"])
        probe.complete(0, image: UIImage())
        await probe.waitForRequests(2)
        #expect(probe.inputs == ["old", "new"])
        #expect(probe.images.isEmpty)
        let fresh = UIImage()
        probe.complete(1, image: fresh)
        await probe.waitForImages(1)
        #expect(probe.images.count == 1 && probe.images.first === fresh)
    }

    @Test func previewsFilterAndCoalesceFramesAndRejectAStoppedStreamsResult() async throws {
        let machine = ScriptedMachine.streaming(Self.device())
        let probe = FrameProbe()
        var instant: TimeInterval = 0
        let preview = MachineDevicePreview(
            client: machine, device: Self.device().deviceInfo, now: { instant },
            decode: { await probe.decode($0) })
        await preview.start()
        defer { preview.stop() }
        machine.emit(.deviceFrame, Self.frame("wrong-device").setting("deviceId", .string("other")))
        machine.emit(.deviceFrame, Self.frame("video").setting("format", .string("h264")))
        machine.emit(.deviceFrame, Self.frame("first"))
        await probe.waitForRequests(1)
        instant = 0.25
        machine.emit(.deviceFrame, Self.frame("superseded"))
        instant = 0.5
        machine.emit(.deviceFrame, Self.frame("last"))
        let first = UIImage()
        probe.complete(0, image: first)
        await probe.waitForRequests(2)
        #expect(probe.inputs == ["first", "last"])
        #expect(preview.image === first)

        preview.stop()
        await preview.start()
        machine.emit(.deviceFrame, Self.frame("restart"))
        probe.complete(1, image: UIImage())
        await probe.waitForRequests(3)
        #expect(preview.image === first)
        instant = 0.75
        machine.emit(.deviceFrame, Self.frame("barrier"))
        let fresh = UIImage()
        probe.complete(2, image: fresh)
        await probe.waitForRequests(4)
        #expect(probe.inputs == ["first", "last", "restart", "barrier"])
        #expect(preview.image === fresh)
        preview.stop()
        probe.complete(3, image: nil)
    }

    @Test func aPreviewLeftWhileItOpensLetsGoOfTheStreamItGets() async throws {
        let machine = ScriptedMachine()
        machine.hold(.deviceOpen)
        let device = Self.device().deviceInfo
        let preview = MachineDevicePreview(client: machine, device: device)
        let page = Task { await preview.start() }
        await machine.waitForRequest(.deviceOpen)
        page.cancel()
        preview.stop()
        #expect(!machine.requests.contains(.deviceDetach))
        machine.release(.deviceOpen)
        await machine.waitForRequest(.deviceDetach)
        await page.value
        #expect(preview.unavailable == nil)
        #expect(machine.sent.last?.payload["deviceId"] == .string("UDID-1"))
    }

    @Test func aPreviewOpensAgainOnEveryLinkAndDropsAnOldRefusal() async throws {
        let machine = ScriptedMachine()
        machine.refusals[.deviceOpen] = "device-not-booted"
        let device = Self.device().deviceInfo
        let preview = MachineDevicePreview(client: machine, device: device)
        await preview.start()
        defer { preview.stop() }
        #expect(preview.unavailable != nil)
        machine.refusals = [:]
        machine.setConnected(false)
        let reopened = NativeTaskDrain { machine.setConnected(true) }
        await reopened.finish()
        #expect(machine.requests == [.deviceOpen, .deviceOpen])
        #expect(preview.unavailable == nil)
    }

    @Test func aDeviceViewLeftWhileItOpensLetsGoOfTheStreamItGets() async {
        let machine = ScriptedMachine.streaming(Self.device())
        machine.hold(.deviceOpen)
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        model.start()
        await machine.waitForRequest(.deviceOpen)
        model.stop()
        machine.release(.deviceOpen)
        await machine.waitForRequest(.deviceDetach)
        #expect(model.phase == .starting)
    }

    @Test func aLinkThatDropsWhileADeviceOpensOpensItAgainOnTheNextOne() async {
        let opened: (JSONValue) throws -> JSONValue = { _ in
            Self.device().setting("streamId", .string("device:1"))
        }
        let machine = ScriptedMachine([
            .deviceList: { _ in .object(["devices": .array([Self.device()])]) },
            .deviceOpen: { _ in throw MachineClientError.disconnected },
        ])
        machine.hold(.deviceOpen)
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        let dropped = NativeTaskDrain { model.start() }
        defer { model.stop() }
        await machine.waitForRequest(.deviceOpen)
        machine.setConnected(false)
        machine.release(.deviceOpen)
        await dropped.finish()
        #expect(model.phase == .offline)

        machine.answers[.deviceOpen] = opened
        machine.setConnected(true)
        await waitForNativeState { model.phase == .streaming }
        #expect(model.phase == .streaming)
    }

    @Test func aDeviceThatStartsAfterItsPageLeftOpensNoStream() async {
        let machine = ScriptedMachine([
            .deviceList: { _ in .object(["devices": .array([Self.device(state: "shutdown")])]) },
            .deviceBoot: { _ in Self.device() },
        ])
        machine.hold(.deviceBoot)
        let model = DeviceViewModel(client: machine, reference: Self.reference.deviceReference)
        model.start()
        await waitForNativeState { model.phase == .stopped }
        let boot = Task { await model.boot() }
        await machine.waitForRequest(.deviceBoot)
        model.stop()
        machine.answers[.deviceList] = { _ in .object(["devices": .array([Self.device()])]) }
        machine.release(.deviceBoot)
        await boot.value
        #expect(!machine.requests.contains(.deviceOpen))
    }

    @Test func aDeviceViewFiltersAndCoalescesEncodedFramesAndDropsOldResultsOnReopen() async {
        let machine = ScriptedMachine.streaming(Self.device())
        let probe = FrameProbe()
        let model = DeviceViewModel(
            client: machine, reference: Self.reference.deviceReference, decode: { await probe.decode($0) })
        model.start()
        defer { model.stop() }
        await model.refresh()
        machine.emit(.deviceFrame, Self.frame("wrong-backend").setting("backendId", .string("other")))
        machine.emit(.deviceFrame, Self.frame("video").setting("format", .string("h264")))
        machine.emit(.deviceFrame, Self.frame("first", sequence: 1))
        await probe.waitForRequests(1)
        machine.emit(.deviceFrame, Self.frame("superseded", sequence: 2))
        machine.emit(.deviceFrame, Self.frame("last", sequence: 3))
        let first = UIImage()
        probe.complete(0, image: first)
        await probe.waitForRequests(2)
        #expect(probe.inputs == ["first", "last"])
        #expect(model.frame === first)

        model.stop()
        model.start()
        await model.refresh()
        machine.emit(.deviceFrame, Self.frame("restart", sequence: 1))
        probe.complete(1, image: UIImage())
        await probe.waitForRequests(3)
        #expect(model.frame === first)
        machine.emit(.deviceFrame, Self.frame("barrier", sequence: 2))
        let fresh = UIImage()
        probe.complete(2, image: fresh)
        await probe.waitForRequests(4)
        #expect(probe.inputs == ["first", "last", "restart", "barrier"])
        #expect(model.frame === fresh)
        model.stop()
        probe.complete(3, image: nil)
    }

    private static func jpeg() -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 2, height: 3), format: format).jpegData(
            withCompressionQuality: 0.8
        ) { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 2, height: 3))
        }
    }

    fileprivate static func frame(_ data: String, sequence: Int = 0) -> JSONValue {
        .object([
            "deviceId": .string("UDID-1"), "backendId": .string("ios-simulator"), "platform": .string("ios"),
            "format": .string("jpeg"), "width": .number(390), "height": .number(844),
            "data": .string(data), "sequence": .number(Double(sequence)),
        ])
    }
}

@Suite @MainActor struct DeviceFrameAdmissionTests {
    @Test func anIdlePreviewAdmitsAt250msAndAnInvalidFrameConsumesItsAttempt() async throws {
        let machine = ScriptedMachine.streaming(DeviceViewTests.device())
        let frames = ImmediateFrames()
        var instant: TimeInterval = 0
        let preview = MachineDevicePreview(
            client: machine, device: DeviceViewTests.device().deviceInfo, now: { instant },
            decode: { await frames.decode($0) })
        await preview.start()
        defer { preview.stop() }

        await machine.emitAndFinish(DeviceViewTests.frame("first"))
        #expect(frames.inputs == ["first"])
        #expect(preview.image === frames.picture)
        instant = 0.249
        await machine.emitAndFinish(DeviceViewTests.frame("too-soon"))
        #expect(frames.inputs == ["first"])
        instant = 0.25
        await machine.emitAndFinish(DeviceViewTests.frame("on-time"))
        #expect(frames.inputs == ["first", "on-time"])

        instant = 0.5
        await machine.emitAndFinish(DeviceViewTests.frame("invalid"))
        #expect(frames.inputs == ["first", "on-time", "invalid"])
        #expect(preview.image === frames.picture)
        instant = 0.749
        await machine.emitAndFinish(DeviceViewTests.frame("too-soon-after-invalid"))
        #expect(frames.inputs == ["first", "on-time", "invalid"])
        instant = 0.75
        await machine.emitAndFinish(DeviceViewTests.frame("after-invalid"))
        #expect(frames.inputs == ["first", "on-time", "invalid", "after-invalid"])
        #expect(preview.image === frames.picture)
    }

    @Test func anIdleDeviceViewRejectsDuplicateSequencesIncludingAfterAFailedDecode() async {
        let machine = ScriptedMachine.streaming(DeviceViewTests.device())
        let frames = ImmediateFrames()
        let model = DeviceViewModel(
            client: machine, reference: DeviceViewTests.reference.deviceReference, decode: { await frames.decode($0) })
        model.start()
        defer { model.stop() }
        await model.refresh()

        await machine.emitAndFinish(DeviceViewTests.frame("first", sequence: 1))
        #expect(frames.inputs == ["first"])
        await machine.emitAndFinish(DeviceViewTests.frame("duplicate", sequence: 1))
        #expect(frames.inputs == ["first"])
        await machine.emitAndFinish(DeviceViewTests.frame("invalid", sequence: 2))
        #expect(frames.inputs == ["first", "invalid"])
        #expect(model.frame === frames.picture)
        await machine.emitAndFinish(DeviceViewTests.frame("retry-same-sequence", sequence: 2))
        #expect(frames.inputs == ["first", "invalid"])
        await machine.emitAndFinish(DeviceViewTests.frame("third", sequence: 3))
        #expect(frames.inputs == ["first", "invalid", "third"])
        #expect(model.frame === frames.picture)
    }
}

@MainActor private final class ImmediateFrames {
    private(set) var inputs: [String] = []
    let picture = UIImage()

    func decode(_ encoded: String) async -> UIImage? {
        inputs.append(encoded)
        return encoded == "invalid" ? nil : picture
    }
}

@MainActor private final class FrameProbe {
    private(set) var inputs: [String] = []
    private(set) var images: [UIImage] = []
    private var completions: [Int: CheckedContinuation<UIImage?, Never>] = [:]
    private var requests: [(Int, CheckedContinuation<Void, Never>)] = []
    private var publications: [(Int, CheckedContinuation<Void, Never>)] = []

    func decode(_ data: String) async -> UIImage? {
        await withCheckedContinuation { continuation in
            let index = inputs.count
            inputs.append(data)
            completions[index] = continuation
            let ready = requests.filter { $0.0 <= inputs.count }
            requests.removeAll { $0.0 <= inputs.count }
            for (_, arrival) in ready { arrival.resume() }
        }
    }

    func show(_ image: UIImage) {
        images.append(image)
        let ready = publications.filter { $0.0 <= images.count }
        publications.removeAll { $0.0 <= images.count }
        for (_, arrival) in ready { arrival.resume() }
    }

    func complete(_ index: Int, image: UIImage?) {
        completions.removeValue(forKey: index)?.resume(returning: image)
    }

    func waitForRequests(_ count: Int) async {
        guard inputs.count < count else { return }
        await withCheckedContinuation { requests.append((count, $0)) }
    }

    func waitForImages(_ count: Int) async {
        guard images.count < count else { return }
        await withCheckedContinuation { publications.append((count, $0)) }
    }
}

extension ScriptedMachine {
    /// A machine with one device, which opens as a stream of frames.
    static func streaming(_ device: JSONValue) -> ScriptedMachine {
        let machine = ScriptedMachine([.deviceOpen: { _ in device.setting("streamId", .string("device:1")) }])
        machine.list([device])
        return machine
    }

    fileprivate func list(_ devices: [JSONValue]) {
        answers[.deviceList] = { _ in .object(["devices": .array(devices)]) }
    }

    fileprivate func emitAndFinish(_ frame: JSONValue) async {
        let completion = NativeTaskDrain { emit(.deviceFrame, frame) }
        await completion.finish()
    }
}
