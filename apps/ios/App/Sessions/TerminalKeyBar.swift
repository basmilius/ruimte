import SwiftUI

enum TerminalKeys {
    static let escape = "\u{1b}"
    static let tab = "\t"
    static let backTab = "\u{1b}[Z"
    static let interrupt = "\u{03}"

    /// The control character a typed key becomes after Ctrl, as a terminal keyboard sends it; nil for a key that has
    /// none, which then goes out as typed.
    static func control(_ text: String) -> String? {
        guard text.unicodeScalars.count == 1, let scalar = text.unicodeScalars.first, scalar.isASCII else {
            return nil
        }
        let value = scalar.value
        switch value {
        case 0x61...0x7a: return String(UnicodeScalar(UInt8(value - 0x60)))
        case 0x40...0x5f: return String(UnicodeScalar(UInt8(value - 0x40)))
        case 0x20: return "\u{0}"
        case 0x3f: return "\u{7f}"
        default: return nil
        }
    }

    /// An arrow key, in the form the program on the other end asked for: application mode (vim, less, a REPL's
    /// history) reads `ESC O`, a plain shell `ESC [`.
    static func arrow(up: Bool, applicationCursor: Bool) -> String {
        escape + (applicationCursor ? "O" : "[") + (up ? "A" : "B")
    }

    static func arrow(right: Bool, applicationCursor: Bool) -> String {
        escape + (applicationCursor ? "O" : "[") + (right ? "C" : "D")
    }
}

/// A command from the project file that waits above the terminal until a person on this machine approves it.
struct TerminalHeldCommand {
    let command: String
    let enabled: Bool
    let run: () -> Void
}

/// The held command as a prompt of glass above the keys, in place of a bar across the top. It has room for one line, so
/// Run shows the whole command before anything runs.
struct TerminalHeldPrompt: View {
    let held: TerminalHeldCommand
    @State private var asking = false

    var body: some View {
        HStack(spacing: 12) {
            Image(lucide: "hand", size: 16).foregroundStyle(MobileStyle.statusNeedsYou)
            VStack(alignment: .leading, spacing: 1) {
                Text("From the project file").font(.caption).foregroundStyle(MobileStyle.muted)
                Text(verbatim: VisibleText.of(held.command)).font(.callout.monospaced()).lineLimit(1)
                    .truncationMode(.middle)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                asking = true
            } label: {
                Label(String(localized: "Run"), lucideIcon: "play")
            }
            .buttonStyle(.mobileGlassProminent)
            .disabled(!held.enabled)
        }
        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 8)
        .glassEffect(.regular, in: .capsule)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Run \(held.command)? It comes from the project file.")
        .mobileSheet(isPresented: $asking) {
            TerminalHeldSheet(held: held) { asking = false }
        }
    }
}

/// The whole command a terminal waits to run, with every character in it to see, as a held launch asks.
struct TerminalHeldSheet: View {
    let held: TerminalHeldCommand
    let close: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MobileSpacing.medium) {
                    Text("It runs only once you approve it:")
                        .font(.subheadline)
                        .foregroundStyle(MobileStyle.muted)
                    Text(verbatim: "$ \(VisibleText.of(held.command))")
                        .font(.footnote.monospaced())
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(MobileStyle.fill, in: RoundedRectangle(cornerRadius: MobileMetrics.tileRadius))
                    VStack(spacing: MobileSpacing.small) {
                        Button("Run") {
                            close()
                            held.run()
                        }
                        .buttonStyle(MobileCapsuleButtonStyle(prominent: true, size: .large))
                        .disabled(!held.enabled)
                        Button("Cancel", action: close)
                            .buttonStyle(MobileCapsuleButtonStyle(size: .large))
                    }
                    .padding(.top, MobileSpacing.xSmall)
                }
                .padding(.horizontal, MobileSpacing.large)
                .padding(.bottom, MobileSpacing.large)
            }
            .navigationTitle("Run a command from the project file?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { CloseButton(action: close) }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// The keys a phone keyboard lacks, as a capsule of glass under the terminal. Ctrl stays down for the next key, and an
/// arrow repeats while it is held. The keys scroll where they do not fit; the keyboard's own stays in reach.
struct TerminalKeyBar: View {
    let model: TerminalModel
    let keyboardShown: Bool

    var body: some View {
        HStack(spacing: 0) {
            ViewThatFits(in: .horizontal) {
                keys
                ScrollView(.horizontal, showsIndicators: false) { keys }
            }
            key(
                lucide: keyboardShown ? "keyboard-off" : "keyboard",
                label: keyboardShown ? String(localized: "Hide keyboard") : String(localized: "Keyboard")
            ) { model.toggleKeyboard?() }
        }
        .padding(.horizontal, 6).padding(.vertical, 4)
        .clipShape(.capsule)
        .glassEffect(.regular.interactive(), in: .capsule)
    }

    private var keys: some View {
        HStack(spacing: 0) {
            key("esc", label: String(localized: "Escape", comment: "The Escape key")) {
                model.write(TerminalKeys.escape)
            }
            key("tab", label: String(localized: "Tab", comment: "The Tab key")) { model.write(TerminalKeys.tab) }
            key("⇧tab", label: String(localized: "Shift Tab", comment: "The Tab key with Shift held")) {
                model.write(TerminalKeys.backTab)
            }
            key("^C", label: String(localized: "Control C", comment: "The C key with Control held")) {
                model.write(TerminalKeys.interrupt)
            }
            Button {
                model.controlArmed.toggle()
            } label: {
                keyFace("ctrl")
                    .background(model.controlArmed ? MobileStyle.accent.opacity(0.28) : .clear, in: .capsule)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Control")
            .accessibilityAddTraits(model.controlArmed ? .isSelected : [])
            Group {
                key(lucide: "arrow-up", label: String(localized: "Up", comment: "The up arrow key")) {
                    model.arrow(up: true)
                }
                key(lucide: "arrow-down", label: String(localized: "Down", comment: "The down arrow key")) {
                    model.arrow(up: false)
                }
                key(lucide: "arrow-left", label: String(localized: "Left", comment: "The left arrow key")) {
                    model.arrow(right: false)
                }
                key(lucide: "arrow-right", label: String(localized: "Right", comment: "The right arrow key")) {
                    model.arrow(right: true)
                }
            }
            .buttonRepeatBehavior(.enabled)
        }
    }

    private func key(_ title: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { keyFace(title) }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
    }

    private func key(lucide icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(lucide: icon, size: 17).frame(minWidth: 44, minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    private func keyFace(_ title: String) -> some View {
        Text(verbatim: title).font(.system(.subheadline, design: .monospaced).weight(.medium))
            .lineLimit(1).fixedSize()
            .padding(.horizontal, 6)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
    }
}
