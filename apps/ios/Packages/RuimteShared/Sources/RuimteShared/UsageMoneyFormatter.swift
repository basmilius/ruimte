import Foundation
import RuimtePulsar

public struct UsageMoneyFormatter: Sendable {
    public let locale: Locale
    public let preferredCurrency: String
    public let currencyCode: String
    public let rateDate: String?
    private let factor: Double

    /// `currency` is the one a person picked, else the region's: euros in a euro region, dollars anywhere else.
    public init(locale: Locale, rate: UsageRate?, currency: String? = nil) {
        self.locale = locale
        preferredCurrency = currency ?? (locale.currency?.identifier == "EUR" ? "EUR" : "USD")
        // usage.summary prices are USD; an absent or invalid rate must never relabel those amounts as euros.
        if preferredCurrency == "EUR", let rate, rate.currency == "EUR", rate.rate.isFinite, rate.rate > 0 {
            currencyCode = "EUR"
            factor = rate.rate
            rateDate = rate.date
        } else {
            currencyCode = "USD"
            factor = 1
            rateDate = nil
        }
    }

    /// The rate the widget snapshot kept, which is stored as it came.
    public init(locale: Locale, storedRate: JSONValue?) {
        self.init(locale: locale, rate: try? storedRate?.decoded(as: UsageRate.self))
    }

    /// Why the amounts are in dollars although euros are preferred.
    public var explanation: String? {
        guard preferredCurrency == "EUR", currencyCode == "USD" else { return nil }
        return String(localized: "Showing US dollars until a euro exchange rate is available.", bundle: .module)
    }

    public func amount(usd: Double) -> Double { usd * factor }
    public func string(usd: Double) -> String { string(amount: amount(usd: usd)) }

    public func string(amount: Double) -> String {
        Format.money(
            amount, currency: currencyCode, maximumFractionDigits: amount != 0 && abs(amount) < 0.01 ? 4 : 2,
            in: FormatLocale(region: locale, language: locale))
    }
}
