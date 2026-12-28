import Darwin
import RuimtePulsar
import RuimteTransport
import SwiftUI
import UIKit
import XCTest

@testable import Ruimte

final class SessionVisualTests: XCTestCase {
    @MainActor func testChatAtPhoneAndTabletWidths() async throws {
        let client = VisualSessionClient()
        let highlighted = await CodeHighlighter.shared.highlight(
            "let snapshot = try await client.request(\"session.attach\", payload: payload)", language: "swift",
            dark: false)
        XCTAssertNotNil(highlighted)
        XCTAssertGreaterThan(Set(highlighted?.runs.compactMap { $0.swiftUI.foregroundColor } ?? []).count, 1)
        for (name, size, dark, typeSize) in [
            ("chat-iphone", CGSize(width: 402, height: 874), false, DynamicTypeSize.large),
            ("chat-ipad", CGSize(width: 1024, height: 768), false, .large),
            ("chat-dark", CGSize(width: 402, height: 874), true, .large),
            ("chat-large-type", CGSize(width: 402, height: 874), false, .xxxLarge),
        ] {
            let host = UIHostingController(
                rootView: NavigationStack { ChatScreen(client: client, chatID: name, title: "Native iOS app") }
                    .tint(MobileStyle.accent).preferredColorScheme(dark ? .dark : .light).dynamicTypeSize(typeSize))
            let window = UIWindow.showing(host, size: size)
            await client.waitFor(.providerList)
            // Capture after the highlighter's streaming coalescence window and native cell layout.
            await displayFrames(21)
            capture(window, name: name)
            XCTAssertTrue(host.view.recursiveContains(identifier: "chat.timeline"))
            let timeline = try XCTUnwrap(host.view.descendant(of: ChatTimelineCollection.self))
            XCTAssertEqual(timeline.keyboardDismissMode, .interactive)
            XCTAssertGreaterThan(timeline.contentInset.bottom, 72)
            let timelineFrame = timeline.convert(timeline.bounds, to: window)
            XCTAssertGreaterThan(timelineFrame.maxY, window.bounds.maxY - 60)
            XCTAssertEqual(timeline.verticalScrollIndicatorInsets.bottom, timeline.contentInset.bottom)
            XCTAssertTrue(
                timeline.gestureRecognizers?.contains {
                    $0 is UITapGestureRecognizer && !$0.cancelsTouchesInView
                } == true)
            window.close()
        }
    }

    @MainActor func testLongHostedMessagePixelsMoveWithTheScrollOffset() async throws {
        let client = VisualSessionClient()
        client.chatSnapshot = .object([
            "info": ChatWire.info(["provider": .string("codex")]),
            "items": .array([
                ChatWire.item([
                    "id": .string("long"), "kind": .string("assistant"),
                    "text": .string(
                        (0..<45).map {
                            "Paragraph \($0): The visible message must move with its cell, including **bold text** and `inline code`."
                        }.joined(separator: "\n\n")),
                ]),
                ChatWire.item(["id": .string("next"), "kind": .string("user"), "text": .string("The next message")]),
            ]),
        ])
        let controller = UIHostingController(
            rootView: NavigationStack {
                ChatScreen(client: client, chatID: "scroll-regression", title: "Scrolling")
            })
        let window = UIWindow.showing(controller, size: CGSize(width: 402, height: 874))
        defer { window.close() }
        await client.waitFor(.providerList)
        await displayFrames(24)
        let timeline = try XCTUnwrap(controller.view.descendant(of: ChatTimelineCollection.self))
        timeline.beginUserScroll()
        timeline.setContentOffset(CGPoint(x: 0, y: 120), animated: false)
        await displayFrames(4)
        let before = try pixelRegion(window, rect: CGRect(x: 36, y: 240, width: 300, height: 300))
        capture(window, name: "chat-scroll-before")
        timeline.setContentOffset(CGPoint(x: 0, y: 200), animated: false)
        await displayFrames(4)
        let after = try pixelRegion(window, rect: CGRect(x: 36, y: 160, width: 300, height: 300))
        capture(window, name: "chat-scroll-after")
        XCTAssertEqual(timeline.contentOffset.y, 200, accuracy: 1)
        XCTAssertEqual(before.count, after.count)
        let difference = zip(before, after).reduce(0.0) { $0 + abs(Double($1.0) - Double($1.1)) } / Double(before.count)
        XCTAssertLessThan(
            difference, 3,
            "A visible message must translate by the same 80 points as the collection, instead of staying pinned inside its cell"
        )
        XCTAssertGreaterThan(Set(before).count, 30, "Compare rendered text, not an empty background")
    }

