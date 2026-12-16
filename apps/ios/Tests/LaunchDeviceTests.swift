import RuimtePulsar
import XCTest

@testable import Ruimte

/// The cases of the desktop's `launches/device-target.test.ts`, so Show device appears on the same launches.
final class LaunchDeviceTests: XCTestCase {
    func testReadsTheDeviceOfFlutterRunAndKnowsABrowserOrADesktopIsNone() {
        XCTAssertEqual(
            LaunchDevice.target(of: "flutter run -d 8BCA442C-9449-42E4-846A-5E421C37BACE"),
            LaunchDeviceTarget(id: "8BCA442C-9449-42E4-846A-5E421C37BACE"))
        XCTAssertEqual(
            LaunchDevice.target(of: "fvm flutter run --device-id=emulator-5554 --flavor dev"),
            LaunchDeviceTarget(id: "emulator-5554"))
        XCTAssertEqual(LaunchDevice.target(of: "flutter run"), LaunchDeviceTarget())
        XCTAssertNil(LaunchDevice.target(of: "flutter run -d chrome"))
        XCTAssertNil(LaunchDevice.target(of: "flutter run -d web-server --web-port 8080"))
    }

    func testReadsTheSimulatorOfSimctlLaunchAndInstall() {
        XCTAssertEqual(
            LaunchDevice.target(of: "xcrun simctl launch 8BCA442C com.example.app"),
            LaunchDeviceTarget(platform: .ios, id: "8BCA442C"))
        XCTAssertEqual(
            LaunchDevice.target(of: "xcrun simctl install booted build/App.app"), LaunchDeviceTarget(platform: .ios))
        XCTAssertNil(LaunchDevice.target(of: "xcrun simctl list"))
    }

    func testReadsTheDestinationOfXcodebuildByIdOrByName() {
        XCTAssertEqual(
            LaunchDevice.target(of: "xcodebuild -scheme App -destination 'id=8BCA442C' build"),
            LaunchDeviceTarget(platform: .ios, id: "8BCA442C"))
        XCTAssertEqual(
            LaunchDevice.target(
                of: "xcodebuild test -destination \"platform=iOS Simulator,name=iPhone 18 Pro,OS=27.0\""),
            LaunchDeviceTarget(platform: .ios, name: "iPhone 18 Pro"))
        XCTAssertNil(LaunchDevice.target(of: "xcodebuild -scheme App build"))
    }

    func testReadsTheDeviceOfExpoRunOnEitherPlatform() {
        XCTAssertEqual(
            LaunchDevice.target(of: "npx expo run:ios --device \"iPhone 18 Pro\""),
            LaunchDeviceTarget(platform: .ios, id: "iPhone 18 Pro", name: "iPhone 18 Pro"))
        XCTAssertEqual(LaunchDevice.target(of: "bunx expo run:android"), LaunchDeviceTarget(platform: .android))
    }

    func testReadsTheSimulatorUdidOrDeviceIdOfReactNativeRun() {
        XCTAssertEqual(
            LaunchDevice.target(of: "npx react-native run-ios --simulator \"iPhone 18 Pro\""),
            LaunchDeviceTarget(platform: .ios, name: "iPhone 18 Pro"))
        XCTAssertEqual(
            LaunchDevice.target(of: "npx react-native run-ios --udid 8BCA442C"),
            LaunchDeviceTarget(platform: .ios, id: "8BCA442C"))
        XCTAssertEqual(
            LaunchDevice.target(of: "npx react-native run-android --deviceId R5CT"),
            LaunchDeviceTarget(platform: .android, id: "R5CT"))
    }

    func testReadsTheSerialOfAdbAndLeavesEveryOtherCommandAlone() {
        XCTAssertEqual(
            LaunchDevice.target(of: "adb -s emulator-5554 logcat"),
            LaunchDeviceTarget(platform: .android, id: "emulator-5554"))
        XCTAssertNil(LaunchDevice.target(of: "bun run dev"))
    }

    func testFindsTheDeviceATargetNamesByItsIdAndElseByItsNameOnItsPlatform() {
        let capabilities = DeviceCapabilities(boot: true, shutdown: true, stream: true, input: true, screenshot: true)
        let phone = DeviceInfo(
            deviceId: "C0FFEE", backendId: "simctl", platform: .ios, kind: .simulator, name: "iPhone 18 Pro",
            runtime: "iOS 27.0", state: .booted, capabilities: capabilities)
        let pixel = DeviceInfo(
            deviceId: "Pixel_9", backendId: "android", platform: .android, kind: .simulator, name: "Pixel 9",
            runtime: "API 36", state: .booted, capabilities: capabilities)

        XCTAssertEqual(LaunchDevice.match(LaunchDeviceTarget(id: "C0FFEE"), in: [pixel, phone]), phone)
        XCTAssertEqual(
            LaunchDevice.match(
                LaunchDeviceTarget(platform: .ios, id: "iPhone 18 Pro", name: "iPhone 18 Pro"), in: [pixel, phone]),
            phone)
        XCTAssertNil(LaunchDevice.match(LaunchDeviceTarget(platform: .android, id: "C0FFEE"), in: [pixel, phone]))
        XCTAssertNil(LaunchDevice.match(LaunchDeviceTarget(), in: [pixel, phone]))
    }
}
