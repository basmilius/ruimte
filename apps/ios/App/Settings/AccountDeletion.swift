import Observation
import RuimtePulsar
import SwiftUI

/// Deleting the Ruimte account, which App Store review asks an app that makes accounts to offer. The account is read
/// fresh from the address book, so the name to type and whether Apple has to revoke Sign in with Apple are what the
/// address book will check. Nothing is deleted until the typed name matches; with an Apple identity, a fresh Apple
/// authorization comes right before the request, since its code lives five minutes.
@MainActor @Observable final class AccountDeletionModel {
    typealias AccessToken = @MainActor () async throws -> String?
    typealias AppleCode = @MainActor () async throws -> String
    typealias SignOut = @MainActor () async -> Void

    private(set) var account: Account
    /// Whether an Apple identity is on the account, which makes the address book revoke it before it deletes.
    private(set) var usesApple: Bool
    var typed = ""
    private(set) var problem: String?
    private(set) var busy = false
    private(set) var deleted = false
    @ObservationIgnored private let api: any AccountAPI
    @ObservationIgnored private let accessToken: AccessToken
    @ObservationIgnored private let appleCode: AppleCode
    @ObservationIgnored private let signOut: SignOut

    init(
        account: Account, api: any AccountAPI, accessToken: @escaping AccessToken, appleCode: @escaping AppleCode,
        signOut: @escaping SignOut
    ) {
        self.account = account
        usesApple = account.provider == .apple
        self.api = api
        self.accessToken = accessToken
        self.appleCode = appleCode
        self.signOut = signOut
    }

    var confirmationName: String { AccountDeletionConfirmation.name(for: account) }
    var asksForWord: Bool { AccountDeletionConfirmation.asksForWord(account) }
    var confirmed: Bool { AccountDeletionConfirmation.confirms(account, typed: typed) }

    /// The account as the address book holds it now. Unreachable, the one this phone signed in with stands in.
    func load() async {
        guard let token = try? await accessToken(), let result = try? await api.account(accessToken: token) else {
            return
        }
        account = result.account
        usesApple = result.identities.contains { $0.provider == .apple }
    }

    func delete() async {
        guard confirmed, !busy, !deleted else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            guard let token = try await accessToken() else {
                problem = String(localized: "Sign in again to delete your account.")
                return
            }
            var code: String?
            if usesApple {
                do {
                    code = try await appleCode()
                } catch LoginError.cancelled {
                    return
                }
            }
            try await api.deleteAccount(
                accessToken: token, payload: AccountDeletePayload(confirmation: typed, appleAuthorizationCode: code))
            deleted = true
            await signOut()
        } catch let error as AddressBookRequestError {
            problem = Self.explain(error, name: confirmationName)
        } catch is CancellationError {
            return
        } catch {
            problem = error.localizedDescription
        }
    }

    static func explain(_ error: AddressBookRequestError, name: String) -> String {
        switch error.code {
        case "confirmation-mismatch":
            String(localized: "That is not the name of this account. Type \(name) to delete it.")
        case "apple-revocation-failed":
            String(
                localized: "Apple did not end Sign in with Apple for Ruimte, so your account is still here. Try again.")
        case "unauthorized": String(localized: "Sign in again to delete your account.")
        case "rate-limited": String(localized: "Too many tries. Wait a minute, then try again.")
        default: error.message
        }
    }
}

struct DeleteAccountPage: View {
    @State private var model: AccountDeletionModel
    @FocusState private var focused: Bool

    init(model: AccountDeletionModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        PageList {
            PageGap()
            whatGoes
            if model.usesApple {
                PageNote(
                    text: String(
                        localized:
                            "Apple asks you to confirm once more, so Ruimte can end Sign in with Apple for this account."
                    ))
            }
            PageGroup(
                model.asksForWord
                    ? String(localized: "This account has no name. Type \(model.confirmationName) to confirm")
                    : String(localized: "Type \(model.confirmationName) to confirm")
            ) {
                TextField(model.confirmationName, text: $model.typed)
                    .font(.callout)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit { Task { await model.delete() } }
                    .disabled(model.busy)
                    .accessibilityIdentifier("settings.deleteAccount.name")
                    .pageField()
                if let problem = model.problem { PageNote(text: problem, color: MobileStyle.statusError) }
            }
            PageGap(height: MobileSpacing.medium)
            Button {
                focused = false
                Task { await model.delete() }
            } label: {
                PageRow(
                    title: model.busy ? String(localized: "Deleting") : String(localized: "Delete account"),
                    destructive: true
                ) {
                    PageGlyph(icon: "trash", color: MobileStyle.statusError)
                } trailing: {
                    if model.busy { ProgressView() }
                }
                .opacity(!model.confirmed || model.busy ? 0.45 : 1)
            }
            .buttonStyle(.plain)
            .disabled(!model.confirmed || model.busy)
            .accessibilityIdentifier("settings.deleteAccount.confirm")
            .pageListLoose()
        }
        .navigationTitle("Delete account")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.busy)
        .interactiveDismissDisabled(model.busy)
        .task { await model.load() }
    }

    private var whatGoes: some View {
        VStack(alignment: .leading, spacing: MobileSpacing.small) {
            Text("This cannot be undone. Deleting your Ruimte account removes:")
            ForEach(Self.removed, id: \.self) { entry in
                HStack(alignment: .firstTextBaseline, spacing: MobileSpacing.small) {
                    Text(verbatim: "•").accessibilityHidden(true)
                    Text(verbatim: entry)
                }
            }
        }
        .font(.callout)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, PageMetrics.margin)
        .pageListLoose()
    }

    private static let removed = [
        String(localized: "The account and the ways to sign in to it."),
        String(localized: "Every sign-in to it, on every device."),
        String(localized: "Notifications to your phones and tablets."),
        String(
            localized:
                "The machines on your account. To move one to another account, remove it on that machine first."
        ),
    ]
}