    @MainActor private func pixelRegion(_ window: UIWindow, rect: CGRect) throws -> [UInt8] {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: rect.size, format: format).image { context in
            context.cgContext.translateBy(x: -rect.minX, y: -rect.minY)
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        return try XCTUnwrap(image.cgImage).rgba()
    }

    @MainActor func testHomeAtPhoneWidths() async throws {
        let client = AddressBookClient(fetch: { request in
            (
                Data(#"{"providers":["github","apple"]}"#.utf8),
                HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            )
        })
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "ruimte.visual.home"))
        defer { defaults.removePersistentDomain(forName: "ruimte.visual.home") }
        // The Keychain refuses an unsigned Simulator build, and its sign-in alert would cover the logo.
        let key = DeviceKey()
        let vault = SessionVault(client: client, store: EmptySessionStore(), signer: { key })
        let runtime = AppRuntime(
            client: client, vault: vault, defaults: defaults, connections: MachineConnections(monitorPaths: false),
            deviceKey: key)
        await runtime.start()
        XCTAssertNil(runtime.problem)
        for (name, dark, signedIn, size, typeSize) in [
            ("welcome-iphone", false, false, CGSize(width: 402, height: 874), DynamicTypeSize.large),
            ("welcome-dark", true, false, CGSize(width: 402, height: 874), .large),
            ("welcome-ipad", false, false, CGSize(width: 1024, height: 768), .large),
            ("welcome-large-type", false, false, CGSize(width: 402, height: 874), .xxxLarge),
            ("projects-iphone", false, true, CGSize(width: 402, height: 874), .large),
            ("projects-dark", true, true, CGSize(width: 402, height: 874), .large),
            ("projects-ipad", false, true, CGSize(width: 1024, height: 768), .large),
            ("projects-large-type", false, true, CGSize(width: 402, height: 874), .xxxLarge),
        ] {
            runtime.account = signedIn ? Account(id: "visual", provider: .github, login: "basmilius") : nil
            runtime.machines =
                signedIn
                ? [
                    Machine(
                        id: "visual", name: "MacBook Pro", icon: nil, publicKey: DeviceKey().publicKey,
                        brokerUrl: nil, lastSeenAt: nil),
                    Machine(
                        id: "studio", name: "Mac Studio", icon: nil, publicKey: DeviceKey().publicKey,
                        brokerUrl: nil, lastSeenAt: nil),
                ] : []
            for machine in runtime.machines {
                let summaries: [JSONValue] =
                    machine.id == "visual"
                    ? [
                        visualProject("ruimte", name: "Ruimte", opened: 30),
                        visualProject("homey", name: "Homey dashboard", opened: 10),
                        visualProject("website", name: "Personal website", opened: 0, closed: 40),
                    ]
                    : [
                        visualProject("flux", name: "Flux", opened: 20),
                        visualProject("archive", name: "Design experiments", opened: 0, closed: 20, available: false),
                    ]
                defaults.set(try JSONValue.array(summaries).encoded(), forKey: "ruimte.ios.projects.\(machine.id)")
                defaults.set(machine.publicKey, forKey: "ruimte.ios.projects.\(machine.id).publicKey")
            }
            let model = UnifiedProjects(defaults: defaults)
            let host = UIHostingController(
                rootView: AppHome(runtime: runtime, projects: model).tint(MobileStyle.accent)
                    .preferredColorScheme(dark ? .dark : .light).dynamicTypeSize(typeSize))
            let window = UIWindow.showing(host, size: size)
            await displayFrames(20)
            let image = capture(window, name: name)
            if !signedIn { try assertLogoVisible(image, name: name, dark: dark) }
            if signedIn {
                XCTAssertEqual(model.open.map(\.summary.name), ["Ruimte", "Flux", "Homey dashboard"])
                let recentHost = UIHostingController(
                    rootView: NavigationStack { RecentProjectsPage(runtime: runtime, projects: model) }
                        .tint(MobileStyle.accent)
                        .preferredColorScheme(dark ? .dark : .light).dynamicTypeSize(typeSize))
                window.rootViewController = recentHost
                recentHost.view.frame = window.bounds
                await displayFrames(20)
                capture(window, name: name.replacingOccurrences(of: "projects", with: "recent-projects"))
            }
            window.close()
            model.stop()
        }
        runtime.connections.disconnectAll()
    }

    @MainActor func testInitialProjectLoadingState() async throws {
        try NativePresentationProbe.enableAccessibility()
        let suite = "SessionVisualTests.loading.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let runtime = AppRuntime(defaults: defaults, connections: MachineConnections(monitorPaths: false))
        runtime.account = Account(id: "loading-fixture", provider: .github, login: "basmilius")
        runtime.loading = true
        let host = UIHostingController(
            rootView: NavigationStack {
                ProjectsPage(
                    runtime: runtime, projects: UnifiedProjects(defaults: defaults), now: NowModel(),
                    gitLines: ProjectGitLines(), showRecent: {}
                ) {
                    EmptyView()
                }
            }.tint(MobileStyle.accent))
        let window = UIWindow.showing(host, size: CGSize(width: 402, height: 874))
        await displayFrames(20)
        XCTAssertTrue(NativePresentationProbe.contains("projects.loading", in: host.view))
        XCTAssertTrue(NativePresentationProbe.labels(in: host.view).contains { $0.contains("Loading projects") })
        capture(window, name: "projects-loading")
        runtime.loading = false
        window.close()
        runtime.connections.disconnectAll()
    }

    private func visualProject(
        _ id: String, name: String, opened: Double, closed: Double? = nil, available: Bool = true
    ) -> JSONValue {
        ProjectRowWire.summary(
            id, name: name, opened: opened, closed: closed, available: available, color: "#155dfc",
            icon: .object(["kind": .string("initial"), "value": .string(String(name.prefix(1)))]))
    }

    @MainActor func testAddingAMachineAtPhoneWidth() async throws {
        try NativePresentationProbe.enableAccessibility()
        let suite = "SessionVisualTests.add.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let runtime = AppRuntime(defaults: defaults, connections: MachineConnections(monitorPaths: false))
        let host = UIHostingController(rootView: AddMachineSheet(runtime: runtime).tint(MobileStyle.accent))
        let window = UIWindow.showing(host, size: CGSize(width: 402, height: 874))
        var labels: [String] = []
        for _ in 0..<20 {
            await displayFrames()
            labels = NativePresentationProbe.labels(in: host.view)
            if labels.contains(where: { $0.contains("npx ruimte login") }) { break }
        }
        XCTAssertTrue(labels.contains { $0.contains("npx ruimte login") }, labels.joined(separator: " | "))
        XCTAssertTrue(labels.contains { $0.contains("account") }, labels.joined(separator: " | "))
        XCTAssertTrue(labels.contains("Looking for new machines"), labels.joined(separator: " | "))
        let check = NativePresentationProbe.elements(in: host.view).first {
            $0.accessibilityLabel == "Done" && $0.accessibilityTraits.contains(.button)
        }
        XCTAssertNotNil(check)
        // The system's confirm item in the bar; its size is the toolbar's, so only where it stands is checked.
        if let check {
            XCTAssertTrue(window.convert(window.bounds, to: nil).contains(check.accessibilityFrame))
        }
        capture(window, name: "add-machine-iphone")
        window.close()
    }

    @MainActor func testTerminalSnapshotAtPhoneWidth() async throws {
        let client = VisualSessionClient()
        let host = UIHostingController(
            rootView: NavigationStack {
                TerminalScreen(client: client, sessionID: "terminal", title: "Project terminal")
            }.tint(MobileStyle.accent))
        let window = UIWindow.showing(host, size: CGSize(width: 402, height: 874))
        await client.waitFor(.sessionList)
        await displayFrames(2)
        capture(window, name: "terminal-iphone")
        XCTAssertTrue(host.view.recursiveContains(identifier: "terminal.screen"))
        window.close()
    }

    @MainActor func testCanvasOverviewAtTabletWidth() async {
        let controller = UIViewController()
        let canvas = CanvasScrollView()
        controller.view = canvas
        let window = UIWindow.showing(controller, size: CGSize(width: 1024, height: 768))
        let nodes: [JSONValue] = [
            .object([
                "id": .string("chat"), "kind": .string("chat"), "title": .string("Native iOS app"), "x": .number(0),
                "y": .number(0), "w": .number(480), "h": .number(320),
            ]),
            .object([
                "id": .string("terminal"), "kind": .string("terminal"), "title": .string("Project checks"),
                "x": .number(560), "y": .number(0), "w": .number(480), "h": .number(320),
            ]),
            .object([
                "id": .string("note"), "kind": .string("note"), "title": .string("Device checklist"),
                "body": .string("Wi-Fi and 5G\nDirect connection first\nReconnect after background"), "x": .number(0),
                "y": .number(400), "w": .number(480), "h": .number(280),
            ]),
        ]
        let view: JSONValue = .object([
            "id": .string("canvas"), "kind": .string("canvas"), "nodes": .array(nodes),
            "edges": .array([.object(["id": .string("link"), "from": .string("chat"), "to": .string("terminal")])]),
        ])
        let document = try! ProjectWire.view(view).decoded(as: StoredCanvasView.self)
        canvas.update(document, camera: nil, fit: 0)
        canvas.setFaces(
            CanvasNodeFaces.make(
                view,
                sources: CanvasFaceSources(
                    statuses: ["chat": .running, "terminal": .needsYou], needingYou: ["terminal"])))
        canvas.layoutIfNeeded()
        await displayFrames()
        capture(window, name: "canvas-ipad")
        XCTAssertGreaterThan(canvas.contentSize.width, 0)
        XCTAssertEqual(nodesOnScreen(canvas), 3)
        window.close()
    }

    @MainActor func testTheCanvasLeavesOutWhatACollapsedGroupHides() throws {
        let canvas = CanvasScrollView()
        let window = showing(canvas)
        defer { window.close() }
        let document = try twoChats()
        canvas.update(document, camera: nil, fit: 0)
        canvas.layoutIfNeeded()
        XCTAssertEqual(nodesOnScreen(canvas), 2)
        canvas.update(document, hidden: ["second"], camera: nil, fit: 0)
        canvas.layoutIfNeeded()
        XCTAssertEqual(nodesOnScreen(canvas), 1)
    }

    /// How many nodes the canvas offers VoiceOver, which are the ones on screen. A scroll view adds subviews of its own,
    /// so the one with the nodes need not be the first.
    @MainActor private func nodesOnScreen(_ canvas: CanvasScrollView) -> Int? {
        canvas.subviews.lazy.compactMap(\.accessibilityElements).first?.count
    }

    @MainActor func testTheSelectionStandsOutInLightAndDark() throws {
        let canvas = CanvasScrollView()
        let window = showing(canvas)
        defer { window.close() }
        canvas.update(try twoChats(), camera: nil, fit: 0)
        canvas.setSelection(["first"])
        for style in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = style
            window.layoutIfNeeded()
            let text = MobileStyle.textColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).cgColor
            XCTAssertTrue(strokes(in: canvas.layer).contains(text), "No outline in the text color of \(style.rawValue)")
        }
    }

    @MainActor func testACanvasThatStandsAnewDoesNotGoBackToAnOldMinimapPoint() throws {
        let canvas = CanvasScrollView()
        let document = try twoChats()
        let camera: JSONValue = .object([
            "center": .object(["x": .number(100), "y": .number(100)]), "zoom": .number(1),
        ])
        let old = CanvasLook(center: CGPoint(x: 900, y: 900), count: 1)
        canvas.update(document, camera: camera, fit: 0)
        canvas.look(old)
        let window = showing(canvas)
        defer { window.close() }
        let offset = canvas.contentOffset
        canvas.look(old)
        XCTAssertEqual(canvas.contentOffset, offset)
        canvas.look(CanvasLook(center: old.center, count: 2))
        XCTAssertNotEqual(canvas.contentOffset, offset)
    }

    @MainActor private func showing(_ canvas: CanvasScrollView) -> UIWindow {
        let controller = UIViewController()
        controller.view = canvas
        return UIWindow.showing(controller, size: CGSize(width: 1024, height: 768))
    }

    private func twoChats() throws -> StoredCanvasView {
        try ProjectWire.view(
            .object([
                "id": .string("canvas"), "kind": .string("canvas"),
                "nodes": .array(
                    [("first", 0.0), ("second", 560.0)].map { id, x in
                        .object([
                            "id": .string(id), "kind": .string("chat"), "title": .string(id), "x": .number(x),
                            "y": .number(0), "w": .number(480), "h": .number(320),
                        ])
                    }),
            ])
        ).decoded(as: StoredCanvasView.self)
    }

    @MainActor private func strokes(in layer: CALayer) -> [CGColor] {
        let own = (layer as? CAShapeLayer)?.strokeColor.map { [$0] } ?? []
        return own + (layer.sublayers ?? []).flatMap(strokes)
    }

    /// The icon stands in the middle of the page at a height the text decides, so it is looked for down the middle.
    @MainActor private func assertLogoVisible(_ image: UIImage, name: String, dark: Bool) throws {
        let screen = try XCTUnwrap(image.cgImage, "Missing screenshot pixels: \(name)")
        let pixels = try screen.rgba()
        let side = Int(104 * image.scale)
        let icon = try XCTUnwrap(
            UIImage(
                named: "RuimteLogo", in: .main,
                compatibleWith: UITraitCollection(userInterfaceStyle: dark ? .dark : .light)))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let size = CGSize(width: side, height: side)
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            icon.draw(in: CGRect(origin: .zero, size: size))
        }
        let wanted = try XCTUnwrap(drawn.cgImage).rgba()
        // Clear of the round corners, where the page shows.
        let inside = stride(from: side / 6, to: side - side / 6, by: 16)
        let samples = inside.flatMap { y in inside.map { x in (x: x, y: y, green: Int(wanted[(y * side + x) * 4 + 1])) }
        }
        let left = (screen.width - side) / 2
        let nearest = (0...(screen.height - side)).map { top in
            samples.reduce(0) { sum, sample in
                let offset = ((top + sample.y) * screen.width + left + sample.x) * 4
                return sum + abs(Int(pixels[offset + 1]) - sample.green)
            } / samples.count
        }.min()
        XCTAssertLessThan(try XCTUnwrap(nearest), 10, "Missing \(dark ? "dark" : "light") app icon: \(name)")
    }
}

