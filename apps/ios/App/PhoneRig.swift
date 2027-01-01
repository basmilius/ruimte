#if DEBUG && targetEnvironment(simulator)
    import Foundation
    import RuimtePulsar

    /// The address book `bun run dev:phone` runs beside the simulator, which the app signs in to without asking.
    enum PhoneRig {
        /// The preference the rig writes. Not a launch variable, since a tapped notification starts the app without one.
        static var addressBook: URL? {
            UserDefaults.standard.string(forKey: "ruimte.debug.addressBook").flatMap(URL.init(string:))
        }

        /// The rig answers the start of a sign-in with the redirect a browser would bring back, so none has to open.
        static func signIn(client: AddressBookClient, vault: SessionVault, label: String) async throws {
            let login = try PKCELogin()
            let start = try login.startURL(baseURL: client.baseURL, provider: .github)
            let (_, response) = try await URLSession.shared.data(from: start, delegate: KeepRedirect())
            guard let location = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Location"),
                let callback = URL(string: location)
            else { throw LoginError.unavailable }
            _ = try await vault.exchange(login.loginCode(callback: callback, label: label))
        }
    }

    private final class KeepRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest
        ) async -> URLRequest? { nil }
    }
#endif
