import Observation
import SwiftUI
import UIKit
import WebKit

@MainActor @Observable
private final class BrowserState {
    var address: String
    var loading = false
    var back = false
    var forward = false
    var problem: String?
    var webView: WKWebView?
    init(_ address: String) { self.address = address }
    func navigate() {
        guard let full = ViewSettings.address(address), let url = URL(string: full) else {
            problem = String(localized: "Enter an HTTP or HTTPS address.")
            return
        }
        // The web view runs on this phone, so a loopback address would reach the phone and not the project's machine.
        if let sentence = BrowserLoopback.refusal(for: url) {
            problem = sentence
            return
        }
        problem = nil
        webView?.load(URLRequest(url: url))
    }
    func restoreAddress() {
        if let url = webView?.url { address = url.absoluteString }
    }
}

/// A page in the browser of a view, with its address under the title, the way back and forward, reloading and
/// sharing in the bar at the bottom, and a new address from the menu.
struct BrowserPage: View {
    @State private var state: BrowserState
    @State private var editing = false
    @State private var typed = ""
    /// The machine of the project, which a loopback address is on.
    let machineName: String?
    init(url: String, machineName: String? = nil) {
        _state = State(initialValue: BrowserState(url))
        self.machineName = machineName
    }
    private var url: URL? {
        URL(string: state.address).flatMap { ["http", "https"].contains($0.scheme?.lowercased() ?? "") ? $0 : nil }
    }
    /// What can leave the phone: an address on the project's machine means nothing anywhere else.
    private var sharable: URL? { url.flatMap { BrowserLoopback.isLoopback($0) ? nil : $0 } }

    /// The host and port, and for a loopback address the machine it is on, as "localhost:5173 · on MacBook Pro".
    private var subtitle: String {
        guard let url, let host = url.host() else { return state.address }
        let address = url.port.map { "\(host):\($0)" } ?? host
        guard BrowserLoopback.isLoopback(url), let machineName else { return address }
        return String(
            localized: "\(address) · on \(machineName)",
            comment: "A browser's address, then the machine it is on")
    }

    var body: some View {
        MobileScrollViewport { insets in
            BrowserContent(state: state, viewportInsets: insets)
        }
        .overlay(alignment: .bottom) {
            if let problem = state.problem {
                Text(problem).font(.footnote).multilineTextAlignment(.center)
                    .padding(.horizontal, 16).padding(.vertical, 8)
                    .glassEffect(.regular, in: .capsule)
                    .padding(.horizontal, 16).padding(.bottom, 8)
            }
        }
        .pageBottomBar {
            Button {
                state.webView?.goBack()
            } label: {
                Image(lucide: "chevron-left", size: 18)
            }
            .disabled(!state.back)
            .accessibilityLabel("Back")
            Button {
                state.webView?.goForward()
            } label: {
                Image(lucide: "chevron-right", size: 18)
            }
            .disabled(!state.forward)
            .accessibilityLabel("Forward")
            Spacer()
            Button {
                if state.loading { state.webView?.stopLoading() } else { state.webView?.reload() }
            } label: {
                Image(lucide: state.loading ? "x" : "rotate-cw", size: 18)
            }
            .accessibilityLabel(state.loading ? "Stop" : "Reload")
            if let sharable {
                ShareLink(item: sharable) { Image(lucide: "share", size: 18) }
                    .accessibilityLabel("Share")
            } else {
                Button {} label: { Image(lucide: "share", size: 18) }
                    .disabled(true)
                    .accessibilityLabel("Share")
            }
        }
        .navigationSubtitle(subtitle)
        .toolbar {
            ToolbarItem(id: "browser.actions", placement: .topBarTrailing) { moreMenu }
        }
        .alert("Address", isPresented: $editing) {
            TextField("https://", text: $typed)
                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Go") {
                state.address = typed
                state.navigate()
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    private var moreMenu: some View {
        Menu {
            Button(String(localized: "Go to address"), lucideIcon: "globe") {
                typed = state.address
                editing = true
            }
            if let sharable {
                Button(String(localized: "Copy link"), lucideIcon: "copy") { UIPasteboard.general.url = sharable }
                Button(String(localized: "Open in Safari"), lucideIcon: "external-link") {
                    UIApplication.shared.open(sharable)
                }
            }
        } label: {
            Image(lucide: "ellipsis")
        }
        .accessibilityLabel("Page actions")
    }
}

private struct BrowserContent: UIViewRepresentable {
    let state: BrowserState
    let viewportInsets: UIEdgeInsets
    func makeCoordinator() -> Coordinator { Coordinator(state) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Browser pages keep the system's cookies but get no bridge into the machine or the app's credentials.
        configuration.websiteDataStore = .default()
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.allowsBackForwardNavigationGestures = true
        // Before a page draws, or when one is refused, the view shows the app's ground rather than a white sheet.
        view.isOpaque = false
        view.backgroundColor = MobileStyle.surfaceColor
        view.scrollView.backgroundColor = MobileStyle.surfaceColor
        view.scrollView.contentInsetAdjustmentBehavior = .never
        state.webView = view
        // The first page waits for the rules that keep a site from asking this phone's loopback for assets.
        Task { @MainActor in
            if let rules = await BrowserLoopback.compiledRules() { view.configuration.userContentController.add(rules) }
            state.navigate()
        }
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {
        view.scrollView.contentInset = viewportInsets
        view.scrollView.scrollIndicatorInsets = viewportInsets
        // The scroll inset only moves the page; the page's own fixed and sticky parts follow the layout viewport.
        view.obscuredContentInsets = viewportInsets
    }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        coordinator.state.webView = nil
    }
    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let state: BrowserState
        init(_ state: BrowserState) { self.state = state }
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy
        {
            guard let url = action.request.url, ["http", "https", "about"].contains(url.scheme?.lowercased() ?? "")
            else { return .cancel }
            // Every navigation passes here: redirects, back and forward, links and frames included.
            if let sentence = BrowserLoopback.refusal(for: url) {
                if action.targetFrame?.isMainFrame ?? true { state.problem = sentence }
                return .cancel
            }
            return .allow
        }
        func webView(
            _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
            for action: WKNavigationAction, windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if action.targetFrame == nil, let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") {
                webView.load(action.request)
            }
            return nil
        }
        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            state.loading = true
            state.problem = nil
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { update(webView) }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            report(error, webView)
        }
        func webView(
            _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error
        ) {
            report(error, webView)
        }
        /// Tapping a second link while the first page is still loading fails the first one as cancelled. Nobody
        /// walked into an error there, so the address bar says nothing about it.
        private func report(_ error: Error, _ webView: WKWebView) {
            if (error as? URLError)?.code != .cancelled {
                state.problem = error.localizedDescription
            }
            update(webView)
        }
        private func update(_ webView: WKWebView) {
            state.loading = false
            state.back = webView.canGoBack
            state.forward = webView.canGoForward
            if let url = webView.url { state.address = url.absoluteString }
        }
    }
}