@MainActor enum NativePresentationProbe {
    private static var accessibilityEnabled = false

    // Hosted tests need UIKit's accessibility bridge before SwiftUI exposes its elements.
    // The loader follows https://github.com/cashapp/AccessibilitySnapshot/blob/main/Sources/AccessibilitySnapshot/Parser/ObjC/ASAccessibilityEnabler.m.
    static func enableAccessibility() throws {
        guard !accessibilityEnabled else { return }
        let root = ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? ""
        let handle = try XCTUnwrap(dlopen(root + "/usr/lib/libAccessibility.dylib", RTLD_NOW))
        do {
            let getter = try XCTUnwrap(dlsym(handle, "_AXSAutomationEnabled"))
            let setter = try XCTUnwrap(dlsym(handle, "_AXSSetAutomationEnabled"))
            let read = unsafeBitCast(getter, to: (@convention(c) () -> Int32).self)
            let write = unsafeBitCast(setter, to: (@convention(c) (Int32) -> Void).self)
            let previous = read()
            write(1)
            accessibilityEnabled = true
            atexit_b {
                write(previous)
                dlclose(handle)
            }
        } catch {
            dlclose(handle)
            throw error
        }
    }

    static func elements(in root: UIView) -> [NSObject] {
        var seen: Set<ObjectIdentifier> = []
        var found: [NSObject] = []
        func visit(_ object: NSObject) {
            guard seen.insert(ObjectIdentifier(object)).inserted else { return }
            if let view = object as? UIView, view.isHidden || view.alpha == 0 { return }
            found.append(object)
            if let view = object as? UIView { view.subviews.forEach(visit) }
            for element in object.accessibilityElements ?? [] {
                if let child = element as? NSObject { visit(child) }
            }
            let count = object.accessibilityElementCount()
            if (1...1000).contains(count) {
                for index in 0..<count {
                    if let child = object.accessibilityElement(at: index) as? NSObject { visit(child) }
                }
            }
        }
        visit(root)
        return found
    }

