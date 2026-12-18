import AppKit
import ComputerUseCore
import GuardianUI
import SwiftUI

private struct SampleView: NSViewRepresentable {
    let field: SampleField
    func makeNSView(context: Context) -> NSTextField { field }
    func updateNSView(_ view: NSTextField, context: Context) {}
}

struct TrialWindow: View {
    @ObservedObject var controller: TrialController
    @State private var screen = NSScreen.main

    private var status: String {
        let language = controller.language
        if controller.mode == .authorization {
            switch controller.trial.verificationState {
            case .pending:
                return language.text("Waiting for macOS to verify your identity.", "Wacht op bevestiging door macOS.")
            case .verified:
                return language.text("Verified. Start the test within 10 seconds.", "Bevestigd. Start de proef binnen 10 seconden.")
            case .unavailable:
                return language.text("Could not load the authorization plug-in.", "Kan de autorisatieplug-in niet laden.")
            case .denied:
                return language.text("Verification canceled or denied.", "Bevestiging geannuleerd of geweigerd.")
            case .expired:
                return language.text("Time ran out. Verify again to start.", "De tijd is om. Bevestig opnieuw om te starten.")
            case .idle:
                if controller.trial.allowed && controller.trial.id == nil {
                    return language.text("Verify with macOS before starting.", "Bevestig eerst je identiteit via macOS.")
                }
            }
        }
        if controller.launchFailed {
            return language.text("Could not start Ruimte Guardian Helper. Keep both apps together.", "Kan Ruimte Guardian Helper niet starten. Houd beide apps in dezelfde map.")
        }
        if controller.requestingAccess {
            return language.text("Requesting access for Ruimte Guardian Helper…", "Toegang aanvragen voor Ruimte Guardian Helper…")
        }
        switch controller.trial.result {
        case .completed:
            return language.text("All three values verified.", "Alle drie de waarden zijn gecontroleerd.")
        case .expired:
            return language.text("Stopped after 15 seconds.", "Gestopt na 15 seconden.")
        case .interrupted:
            return language.text("Test stopped.", "Proef gestopt.")
        case .failed:
            if controller.needsAccessibility {
                return language.text("Enable Ruimte Guardian Helper in Accessibility. Then start a new test.", "Schakel Ruimte Guardian Helper in bij Toegankelijkheid. Start daarna een nieuwe proef.")
            }
            return language.text("Could not verify the test field.", "Kon het testveld niet controleren.")
        case nil:
            return controller.trial.id == nil ? language.text("Ruimte Guardian Helper needs Accessibility access.", "Ruimte Guardian Helper heeft toegang tot Toegankelijkheid nodig.") :
                language.text("Checking the test field…", "Testveld controleren…")
        }
    }

    private var explanation: String {
        let language = controller.language
        switch controller.mode {
        case .preview:
            return language.text("Your Mac stays unlocked. This preview runs for 15 seconds without Computer Use.",
                                 "Je Mac blijft ontgrendeld. Dit voorbeeld duurt 15 seconden en gebruikt geen Computer Use.")
        case .computerUse:
            return language.text("Your Mac stays unlocked. Computer Use changes only the test field and stops within 15 seconds.",
                                 "Je Mac blijft ontgrendeld. Computer Use wijzigt alleen het testveld en stopt binnen 15 seconden.")
        case .authorization:
            return language.text("Your Mac stays unlocked. The plug-in only approves a 15-second test in the sample field. It does not change how you sign in.",
                                 "Je Mac blijft ontgrendeld. De plug-in geeft alleen toestemming voor een proef van 15 seconden in het testveld. Je blijft op dezelfde manier inloggen.")
        }
    }

    var body: some View {
        let language = controller.language
        let running = controller.viewingDesign || controller.trial.id != nil || controller.verifying
        let fixed = running || controller.trial.verificationState == .verified
        VStack(spacing: 0) {
            let display = controller.presentationStatus
            GuardianScreen(screen: screen, dutch: display.dutch, step: display.step, elapsed: display.elapsed,
                           paused: display.paused, waiting: display.waiting, fullScreen: false,
                           takeOver: { controller.action(.takeOver) }, stop: { controller.action(.stop) },
                           togglePause: { controller.action(.togglePause) })
                .allowsHitTesting(running && !controller.verifying)
                .onReceive(NotificationCenter.default.publisher(for: NSWindow.didChangeScreenNotification)) { event in
                    if let window = event.object as? NSWindow, window == controller.field.window {
                        screen = window.screen
                    }
                }
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Picker("Mode", selection: $controller.mode) {
                        Text(language.text("Preview", "Voorbeeld")).tag(TrialController.Mode.preview)
                        Text("Computer Use").tag(TrialController.Mode.computerUse)
                        Text(language.text("Authorization plug-in", "Autorisatieplug-in")).tag(TrialController.Mode.authorization)
                    }.labelsHidden().pickerStyle(.segmented).fixedSize().disabled(fixed)
                        .onChange(of: controller.mode) { controller.optIn(false) }
                    Spacer()
                    if !controller.designOnly {
                        Text("\(controller.trial.count) / \(GuardianTrial.values.count)").monospacedDigit().fixedSize().foregroundStyle(.secondary)
                        SampleView(field: controller.field).frame(minWidth: 76, maxWidth: 100, minHeight: 24, maxHeight: 24)
                    }
                }
                if !controller.designOnly {
                    HStack {
                        Text(status).fixedSize(horizontal: false, vertical: true)
                        if !fixed {
                            Spacer()
                            Button(language.text("Request access…", "Vraag toegang…"), action: controller.requestAccessibility)
                        }
                    }
                }
                Divider()
                HStack {
                    Toggle(language.text("Allow this test once", "Sta deze proef één keer toe"),
                           isOn: Binding(get: { controller.trial.allowed }, set: controller.optIn))
                    Spacer()
                    Picker("Language", selection: $controller.language) {
                        Text("NL").tag(TrialLanguage.nl)
                        Text("EN").tag(TrialLanguage.en)
                    }.labelsHidden().pickerStyle(.segmented).frame(width: 100).disabled(fixed)
                }
                Text(explanation).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Toggle(language.text("Show on all displays", "Toon op alle beeldschermen"), isOn: $controller.allDisplays)
                        .disabled(fixed)
                    Spacer()
                    if running {
                        Button(language.text("Stop test", "Stop proef"), action: controller.stop)
                    } else {
                        Button(controller.needsVerification ? language.text("Verify…", "Bevestig…") : language.text("Start test", "Start proef"), action: controller.start)
                            .buttonStyle(.borderedProminent).disabled(!controller.trial.allowed)
                    }
                }
            }.padding(22).disabled(controller.requestingAccess)
        }
    }
}
