import Foundation
import RuimtePulsar

/// One account's plan limits as the usage page draws them.
public struct UsageLimitSection: Sendable, Equatable, Identifiable {
    /// Why an account has no bars to show, said once instead of drawing empty ones.
    public enum Quiet: Sendable, Equatable {
        case signedOut
        /// Nothing read yet; `message` is what the machine said about the account, if anything.
        case notRead(message: String?)
    }

    public let id: String
    public let kind: String
    public let name: String
    public let color: String?
    /// The `usage.limits` entry; nil for an account the machine does not read, which is one that is not signed in.
    public let entry: UsageLimitsProvider?
    public let quiet: Quiet?

    /// Per CLI, in the order the machine lists them, one section per account it reads, then the accounts that are on
    /// but not read, which come from the account list since only it can say why they have no numbers. A CLI that is not
    /// installed has no section, as on the desktop.
    public static func sections(limits: UsageLimits?, accounts: ProviderAccountList?) -> [UsageLimitSection] {
        let entries = (limits?.providers ?? []).filter { $0.unavailable?.reason != .notInstalled }
        var kinds: [String] = []
        for entry in entries where !kinds.contains(entry.kind) {
            kinds.append(entry.kind)
        }
        return kinds.flatMap { kind in
            let provider = usageProviderName(kind)
            let known = accounts?.accounts(of: kind) ?? []
            let read = entries.filter { $0.kind == kind }
            let readIDs = read.map { $0.account?.id ?? kind }
            let unread = known.filter { $0.enabled && !readIDs.contains($0.id) }
            let shown = zip(readIDs, read).map { id, entry in
                let account = known.first { $0.id == id }
                return UsageLimitSection(
                    id: id, kind: kind,
                    name: account?.name(provider: provider) ?? entry.account?.label ?? provider,
                    color: account?.color ?? entry.account?.color, entry: entry,
                    quiet: quiet(entry: entry, account: account))
            }
            return shown
                + unread.map { account in
                    UsageLimitSection(
                        id: account.id, kind: kind, name: account.name(provider: provider), color: account.color,
                        entry: nil, quiet: quiet(entry: nil, account: account))
                }
        }
    }

    /// Row-update age in milliseconds, tolerating one minute of clock skew between machine and viewer.
    public static func age(_ entry: UsageLimitsProvider, now: Double) -> Double? {
        let checked = Double(entry.checkedAt)
        guard checked > 0, checked <= now + 60_000 else { return nil }
        return max(0, now - checked)
    }

    private static func quiet(entry: UsageLimitsProvider?, account: ProviderAccountEntry?) -> Quiet? {
        let signedOut = account?.state == "signed-out"
        guard let entry else { return signedOut ? .signedOut : .notRead(message: account?.message) }
        if !entry.windows.isEmpty { return nil }
        if signedOut { return .signedOut }
        if entry.checkedAt <= 0 && entry.unavailable == nil {
            return .notRead(message: nil)
        }
        return nil
    }
}
