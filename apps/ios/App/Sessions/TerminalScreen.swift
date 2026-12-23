import RuimtePulsar
import RuimteTransport
@preconcurrency import SwiftTerm
import SwiftUI
import UIKit

/// What a terminal's view does beyond its screen: renaming it, starting its command again once it ended, and ending
/// it while the view stays.
struct TerminalViewActions {
    let rename: () -> Void
    let restart: () async -> Void
    let end: () -> Void
}

struct TerminalScreen: View {
    @State private var model: TerminalModel
    @AppStorage(Settings.terminalFontSize) private var fontSize
    @AppStorage(Settings.appearance) private var theme
    @AppStorage(Settings.terminalKeyBarHidden) private var keyBarHidden
    @State private var clearing = false
    @State private var keyboardShown = false
    let title: String
    /// False while the session is still being made, so the page stands with its bar before the screen attaches.
    let isPrepared: Bool
    let held: TerminalHeldCommand?
    /// Only the screen, for a page that holds a terminal's output under its own title, menu and bar: a launch's.
    let screenOnly: Bool
    let viewActions: TerminalViewActions?
    /// What runs in it, which leads the line under the title; without one the page's own subtitle does.
    let command: String?
    let subtitle: String?

    init(
        client: any MachineRequesting, sessionID: String, title: String, isPrepared: Bool = true,
        held: TerminalHeldCommand? = nil, screenOnly: Bool = false, viewActions: TerminalViewActions? = nil,
        command: String? = nil, subtitle: String? = nil
    ) {
        _model = State(initialValue: TerminalModel(client: client, sessionID: sessionID))
        self.title = title
        self.isPrepared = isPrepared
        self.held = held
        self.screenOnly = screenOnly
        self.viewActions = viewActions
        self.command = command
        self.subtitle = subtitle
    }

