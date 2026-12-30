import RuimtePulsar
import SwiftUI
import UIKit

/// The account behind the top of Settings: who is signed in and how, the machines this phone reaches, signing out and
/// deleting the account.
struct AccountSettingsPage: View {
    let runtime: AppRuntime
    /// Closes the Settings sheet once the account is gone; nil where Settings is not a sheet.
    let closeSettings: (() -> Void)?
    @State private var confirmSignOut = false
    @State private var deleting = false

    static func providerName(_ provider: ProviderId) -> String {
        switch provider {
        case .github: "GitHub"
        case .apple: "Apple"
        }
    }

    var body: some View {
        PageList {
            VStack(spacing: 4) {
                AccountPicture(account: runtime.account, size: 72)
                Text(AccountAvatar.title(of: runtime.account))
                    .font(.title3.weight(.bold)).padding(.top, 6)
                if let account = runtime.account {
                    Text("Signed in with \(Self.providerName(account.provider))")
                        .font(.subheadline).foregroundStyle(MobileStyle.muted)
                } else {
                    Text("Sign in to reach your machines.")
                        .font(.subheadline).foregroundStyle(MobileStyle.muted).multilineTextAlignment(.center)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, MobileSpacing.small)
            .padding(.bottom, MobileSpacing.medium)
            .accessibilityElement(children: .combine)
            .pageListLoose()
            if runtime.account == nil { signIn }
            PageGroup(String(localized: "Machines")) {
                ForEach(runtime.machines, id: \.id) { machine in
                    let online = runtime.session(for: machine).connected
                    PageRow(title: machine.name, muted: !online) {
                        PageGlyph(
                            icon: machine.icon?.value ?? "server", color: online ? MobileStyle.muted : MobileStyle.faint
                        )
                    } trailing: {
                        if online {
                            HStack(spacing: 6) {
                                Circle().fill(MobileStyle.positive).frame(width: 6, height: 6)
                                Text("Online")
                            }
                        } else {
                            Text("Offline")
                        }
                    }
                }
                if runtime.machines.isEmpty {
                    PageNote(text: String(localized: "No machines yet."))
                }
            }
            if let problem = runtime.problem { PageNote(text: problem, color: MobileStyle.statusError) }
            if runtime.account != nil {
                PageGap(height: 18)
                PageGroup {
                    Button {
                        confirmSignOut = true
                    } label: {
                        PageRow(title: String(localized: "Sign out")) { PageGlyph(icon: "log-out") }
                    }
                    .buttonStyle(.plain)
                    .disabled(runtime.signingOut)
                    .accessibilityIdentifier("settings.signOut")
                    Button {
                        deleting = true
                    } label: {
                        PageRow(title: String(localized: "Delete account…"), destructive: true) {
                            PageGlyph(icon: "trash", color: MobileStyle.statusError)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("settings.deleteAccount")
                }
            }
        }
        .refreshable { await runtime.refreshMachines() }
        .navigationDestination(isPresented: $deleting) {
            if let account = runtime.account { DeleteAccountPage(model: deletion(account)) }
        }
        .navigationTitle("Account")
        .navigationBarTitleDisplayMode(.inline)
        .alert("Sign out on this device?", isPresented: $confirmSignOut) {
            Button("Sign out", role: .destructive) {
                Task {
                    await runtime.signOut()
                    closeSettings?()
                }
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder private var signIn: some View {
        if runtime.loading {
            MobileLoadingRow(String(localized: "Loading sign-in options"))
                .padding(.horizontal, PageMetrics.margin).pageListLoose()
        } else {
            PageGroup {
                ForEach(runtime.providers, id: \.rawValue) { provider in
                    action(
                        provider == .github
                            ? String(localized: "Continue with GitHub") : String(localized: "Continue with Apple")
                    ) {
                        guard let window = Self.keyWindow else { return }
                        Task { await runtime.signIn(provider, window: window) }
                    }
                    .disabled(runtime.signingIn || runtime.signingOut)
                }
                if runtime.providers.isEmpty {
                    PageNote(text: String(localized: "No sign-in options are available."))
                    action(String(localized: "Retry")) { Task { await runtime.retryProviders() } }
                }
                if runtime.signingIn {
                    action(String(localized: "Cancel sign-in")) { runtime.cancelSignIn() }
                }
            }
        }
    }

    private func action(_ title: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            PageRow(title: title) { EmptyView() }
        }
        .buttonStyle(.plain)
    }

    /// The window in front, which Sign in with Apple presents its sheet over.
    private static var keyWindow: UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
            .first(where: \.isKeyWindow)
    }

    private func deletion(_ account: Account) -> AccountDeletionModel {
        AccountDeletionModel(
            account: account, api: runtime.client,
            accessToken: { [runtime] in try await runtime.vault?.accessToken() },
            appleCode: {
                guard let window = Self.keyWindow else { throw LoginError.cancelled }
                return try await NativeAppleAuthentication(anchor: window).authorizationCode()
            },
            signOut: { [runtime, closeSettings] in
                await runtime.signOut(accountDeleted: true)
                closeSettings?()
            })
    }
}
