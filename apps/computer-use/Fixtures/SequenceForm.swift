import AppKit

/// A disposable app for manual tests. Nothing leaves the process. The alert must appear during
/// the AX write itself so the next step cannot race a timer that was supposed to open the sheet.
@MainActor
final class SampleField: NSTextField {
    var onWrite: (() -> Void)?

    override func setAccessibilityValue(_ accessibilityValue: Any?) {
        // Overriding this selector replaces AppKit's built-in AX write path.
        guard let value = accessibilityValue as? String else {
            return
        }
        stringValue = value
        onWrite?()
    }
}

@main
@MainActor
final class SequenceForm: NSObject, NSApplicationDelegate {
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 440, height: 282),
        styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false
    )
    private let interrupt = NSButton(checkboxWithTitle: "Show a dialog after Street", target: nil, action: nil)
    private let status = NSTextField(labelWithString: "")
    private let fields = ["City", "Street", "Number"].map { name in
        let field = SampleField(string: "")
        field.setAccessibilityIdentifier(name)
        field.setAccessibilityLabel(name)
        return field
    }
    private var writes = [0, 0, 0]

    static func main() {
        let app = NSApplication.shared
        let form = SequenceForm()
        app.setActivationPolicy(.regular)
        app.delegate = form
        withExtendedLifetime(form) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "Computer Use Sample"
        window.isReleasedWhenClosed = false
        let content = NSStackView()
        content.orientation = .vertical
        content.alignment = .leading
        content.spacing = 14
        content.translatesAutoresizingMaskIntoConstraints = false
        guard let view = window.contentView else {
            return
        }
        view.addSubview(content)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: view.topAnchor, constant: 24),
            content.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 24)
        ])
        for (index, field) in fields.enumerated() {
            let label = NSTextField(labelWithString: field.accessibilityIdentifier())
            label.widthAnchor.constraint(equalToConstant: 78).isActive = true
            field.widthAnchor.constraint(equalToConstant: 294).isActive = true
            field.onWrite = { [weak self] in self?.received(index) }
            content.addArrangedSubview(NSStackView(views: [label, field]))
        }
        content.addArrangedSubview(interrupt)
        content.addArrangedSubview(status)
        content.addArrangedSubview(NSButton(title: "Reset", target: self, action: #selector(reset)))
        reset()
        window.center()
        window.makeKeyAndOrderFront(nil)
    }

    private func received(_ index: Int) {
        writes[index] += 1
        updateStatus()
        if index == 1, interrupt.state == .on, window.attachedSheet == nil {
            let alert = NSAlert()
            alert.messageText = "Check the street before continuing"
            alert.informativeText = "The Number field should still be empty."
            alert.addButton(withTitle: "Close")
            alert.beginSheetModal(for: window)
        }
    }

    @objc private func reset() {
        for field in fields {
            field.stringValue = ""
        }
        writes = [0, 0, 0]
        updateStatus()
    }

    private func updateStatus() {
        status.stringValue = "AX writes per field    " + writes.map(String.init).joined(separator: "   /   ")
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}