    /// The command or the page's subtitle, then whether the shell runs, as "bun dev · running".
    private var shownSubtitle: String? {
        let lead = command.flatMap { $0.isEmpty ? nil : $0 } ?? subtitle
        let state =
            model.exited
            ? String(localized: "exited", comment: "A terminal whose shell ended")
            : isPrepared && model.connected && !model.loading ? String(localized: "running") : nil
        let parts = [lead, state].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(spacing: 0) {
            if let error = model.error { SessionErrorBanner(message: error) { model.attach() } }
            NativeTerminal(model: model, fontSize: fontSize, theme: theme)
                .padding(.horizontal, 14).padding(.top, 14)
                .background(MobileStyle.inset)
                // A page of its own holds the screen as a card; a launch's page draws the card around it.
                .clipShape(RoundedRectangle(cornerRadius: screenOnly ? 0 : MobileMetrics.cardRadius))
                .padding(.horizontal, screenOnly ? 0 : 12).padding(.top, screenOnly ? 0 : 6)
                .overlay {
                    if model.loading { MobileLoadingRow(String(localized: "Loading terminal…")) }
                }
                // An ended shell says so under the title, where it covers no output; only a lost link floats here.
                .overlay(alignment: .top) {
                    if isPrepared && !model.exited && !model.connected {
                        MobileStatus(title: String(localized: "Reconnecting"), color: MobileStyle.statusNeedsYou)
                            .padding(.horizontal, 14).padding(.vertical, 8)
                            .glassEffect(.regular, in: .capsule)
                            .padding(.top, 8)
                    }
                }
        }
        .background(MobileStyle.surface)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !screenOnly {
                GlassEffectContainer(spacing: 8) {
                    VStack(spacing: 8) {
                        if let held {
                            TerminalHeldPrompt(held: held)
                        }
                        if !keyBarHidden {
                            TerminalKeyBar(model: model, keyboardShown: keyboardShown)
                                .disabled(!model.usable)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
            }
        }
        .modifier(TerminalChrome(title: title, subtitle: shownSubtitle, shown: !screenOnly) { actions })
        .onAppear { if isPrepared { model.start() } }
        .onChange(of: isPrepared) { _, prepared in if prepared { model.start() } }
        .onDisappear { model.stop() }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
            keyboardShown = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
            keyboardShown = false
        }
        .alert("Clear terminal scrollback?", isPresented: $clearing) {
            Button("Clear scrollback", role: .destructive) { Task { await model.clear() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This clears the terminal scrollback on every device.")
        }
        .onAppear { AppUsage.screen(.screenTerminal) }
    }

    private var actions: some View {
        Menu {
            Section {
                if let viewActions {
                    Button(String(localized: "Rename"), lucideIcon: "square-pen", action: viewActions.rename)
                }
                Button(String(localized: "Copy all output"), lucideIcon: "copy") {
                    UIPasteboard.general.string = model.bufferText?()
                }
                .disabled(model.loading)
                Button(
                    String(
                        localized: "terminal.clear", defaultValue: "Clear", comment: "Clears a terminal's scrollback"),
                    lucideIcon: "eraser"
                ) { clearing = true }
                .disabled(!model.usable)
                if let viewActions {
                    // Only an ended shell starts over, as on the desktop.
                    Button(String(localized: "Restart command"), lucideIcon: "rotate-cw") {
                        Task {
                            await viewActions.restart()
                            model.attach()
                        }
                    }
                    .disabled(!model.exited || !model.connected)
                }
            }
            Section("Following the machine's \(model.cols) × \(model.rows)") {
                Button(
                    keyBarHidden ? String(localized: "Show key bar") : String(localized: "Hide key bar"),
                    lucideIcon: "keyboard"
                ) {
                    keyBarHidden.toggle()
                }
                Menu {
                    ForEach([10.0, 12, 13, 14, 16, 18, 20], id: \.self) { size in
                        Button("\(Int(size)) pt") { fontSize = size }
                    }
                } label: {
                    Label(String(localized: "Font size"), lucideIcon: "a-large-small")
                }
                Picker(selection: $theme) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                } label: {
                    Label(String(localized: "Theme"), lucideIcon: "sun-moon")
                }
                .pickerStyle(.menu)
                Button(String(localized: "Reload screen"), lucideIcon: "refresh-cw") { model.attach() }
            }
            if let viewActions {
                Section {
                    Button(String(localized: "End terminal…"), lucideIcon: "circle-stop", role: .destructive) {
                        viewActions.end()
                    }
                    .disabled(model.exited)
                }
            }
        } label: {
            Image(lucide: "ellipsis")
        }
        .accessibilityLabel("Terminal actions")
    }
}

/// A terminal page's title and its menu, left to the page around a screen that shows output alone.
private struct TerminalChrome<Actions: View>: ViewModifier {
    let title: String
    let subtitle: String?
    let shown: Bool
    @ViewBuilder var actions: Actions

    func body(content: Content) -> some View {
        if shown {
            content
                .navigationTitle(title)
                .modifier(PhoneSubtitle(text: subtitle))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(id: "terminal.actions", placement: .topBarTrailing) { actions }
                }
        } else {
            content
        }
    }
}

private struct NativeTerminal: UIViewRepresentable {
    let model: TerminalModel
    let fontSize: Double
    let theme: String

    func makeUIView(context: Context) -> TerminalContainer {
        let container = TerminalContainer()
        container.terminal.terminalDelegate = context.coordinator
        bind(container)
        return container
    }

    private func bind(_ container: TerminalContainer) {
        container.terminal.onClear = { Task { await model.clear() } }
        model.render = { [weak container] text, reset in
            guard let terminal = container?.terminal else { return }
            if reset { terminal.getTerminal().resetToInitialState() }
            terminal.feed(text: text)
        }
        model.resizeDisplay = { [weak container] cols, rows in container?.setDimensions(cols: cols, rows: rows) }
        model.applicationCursor = { [weak container] in container?.terminal.getTerminal().applicationCursor ?? false }
        model.toggleKeyboard = { [weak container] in container?.toggleKeyboard() }
        model.bufferText = { [weak container] in
            guard let data = container?.terminal.getTerminal().getBufferAsData() else { return "" }
            return String(decoding: data, as: UTF8.self)
        }
        model.flushOutput()
    }

