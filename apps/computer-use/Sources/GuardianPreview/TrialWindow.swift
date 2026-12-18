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

    var body: some View {
        let language = controller.language
        let running = controller.viewingDesign || controller.trial.id != nil
        VStack(spacing: 0) {
            let display = controller.presentationStatus
            GuardianScreen(screen: screen, dutch: display.dutch, step: display.step, elapsed: display.elapsed,
                           paused: display.paused, waiting: display.waiting, fullScreen: false,
                           takeOver: { controller.action(.takeOver) }, stop: { controller.action(.stop) },
                           togglePause: { controller.action(.togglePause) })
                .allowsHitTesting(running)
                .onReceive(NotificationCenter.default.publisher(for: NSWindow.didChangeScreenNotification)) { event in
                    if let window = event.object as? NSWindow, window == controller.field.window {
                        screen = window.screen
                    }
                }
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Picker("Mode", selection: $controller.designOnly) {
                        Text(language.text("Preview", "Voorbeeld")).tag(true)
                        Text("Computer Use").tag(false)
                    }.labelsHidden().pickerStyle(.segmented).fixedSize().disabled(running)
                        .onChange(of: controller.designOnly) { controller.optIn(false) }
                    Spacer()
                    if !controller.designOnly {
                        Text("\(controller.trial.count) / \(GuardianTrial.values.count)").monospacedDigit().foregroundStyle(.secondary)
                        SampleView(field: controller.field).frame(width: 100, height: 24)
                    }
                }
                if !controller.designOnly {
                    HStack {
                        Text(status).fixedSize(horizontal: false, vertical: true)
                        if !running {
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
                    }.labelsHidden().pickerStyle(.segmented).frame(width: 100).disabled(running)
                }
                Text(controller.designOnly ? language.text("Your Mac stays unlocked. This preview runs for 15 seconds without Computer Use.",
                                   "Je Mac blijft ontgrendeld. Dit voorbeeld duurt 15 seconden en gebruikt geen Computer Use.") :
                     language.text("Your Mac stays unlocked. Computer Use changes only the test field and stops within 15 seconds.",
                                   "Je Mac blijft ontgrendeld. Computer Use wijzigt alleen het testveld en stopt binnen 15 seconden."))
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                HStack {
                    Toggle(language.text("Show on all displays", "Toon op alle beeldschermen"), isOn: $controller.allDisplays)
                        .disabled(running)
                    Spacer()
                    if running {
                        Button(language.text("Stop test", "Stop proef"), action: controller.stop)
                    } else {
                        Button(language.text("Start test", "Start proef"), action: controller.start)
                            .buttonStyle(.borderedProminent).disabled(!controller.trial.allowed)
                    }
                }
            }.padding(22).disabled(controller.requestingAccess)
        }
    }
}
