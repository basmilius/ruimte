import ApplicationServices
import CoreGraphics
import Foundation

/// Functions of macOS without a header, looked up once. Each is optional: a macOS that drops one leaves the helper
/// with what the public API can do, and `doctor` names what is missing.
enum PrivateAPI {
    private typealias GetWindow = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    private typealias ElementFromToken = @convention(c) (CFData) -> Unmanaged<AXUIElement>?
    private typealias MainConnection = @convention(c) () -> Int32
    private typealias WindowOwner = @convention(c) (Int32, CGWindowID, UnsafeMutablePointer<Int32>) -> Int32
    private typealias ConnectionProcess = @convention(c) (Int32, UnsafeMutablePointer<ProcessSerialNumber>) -> Int32
    private typealias PostRecord = @convention(c) (UnsafePointer<ProcessSerialNumber>, UnsafePointer<UInt8>) -> Int32
    private typealias PostToProcess = @convention(c) (pid_t, CGEvent) -> Void
    private typealias SetWindowLocation = @convention(c) (CGEvent, CGPoint) -> Void

    private static let getWindow = find("_AXUIElementGetWindow", as: GetWindow.self)
    private static let elementFromToken = find("_AXUIElementCreateWithRemoteToken", as: ElementFromToken.self)
    private static let mainConnection = find("SLSMainConnectionID", as: MainConnection.self)
    private static let windowOwner = find("SLSGetWindowOwner", as: WindowOwner.self)
    private static let connectionProcess = find("SLSGetConnectionPSN", as: ConnectionProcess.self)
    private static let postRecord = find("SLPSPostEventRecordTo", as: PostRecord.self)
    private static let postToProcess = find("SLEventPostToPid", as: PostToProcess.self)
    private static let setWindowLocation = find("CGEventSetWindowLocation", as: SetWindowLocation.self)

    /// Whether a mouse event can be sent to one window, without the real pointer.
    static let reachesWindows = mainConnection != nil && windowOwner != nil && connectionProcess != nil
        && postRecord != nil && postToProcess != nil && setWindowLocation != nil

    /// What this macOS still has, by name.
    static var report: [String: Bool] {
        [
            "_AXUIElementGetWindow": getWindow != nil,
            "_AXUIElementCreateWithRemoteToken": elementFromToken != nil,
            "SLSMainConnectionID": mainConnection != nil,
            "SLSGetWindowOwner": windowOwner != nil,
            "SLSGetConnectionPSN": connectionProcess != nil,
            "SLPSPostEventRecordTo": postRecord != nil,
            "SLEventPostToPid": postToProcess != nil,
            "CGEventSetWindowLocation": setWindowLocation != nil,
        ]
    }

    private static func find<Function>(_ name: String, as type: Function.Type) -> Function? {
        let skyLight = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
        // RTLD_DEFAULT, which Swift does not import.
        let anywhere = UnsafeMutableRawPointer(bitPattern: -2)
        guard let symbol = skyLight.flatMap({ dlsym($0, name) }) ?? dlsym(anywhere, name) else {
            return nil
        }
        return unsafeBitCast(symbol, to: type)
    }

    /// The window server's number of the window an accessibility element is or sits in.
    static func windowNumber(of element: AXUIElement) -> CGWindowID? {
        var number: CGWindowID = 0
        guard let getWindow, getWindow(element, &number) == .success, number != 0 else {
            return nil
        }
        return number
    }

    /// The accessibility element a process gave this number, which also answers for a window on a hidden Space.
    static func element(_ id: UInt64, of pid: pid_t) -> AXUIElement? {
        guard let elementFromToken else {
            return nil
        }
        var token = Data()
        for value in [UInt32(bitPattern: pid), 0, 0x636F_636F] {
            withUnsafeBytes(of: value.littleEndian) { token.append(contentsOf: $0) }
        }
        withUnsafeBytes(of: id.littleEndian) { token.append(contentsOf: $0) }
        return elementFromToken(token as CFData)?.takeRetainedValue()
    }

    /// Sends the event to one window of a process, wherever that window is and whatever covers it.
    static func post(_ event: CGEvent, to window: CGWindowID, of pid: pid_t, at point: CGPoint) {
        for field: UInt32 in [51, 91, 92] {
            stamp(event, field, Int64(window))
        }
        stamp(event, 40, Int64(pid))
        setWindowLocation?(event, point)
        postToProcess?(pid, event)
    }

    /// Ties the press, the moves and the release of one gesture together.
    static func setGesture(_ gesture: Int64, on event: CGEvent) {
        stamp(event, 58, gesture)
    }

    private static func stamp(_ event: CGEvent, _ field: UInt32, _ value: Int64) {
        if let field = CGEventField(rawValue: field) {
            event.setIntegerValueField(field, value: value)
        }
    }

    enum WindowRecord: UInt8 {
        case activate = 0x0D
        case makeKeyDown = 1
        case makeKeyUp = 2
    }

    /// Tells the process that owns a window whether that window is active. Only that process hears it, so the app the
    /// person types in never learns of it. False when macOS did not take the message.
    static func send(_ record: WindowRecord, to window: CGWindowID, active: Bool = true) -> Bool {
        guard let mainConnection, let windowOwner, let connectionProcess, let postRecord else {
            return false
        }
        var connection: Int32 = 0
        var process = ProcessSerialNumber()
        guard windowOwner(mainConnection(), window, &connection) == 0, connectionProcess(connection, &process) == 0 else {
            return false
        }
        var bytes = [UInt8](repeating: 0, count: 0xF8)
        bytes[0x04] = 0xF8
        bytes[0x08] = record.rawValue
        withUnsafeBytes(of: window.littleEndian) { bytes.replaceSubrange(0x3C..<0x40, with: $0) }
        if record == .activate {
            bytes[0x8A] = active ? 1 : 2
        } else {
            bytes[0x3A] = 0x10
            bytes.replaceSubrange(0x20..<0x30, with: repeatElement(0xFF, count: 0x10))
        }
        return postRecord(&process, bytes) == 0
    }
}
