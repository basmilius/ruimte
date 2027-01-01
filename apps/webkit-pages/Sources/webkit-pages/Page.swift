import AppKit
import Network
import WebKit
import WebKitPagesCore

/// One page with cookies, storage and a proxy of its own.
@MainActor
final class Page: NSObject {
    private let id: String
    private let window: PageWindow
    private let view: PageView
    private var size: NSSize
    private var address: NSKeyValueObservation?
    /// The load of the command that waits for its page.
    private var loading: (navigation: WKNavigation?, settle: CheckedContinuation<Void, Error>)?
    /// Loads the daemon has yet to allow or refuse.
    private var decisions: [Int: (main: Bool, settle: (WKNavigationActionPolicy) -> Void)] = [:]
    private var lastDecision = 0
    private var lastEvent = 0

    /// `.allow` that opens no other app for a link that app claims.
    private static let allowHere = WKNavigationActionPolicy(rawValue: WKNavigationActionPolicy.allow.rawValue + 2) ?? .allow

    init(id: String, size: NSSize, proxyPort: UInt16, rules: WKContentRuleList) {
        self.id = id
        self.size = size
        let store = WKWebsiteDataStore.nonPersistent()
        var proxy = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: proxyPort)!))
        proxy.allowFailover = false
        store.proxyConfigurations = [proxy]

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        // WebRTC sends UDP, which no SOCKS proxy carries.
        PageView.set(configuration.preferences, "_setPeerConnectionEnabled:", false)
        configuration.userContentController.add(rules)
        configuration.userContentController.addUserScript(
            WKUserScript(source: Scripts.observer, injectionTime: .atDocumentStart, forMainFrameOnly: false))

        window = PageWindow(size: size)
        view = PageView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
        super.init()
        configuration.userContentController.add(Ear(page: self), name: "ruimte")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsMagnification = false
        view.allowsLinkPreview = false
        // Outside every screen a page counts as covered, and stops its timers and its pictures.
        PageView.set(view, "_setWindowOcclusionDetectionEnabled:", false)
        window.contentView = view
        window.orderBack(nil)
        window.makeFirstResponder(view)
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: window)
        address = view.observe(\.url) { [weak self] _, _ in
            MainActor.assumeIsolated {
                self?.moved()
            }
        }
    }

    func close() {
        settle(.failure(Refusal("gone", "The page is closed")))
        address = nil
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        window.contentView = nil
        window.close()
    }

    func use(_ rules: WKContentRuleList) {
        view.configuration.userContentController.removeAllContentRuleLists()
        view.configuration.userContentController.add(rules)
    }

    /// Resolves once the new page is there, before everything on it loaded.
    func navigate(_ url: URL) async throws {
        settle(.failure(Refusal("cancelled", "Another load took over")))
        try await withCheckedThrowingContinuation { settle in
            loading = (nil, settle)
            loading?.navigation = view.load(URLRequest(url: url))
        }
    }

    func decide(_ decision: Int, allow: Bool) {
        guard let load = decisions.removeValue(forKey: decision) else {
            return
        }
        load.settle(allow ? Self.allowHere : .cancel)
        // WebKit says nothing of a load it was not allowed to begin.
        if load.main && !allow {
            settle(.failure(Refusal("cancelled", "The load was refused")))
        }
    }

    /// The value of a script as JSON, or nil for one that has none.
    func evaluate(_ source: String) async throws -> String? {
        do {
            return try await call(Scripts.value(of: source))
        } catch let refusal as Refusal where refusal.code == "script" && refusal.message.hasPrefix("SyntaxError") {
            if (try? await view.callAsyncJavaScript(Scripts.parses(source), contentWorld: .page)) != nil {
                throw refusal
            }
        }
        // No expression, so statements, whose value is that of the last one.
        do {
            guard let value = try await view.evaluateJavaScript(source), !(value is NSNull) else {
                return nil
            }
            let data = try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
            return String(decoding: data, as: UTF8.self)
        } catch {
            throw Self.scriptProblem(error)
        }
    }

    func move(to point: NSPoint) async {
        guard let event = mouse(.mouseMoved, at: point, clicks: 0) else {
            return
        }
        // WebKit hears of a pointer that moves only through whoever owns its tracking areas.
        let owner = view.trackingAreas.first { $0.options.contains(.mouseMoved) }?.owner as? NSObject
        if let owner, owner.responds(to: #selector(NSResponder.mouseMoved)) {
            owner.perform(#selector(NSResponder.mouseMoved), with: event)
        } else {
            view.mouseMoved(with: event)
        }
        await pointerArrived()
    }

    func click(at point: NSPoint, button: String, count: Int) async {
        for clicks in 1...max(1, count) {
            switch button {
            case "right":
                mouse(.rightMouseDown, at: point, clicks: clicks).map(view.rightMouseDown)
                mouse(.rightMouseUp, at: point, clicks: clicks).map(view.rightMouseUp)
            case "middle":
                middle(.otherMouseDown, at: point, clicks: clicks).map(view.otherMouseDown)
                middle(.otherMouseUp, at: point, clicks: clicks).map(view.otherMouseUp)
            default:
                mouse(.leftMouseDown, at: point, clicks: clicks).map(view.mouseDown)
                mouse(.leftMouseUp, at: point, clicks: clicks).map(view.mouseUp)
            }
        }
        await pointerArrived()
    }

    func scroll(at point: NSPoint, by deltaY: Double) {
        guard
            let wheel = CGEvent(
                scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: Int32(-deltaY.rounded()), wheel2: 0, wheel3: 0)
        else {
            return
        }
        wheel.location = withoutWindow(point)
        NSEvent(cgEvent: wheel).map(view.scrollWheel)
    }

    func key(_ key: String, code: String, down: Bool, modifiers: Int) async {
        let flags = Self.flags(modifiers)
        let keyCode = KeyCodes.code(code) ?? 0
        let type: NSEvent.EventType = KeyCodes.isModifier(key) ? .flagsChanged : down ? .keyDown : .keyUp
        let text = KeyCodes.isModifier(key) ? "" : KeyCodes.text(of: key)
        guard
            let event = NSEvent.keyEvent(
                with: type, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: keyCode)
        else {
            return
        }
        await withCheckedContinuation { done in
            // Sent ahead of the key, so the page hears it. A page the key leads away from answers with an error, which is as good.
            view.callAsyncJavaScript(Scripts.heard(down ? "keydown" : "keyup"), in: nil, in: .defaultClient) { _ in done.resume() }
            switch type {
            case .flagsChanged: view.flagsChanged(with: event)
            case .keyDown: view.keyDown(with: event)
            default: view.keyUp(with: event)
            }
        }
    }

    /// The page at one pixel per CSS pixel, whatever the screens of this Mac are.
    func picture(jpeg: Bool, height: Double?) async throws -> Data {
        guard let height, height > size.height else {
            return try await drawing(jpeg: jpeg)
        }
        // WebKit draws only what its view shows, so for a moment that is all of the page, which then has nothing left to scroll.
        let shown = size
        let place = try? await view.callAsyncJavaScript("return [scrollX, scrollY]", contentWorld: .defaultClient)
        resize(to: NSSize(width: size.width, height: height))
        await drawn()
        let result: Result<Data, Error>
        do {
            result = .success(try await drawing(jpeg: jpeg))
        } catch {
            result = .failure(error)
        }
        resize(to: shown)
        await drawn()
        if let place {
            _ = try? await view.callAsyncJavaScript(
                "scrollTo({ left: place[0], top: place[1], behavior: 'instant' })", arguments: ["place": place], contentWorld: .defaultClient)
        }
        return try result.get()
    }

    /// Resolves once the page took its size and drew itself.
    private func drawn() async {
        _ = try? await view.callAsyncJavaScript(
            "await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))", contentWorld: .defaultClient)
    }

    private func drawing(jpeg: Bool) async throws -> Data {
        let image = try await view.takeSnapshot(configuration: nil)
        guard
            let bitmap = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: Int(size.width), pixelsHigh: Int(size.height), bitsPerSample: 8, samplesPerPixel: 4,
                hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        else {
            throw Refusal("failed", "The picture does not fit in memory")
        }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSGraphicsContext.current?.imageInterpolation = .high
        image.draw(in: NSRect(origin: .zero, size: size))
        NSGraphicsContext.restoreGraphicsState()
        guard let data = bitmap.representation(using: jpeg ? .jpeg : .png, properties: jpeg ? [.compressionFactor: 0.8] : [:]) else {
            throw Refusal("failed", "The picture could not be written")
        }
        return data
    }

    fileprivate func heard(_ message: Any) {
        if let message = message as? [String: Any] {
            Wire.tell(id, "said", message)
        }
    }

    /// WebKit takes the pointer in line and answers before the page heard of it, so a script asked right after would run first.
    private func pointerArrived() async {
        let selector = NSSelectorFromString("_doAfterProcessingAllPendingMouseEvents:")
        guard view.responds(to: selector) else {
            return
        }
        await withCheckedContinuation { done in
            let block: @convention(block) () -> Void = { done.resume() }
            view.perform(selector, with: block)
        }
    }

    private func resize(to size: NSSize) {
        self.size = size
        window.setContentSize(size)
        view.setFrameSize(size)
    }

    private func moved() {
        if let url = view.url?.absoluteString {
            Wire.tell(id, "moved", ["url": url])
        }
    }

    private func settle(_ result: Result<Void, Error>) {
        let waiting = loading
        loading = nil
        waiting?.settle.resume(with: result)
    }

    private func call(_ body: String) async throws -> String? {
        do {
            return try await view.callAsyncJavaScript(body, contentWorld: .page) as? String
        } catch {
            throw Self.scriptProblem(error)
        }
    }

    private func inWindow(_ point: NSPoint) -> NSPoint {
        NSPoint(x: point.x, y: size.height - point.y)
    }

    /// Every press gets a number of its own: one that repeats reads as the press that only brought the window forward, and clicks nothing.
    private func mouse(_ type: NSEvent.EventType, at point: NSPoint, clicks: Int) -> NSEvent? {
        lastEvent += 1
        return NSEvent.mouseEvent(
            with: type, location: inWindow(point), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber, context: nil, eventNumber: lastEvent, clickCount: clicks, pressure: clicks > 0 ? 1 : 0)
    }

    /// AppKit makes no mouse event with a button of choice, and the page would take this one for the left button.
    private func middle(_ type: CGEventType, at point: NSPoint, clicks: Int) -> NSEvent? {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: withoutWindow(point), mouseButton: .center) else {
            return nil
        }
        lastEvent += 1
        event.setIntegerValueField(.mouseEventNumber, value: Int64(lastEvent))
        event.setIntegerValueField(.mouseEventClickState, value: Int64(clicks))
        return NSEvent(cgEvent: event)
    }

    /// An event without a window reads its place from the screen, so that place is what it has to be in the window.
    private func withoutWindow(_ point: NSPoint) -> CGPoint {
        let place = inWindow(point)
        return CGPoint(x: place.x, y: (NSScreen.screens.first?.frame.height ?? 0) - place.y)
    }

    private static func flags(_ modifiers: Int) -> NSEvent.ModifierFlags {
        let bits: [(Int, NSEvent.ModifierFlags)] = [(1, .option), (2, .control), (4, .command), (8, .shift)]
        return bits.reduce(into: []) { flags, bit in
            if modifiers & bit.0 != 0 {
                flags.insert(bit.1)
            }
        }
    }

    /// Only a script that threw is told as one. The rest is a page that went away under it.
    private static func scriptProblem(_ error: Error) -> Refusal {
        let known = error as NSError
        if let thrown = known.userInfo["WKJavaScriptExceptionMessage"] as? String {
            return Refusal("script", thrown)
        }
        return Refusal("failed", known.localizedDescription)
    }
}

