import AppKit
import ComputerUseCore

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let home = Home.resolve(
        explicit: Home.argument(in: CommandLine.arguments),
        environment: ProcessInfo.processInfo.environment,
        development: Home.isDevelopment(bundleIdentifier: Bundle.main.bundleIdentifier),
        userHome: NSHomeDirectory()
    )
    private var agent: Agent?
    private var server: SocketServer?
    private var keyWatch: DispatchSourceFileSystemObject?
    private var ownerWatch: DispatchSourceProcess?

    // Launch Services owns the process. Bind the trial to the adjacent preview
    // and end it if either the one-run key disappears or the preview crashes.
    private func watchTrial(_ pid: pid_t) -> Bool {
        let preview = GuardianTrial.companion(of: Bundle.main.bundleURL, named: GuardianTrial.previewName)
        guard pid > 1, let owner = NSRunningApplication(processIdentifier: pid),
              owner.bundleURL?.resolvingSymlinksInPath().path == preview.resolvingSymlinksInPath().path else {
            return false
        }
        let descriptor = open(home.secretPath, O_EVTONLY | O_NOFOLLOW)
        guard descriptor >= 0 else { return false }
        let key = DispatchSource.makeFileSystemObjectSource(fileDescriptor: descriptor, eventMask: [.delete, .rename, .write], queue: .main)
        key.setCancelHandler { close(descriptor) }
        key.setEventHandler { NSApp.terminate(nil) }
        keyWatch = key
        key.resume()
        let process = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: .main)
        process.setEventHandler { NSApp.terminate(nil) }
        ownerWatch = process
        process.resume()
        return !owner.isTerminated && FileManager.default.fileExists(atPath: home.secretPath)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        var trialOwner: pid_t?
        if Bundle.main.bundleIdentifier == GuardianTrial.helperIdentifier {
            // Opening the trial helper directly must never start a full Computer Use server.
            guard let index = CommandLine.arguments.firstIndex(of: "--guardian-preview"),
                  Home.argument(in: CommandLine.arguments) != nil,
                  index + 1 < CommandLine.arguments.count,
                  let pid = pid_t(CommandLine.arguments[index + 1]), watchTrial(pid) else {
                NSApp.terminate(nil)
                return
            }
            trialOwner = pid
            if CommandLine.arguments.contains("--request-accessibility") {
                Permissions.requestTrialAccessibility()
                NSApp.terminate(nil)
                return
            }
        } else if CommandLine.arguments.contains("--guardian-preview") {
            NSApp.terminate(nil)
            return
        }
        let agent = Agent(home: home, trialOwner: trialOwner)
        let server = SocketServer(path: home.socketPath, trialOwner: trialOwner) { data in
            await agent.handle(data)
        }
        do {
            try server.start()
            agent.overlay.recoverIfNeeded()
        } catch {
            NSLog("Ruimte Computer Use: \(error)")
            NSApp.terminate(nil)
            return
        }
        self.agent = agent
        self.server = server
    }

    func applicationWillTerminate(_ notification: Notification) {
        agent?.prepareForTermination()
        keyWatch?.cancel()
        ownerWatch?.cancel()
        if server != nil {
            unlink(home.socketPath)
        }
    }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.setActivationPolicy(.accessory)
application.run()