    func updateUIView(_ container: TerminalContainer, context: Context) {
        context.coordinator.model = model
        bind(container)
        container.configure(fontSize: fontSize, theme: theme)
        container.setDimensions(cols: model.cols, rows: model.rows)
        container.terminal.isUserInteractionEnabled = model.usable
    }

    static func dismantleUIView(_ container: TerminalContainer, coordinator: Coordinator) {
        container.terminal.updateUiClosed()
        container.terminal.terminalDelegate = nil
        container.terminal.onClear = nil
    }

    func makeCoordinator() -> Coordinator { Coordinator(model: model) }

    @MainActor final class Coordinator: NSObject, @preconcurrency TerminalViewDelegate {
        var model: TerminalModel
        init(model: TerminalModel) { self.model = model }
        func send(source: TerminalView, data: ArraySlice<UInt8>) { model.type(String(decoding: data, as: UTF8.self)) }
        func sizeChanged(source: TerminalView, newCols: Int, newRows: Int) {
            // Following the remote PTY must never resize another client's shell.
        }
        func setTerminalTitle(source: TerminalView, title: String) {}
        func hostCurrentDirectoryUpdate(source: TerminalView, directory: String?) {}
        func scrolled(source: TerminalView, position: Double) {}
        func requestOpenLink(source: TerminalView, link: String, params: [String: String]) {
            guard let url = URL(string: link), ["https", "http"].contains(url.scheme?.lowercased() ?? "") else {
                return
            }
            UIApplication.shared.open(url)
        }
        func bell(source: TerminalView) { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        func clipboardCopy(source: TerminalView, content: Data) {}
        func clipboardRead(source: TerminalView) -> Data? { nil }
        func iTermContent(source: TerminalView, content: ArraySlice<UInt8>) {}
        func rangeChanged(source: TerminalView, startY: Int, endY: Int) {}
    }
}

@MainActor
final class TerminalContainer: UIScrollView {
    let terminal = RemoteTerminalView(frame: .zero)
    private var cols = 80
    private var rows = 24
    private var chosenFont = 0.0
    private var chosenTheme = ""
    private let focusTap = UITapGestureRecognizer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(terminal)
        alwaysBounceHorizontal = true
        isDirectionalLockEnabled = true
        terminal.accessibilityIdentifier = "terminal.screen"
        // `TerminalKeyBar` has these keys, and SwiftTerm's own row would stand under it whenever the keyboard is up.
        terminal.inputAccessoryView = nil
        terminal.changeScrollback(10000)
        focusTap.addTarget(self, action: #selector(focusTerminal))
        addGestureRecognizer(focusTap)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is unavailable") }

    func configure(fontSize: Double, theme: String) {
        if chosenFont != fontSize {
            chosenFont = fontSize
            terminal.font = .monospacedSystemFont(ofSize: fontSize, weight: .regular)
            setNeedsLayout()
        }
        if chosenTheme != theme {
            chosenTheme = theme
            overrideUserInterfaceStyle = theme == "dark" ? .dark : theme == "light" ? .light : .unspecified
            terminal.nativeBackgroundColor = MobileStyle.insetColor
            terminal.nativeForegroundColor = MobileStyle.textColor
            backgroundColor = MobileStyle.insetColor
        }
    }

    func setDimensions(cols: Int, rows: Int) {
        guard self.cols != cols || self.rows != rows else { return }
        self.cols = cols
        self.rows = rows
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let emulator = terminal.getTerminal()
        if emulator.cols != cols || emulator.rows != rows {
            // The view's own `resize` soft-resets as well, which drops the cursor, modes and scroll region a program
            // on the remote set.
            emulator.resize(cols: cols, rows: rows)
            terminal.sizeChanged(source: emulator)
        }
        // SwiftTerm sizes its grid from the frame on its own, so the frame is the remote grid and nothing else. Half a
        // cell over it keeps its division by the cell size from rounding a row or column away.
        let grid = terminal.getOptimalFrameSize().size
        let size = CGSize(
            width: grid.width + grid.width / CGFloat(2 * cols), height: grid.height + grid.height / CGFloat(2 * rows))
        if terminal.frame.size != size {
            terminal.frame = CGRect(origin: .zero, size: size)
        }
        contentSize = size
    }

    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        if recognizer === focusTap { return !terminal.frame.contains(recognizer.location(in: self)) }
        return super.gestureRecognizerShouldBegin(recognizer)
    }