extension Page: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased(), !action.shouldPerformDownload else {
            return decisionHandler(.cancel)
        }
        if ["about", "data", "blob"].contains(scheme) {
            return decisionHandler(Self.allowHere)
        }
        // Any other scheme opens an app of the person, or a file.
        guard ["http", "https"].contains(scheme) else {
            return decisionHandler(.cancel)
        }
        let main = action.targetFrame?.isMainFrame ?? true
        lastDecision += 1
        decisions[lastDecision] = (main, decisionHandler)
        Wire.tell(id, "loads", ["decision": lastDecision, "url": url.absoluteString, "main": main])
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let http = response.response as? HTTPURLResponse
        let attached = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        let empty = http.map { $0.statusCode == 204 || $0.statusCode == 205 } ?? false
        if response.canShowMIMEType && !attached && !empty {
            return decisionHandler(.allow)
        }
        if response.isForMainFrame {
            settle(.failure(Refusal("no-page", "No page came")))
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        Wire.tell(id, "arrived")
        if loading?.navigation === navigation {
            settle(.success(()))
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard loading?.navigation === navigation else {
            return
        }
        let problem = error as NSError
        // 102 is a load this page was not allowed, or one another took the place of.
        let cancelled = problem.code == NSURLErrorCancelled || problem.domain == "WebKitErrorDomain" && problem.code == 102
        settle(.failure(Refusal(cancelled ? "cancelled" : "load", problem.localizedDescription)))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        settle(.failure(Refusal("gone", "The page crashed")))
        Wire.tell(id, "gone")
    }

    /// The key WebKit keeps the keys of a page under, which it would otherwise ask the person's keychain for.
    @objc(_webCryptoMasterKeyForWebView:)
    func webCryptoMasterKey(for webView: WKWebView) -> Data {
        Data((0..<16).map { _ in UInt8.random(in: 0...255) })
    }
}

extension Page: WKUIDelegate {
    /// A new window opens in the same page, so none runs that nobody watches.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures)
        -> WKWebView?
    {
        view.load(action.request)
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        Wire.tell(id, "dialog", ["kind": "alert", "text": message])
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        Wire.tell(id, "dialog", ["kind": "confirm", "text": message])
        return false
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        Wire.tell(id, "dialog", ["kind": "prompt", "text": prompt])
        return nil
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        nil
    }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async
        -> WKPermissionDecision
    {
        .deny
    }
}

/// Hears the observer script. WebKit holds on to its handler, so this one holds no page.
private final class Ear: NSObject, WKScriptMessageHandler {
    private weak var page: Page?

    init(page: Page) {
        self.page = page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        page?.heard(message.body)
    }
}