    static func labels(in root: UIView) -> [String] {
        elements(in: root).flatMap { element -> [String] in
            [element.accessibilityLabel, (element as? UILabel)?.text, (element as? UITextView)?.text].compactMap { $0 }
        }
    }

    static func contains(_ identifier: String, in root: UIView) -> Bool {
        elements(in: root).contains {
            $0.responds(to: NSSelectorFromString("accessibilityIdentifier"))
                && ($0.value(forKey: "accessibilityIdentifier") as? String) == identifier
        }
    }
}

private struct EmptySessionStore: SessionStore {
    func read() -> StoredSession? { nil }
    func write(_ session: StoredSession?) {}
}

extension UIView {
    fileprivate func recursiveContains(identifier: String) -> Bool {
        accessibilityIdentifier == identifier || subviews.contains { $0.recursiveContains(identifier: identifier) }
    }
}

@MainActor private final class VisualSessionClient: MachineRequesting {
    var chatSnapshot: JSONValue?
    private var counts: [WireRequest: Int] = [:]
    private var waits: [WireRequest: CheckedContinuation<Void, Never>] = [:]
    func request(_ type: WireRequest, payload: JSONValue) async throws -> JSONValue {
        counts[type, default: 0] += 1
        defer { waits.removeValue(forKey: type)?.resume() }
        switch type {
        case .chatAttach: return try chatSnapshot ?? JSONValue.decode(Data(Self.chat.utf8))
        case .providerList: return ProviderWire.list([])
        case .sessionAttach:
            return .object([
                "screen": .string(
                    "\u{1b}[2J\u{1b}[H\u{1b}[32mbas@studio\u{1b}[0m ~/Development/ruimte\r\n$ bun run check\r\n\r\n\u{1b}[32m✓\u{1b}[0m TypeScript workspaces\r\n\u{1b}[32m✓\u{1b}[0m Contract generation\r\n\u{1b}[32m✓\u{1b}[0m Lint\r\n\r\n$ "
                ), "cols": .number(80), "rows": .number(24), "exited": .bool(false),
            ])
        case .sessionList: return .object(["sessions": .array([])])
        default: return .object([:])
        }
    }
    func subscribe(_ event: WireEvent, handler: @escaping @MainActor @Sendable (JSONValue) -> Void) -> () -> Void { {} }
    func waitFor(_ type: WireRequest) async {
        if counts[type, default: 0] > 0 {
            counts[type] = 0
            return
        }
        await withCheckedContinuation { waits[type] = $0 }
        counts[type] = 0
    }
    private static let chat = #"""
        {"info":{"chatId":"visual","provider":"codex","cwd":"/project","agentSessionId":null,"model":"gpt-6","selection":{"model":"gpt-6","options":{}},"runtimeMode":"supervised","status":"needs-you","running":true,"activeTurnId":"turn","slashCommands":[],"usage":{"contextTokens":4096,"contextWindow":128000,"costUsd":0,"turns":1},"createdAt":0},"items":[{"id":"user","kind":"user","text":"Build the native app and preserve the desktop terminal size.","createdAt":0,"turnId":"turn"},{"id":"tool","kind":"tool","name":"Read project contracts","toolUseId":"tool-call","parentToolUseId":null,"input":{"path":"packages/contracts"},"output":"Contract schemas loaded.","state":"done","createdAt":1,"turnId":"turn"},{"id":"reply","kind":"assistant","text":"## Ready for review\n\nThe terminal follows the existing screen. Direct connections use TURN only when needed.\n\n```swift\nlet snapshot = try await client.request(\"session.attach\", payload: payload)\n```\n\n| Surface | State |\n| --- | --- |\n| Chat | Streaming |\n| Terminal | Following |","streaming":false,"createdAt":2,"turnId":"turn"},{"id":"approval","kind":"approval","requestId":"approval","toolUseId":null,"toolName":"Run checks","input":{"command":"bun run check"},"description":"Run the project's validation checks.","canAllowAlways":false,"decision":"pending","createdAt":3,"turnId":"turn"}]}
        """#
}
