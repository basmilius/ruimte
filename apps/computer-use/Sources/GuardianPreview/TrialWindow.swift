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
        if controller.mode == .authorization || controller.mode == .macLock {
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
        if controller.mode == .macLock {
            if controller.needsAccessibility {
                return language.text("Allow Ruimte Guardian Helper in Accessibility.", "Geef Ruimte Guardian Helper toegang bij Toegankelijkheid.")
            }
            switch controller.lockCheck?.stage {
            case .preparing: return language.text("Checking the sample field…", "Testveld controleren…")
            case .waiting: return language.text("Press ⌃⌘Q now. Then unlock your Mac as usual.", "Druk nu op ⌃⌘Q. Ontgrendel daarna je Mac zoals je gewend bent.")
            case .locked: return language.text("Waiting for you to unlock your Mac.", "Wacht tot je je Mac ontgrendelt.")
            case .checking: return language.text("Checking the helper report…", "Controleren wat de helper heeft gemeld…")
            case .confirmed: return language.text("Both apps saw the lock and unlock. The sample field stayed empty.", "Beide apps zagen de vergrendeling en ontgrendeling. Het testveld bleef leeg.")
            case .expired: return language.text("No result within 60 seconds.", "Geen resultaat binnen 60 seconden.")
            case .interrupted: return language.text("Test interrupted. Start a new test.", "Proef onderbroken. Start een nieuwe proef.")
            case .inconclusive: return language.text("Could not confirm that access ended.", "Niet vastgesteld of de toegang is ingetrokken.")
            case nil: return language.text("Allow one test and verify with macOS.", "Sta één proef toe en bevestig via macOS.")
            }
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
        case .macLock:
            return language.text("You lock and unlock your Mac yourself within 60 seconds. The helper reads the sample field once before you lock. It never types or takes screenshots.",
                                 "Vergrendel en ontgrendel je Mac zelf binnen 60 seconden. De helper leest vooraf één keer het testveld. Hij typt niets en maakt geen schermafbeeldingen.")
        }
    }

    private var lockTitle: String {
        let language = controller.language
        switch controller.lockCheck?.stage {
        case .preparing: return language.text("Preparing the test", "Proef voorbereiden")
        case .waiting: return language.text("Lock your Mac", "Vergrendel je Mac")
        case .locked: return language.text("Waiting for unlock", "Wachten op ontgrendeling")
        case .checking: return language.text("Checking access", "Toegang controleren")
        case .confirmed: return language.text("Sample field access ended", "Toegang tot testveld ingetrokken")
        case .interrupted, .inconclusive, .expired: return language.text("No confirmation", "Geen bevestiging")
        case nil: return language.text("Test the macOS lock", "Test de macOS-vergrendeling")
        }
    }

    private var lockView: some View {
        VStack(spacing: 14) {
            Image(systemName: controller.lockCheck?.stage == .confirmed ? "checkmark.shield" : "lock.shield")
                .font(.system(size: 42, weight: .medium)).foregroundStyle(Color.accentColor)
            Text(lockTitle).font(.title.weight(.semibold))
            Text(status).foregroundStyle(.secondary).multilineTextAlignment(.center)
                .frame(maxWidth: 420).accessibilityAddTraits(.updatesFrequently)
            HStack {
                Text(controller.language.text("Sample field", "Testveld")).foregroundStyle(.secondary)
                SampleView(field: controller.field).frame(width: 100, height: 24)
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.background.secondary)
    }

    var body: some View {
        let language = controller.language
        let running = controller.viewingDesign || controller.trial.id != nil || controller.verifying || controller.checkingLock
        let fixed = running || controller.trial.verificationState == .verified
        VStack(spacing: 0) {
            if controller.mode == .macLock {
                lockView
            } else {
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
            }
            VStack(alignment: .leading, spacing: 16) {
                Picker("Mode", selection: $controller.mode) {
                    Text(language.text("Preview", "Voorbeeld")).tag(TrialController.Mode.preview)
                    Text("Computer Use").tag(TrialController.Mode.computerUse)
                    Text(language.text("Authorization plug-in", "Autorisatieplug-in")).tag(TrialController.Mode.authorization)
                    Text(language.text("Mac lock", "Vergrendeling")).tag(TrialController.Mode.macLock)
                }.labelsHidden().pickerStyle(.segmented).disabled(fixed)
                    .onChange(of: controller.mode) { controller.changeMode() }
                if !controller.designOnly && controller.mode != .macLock {
                    HStack {
                        Text(status).fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Text("\(controller.trial.count) / \(GuardianTrial.values.count)").monospacedDigit().fixedSize().foregroundStyle(.secondary)
                        SampleView(field: controller.field).frame(width: 88, height: 24)
                    }
                }
                Divider()
                HStack {
                    Toggle(language.text("Allow this test once", "Sta deze proef één keer toe"),
                           isOn: Binding(get: { controller.trial.allowed || controller.checkingLock }, set: controller.optIn))
                    Spacer()
                    Picker("Language", selection: $controller.language) {
                        Text("NL").tag(TrialLanguage.nl)
                        Text("EN").tag(TrialLanguage.en)
                    }.labelsHidden().pickerStyle(.segmented).frame(width: 100).disabled(fixed)
                }
                Text(explanation).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                    if controller.mode != .macLock {
                        Toggle(language.text("Show on all displays", "Toon op alle beeldschermen"), isOn: $controller.allDisplays)
                            .disabled(fixed)
                    }
                    Spacer()
                    if !controller.designOnly && !fixed {
                        Button(language.text("Request access…", "Vraag toegang…"), action: controller.requestAccessibility)
                    }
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