    func toggleKeyboard() {
        if terminal.isFirstResponder {
            _ = terminal.resignFirstResponder()
        } else if terminal.isUserInteractionEnabled {
            _ = terminal.becomeFirstResponder()
        }
    }

    /// A grid smaller than the screen leaves room beside it, where a tap still brings up the keyboard.
    @objc private func focusTerminal() {
        guard terminal.isUserInteractionEnabled else { return }
        terminal.becomeFirstResponder()
    }

    // The terminal's own shortcuts land here: SwiftTerm refuses every action it does not know, which passes them on to
    // the next responder.
    @objc func lineStart() { terminal.send(txt: "\u{1b}[H") }
    @objc func lineEnd() { terminal.send(txt: "\u{1b}[F") }
    @objc func wordBack() { terminal.send(txt: "\u{1b}b") }
    @objc func wordForward() { terminal.send(txt: "\u{1b}f") }
    @objc func eraseLine() { terminal.send(txt: "\u{15}") }
    @objc func clearScrollback() { terminal.onClear?() }

    /// Clears the terminal that has the keyboard; false when none has it. The palette has the same key in the menu bar,
    /// which may get it first.
    static func clearFocused() -> Bool {
        UIApplication.shared.sendAction(#selector(clearScrollback), to: nil, from: nil, for: nil)
    }
}

@MainActor
final class RemoteTerminalView: TerminalView {
    var onClear: (() -> Void)?
    override var keyCommands: [UIKeyCommand]? {
        (super.keyCommands ?? []) + [
            UIKeyCommand(
                input: UIKeyCommand.inputLeftArrow, modifierFlags: .command,
                action: #selector(TerminalContainer.lineStart)),
            UIKeyCommand(
                input: UIKeyCommand.inputRightArrow, modifierFlags: .command,
                action: #selector(TerminalContainer.lineEnd)),
            UIKeyCommand(
                input: UIKeyCommand.inputLeftArrow, modifierFlags: .alternate,
                action: #selector(TerminalContainer.wordBack)),
            UIKeyCommand(
                input: UIKeyCommand.inputRightArrow, modifierFlags: .alternate,
                action: #selector(TerminalContainer.wordForward)),
            UIKeyCommand(
                input: "\u{08}", modifierFlags: .command, action: #selector(TerminalContainer.eraseLine)),
            UIKeyCommand(
                input: "k", modifierFlags: .command, action: #selector(TerminalContainer.clearScrollback)),
        ]
    }

    override func paste(_ sender: Any?) {
        guard let text = UIPasteboard.general.string else { return }
        guard text.count > 4000 else {
            super.paste(sender)
            return
        }
        var responder: UIResponder? = self
        while responder != nil, !(responder is UIViewController) { responder = responder?.next }
        guard let controller = responder as? UIViewController else { return }
        let alert = UIAlertController(
            title: String(localized: "Paste \(text.count) characters?"),
            message: String(localized: "This text goes to the running terminal."),
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel))
        alert.addAction(
            UIAlertAction(title: String(localized: "Paste"), style: .default) { [weak self] _ in
                guard let self else { return }
                let bracketed = getTerminal().bracketedPasteMode
                if bracketed { send(txt: "\u{1b}[200~") }
                send(txt: text)
                if bracketed { send(txt: "\u{1b}[201~") }
            })
        controller.present(alert, animated: true)
    }
}
