import RuimtePulsar
import XCTest

@testable import Ruimte

final class NotificationPreferencesTests: XCTestCase {
    func testTheKindsAPhoneChoosesFromAreTheKindsThePushSchemaNames() {
        XCTAssertEqual(PushNotifyKind.allCases.map(\.rawValue), WireVocabulary.pushNotifyKinds)
    }

    func testWithoutChoicesAMachineHearsOfWhatNeedsYouAndNoProject() {
        let preferences = NotificationPreferences()
        XCTAssertEqual(
            preferences.subscription(machineID: "studio"),
            ["notify": .array([.string("needs-you")]), "projects": .array([])])
    }

    @MainActor func testTheSubscriptionFollowsEveryNodeWithoutListingAny() {
        var preferences = NotificationPreferences()
        preferences.set(.off, machineID: "studio", projectID: "recipes")
        let payload = NotificationCoordinator.subscription(
            handle: "handle", publicKey: "key", approvals: true, activities: false, widgets: true,
            preferences: preferences, machineID: "studio")
        XCTAssertEqual(
            payload,
            .object([
                "handle": .string("handle"), "publicKey": .string("key"), "follow": .array([]),
                "followAll": .bool(true), "approvals": .bool(true), "readSync": .bool(true), "widgets": .bool(true),
                "activities": .bool(false), "activityScope": .string("machine"),
                "notify": .array([.string("needs-you")]),
                "projects": .array([.object(["projectId": .string("recipes"), "notify": .array([])])]),
            ]))
    }

    func testAllIsNoEntryNeedsYouOnlyIsOneKindAndOffIsEmpty() {
        var preferences = NotificationPreferences(notify: [.process, .needsYou, .turn])
        preferences.set(.needsYou, machineID: "studio", projectID: "recipes")
        preferences.set(.off, machineID: "studio", projectID: "portfolio")
        preferences.set(.all, machineID: "studio", projectID: "site")
        preferences.set(.off, machineID: "laptop", projectID: "elsewhere")
        XCTAssertEqual(
            preferences.subscription(machineID: "studio"),
            [
                "notify": .array([.string("needs-you"), .string("turn"), .string("process")]),
                "projects": .array([
                    .object(["projectId": .string("portfolio"), "notify": .array([])]),
                    .object(["projectId": .string("recipes"), "notify": .array([.string("needs-you")])]),
                ]),
            ])
        XCTAssertEqual(preferences.choice(machineID: "studio", projectID: "site"), .all)
        XCTAssertEqual(preferences.choice(machineID: "laptop", projectID: "elsewhere"), .off)
    }

    func testChoosingAllAgainDropsTheEntry() {
        var preferences = NotificationPreferences()
        preferences.set(.off, machineID: "studio", projectID: "recipes")
        preferences.set(.all, machineID: "studio", projectID: "recipes")
        XCTAssertEqual(preferences.projects, [:])
    }

    func testAMachinesEntriesReadAsTheThreeChoices() {
        XCTAssertEqual(ProjectNotifyChoice(kinds: []), .off)
        XCTAssertEqual(ProjectNotifyChoice(kinds: ["needs-you"]), .needsYou)
        XCTAssertEqual(ProjectNotifyChoice(kinds: ["needs-you", "turn"]), .all)
        XCTAssertEqual(ProjectNotifyChoice(kinds: ["a-kind-from-later"]), .all)
    }

    func testAdoptingTakesTheMachinesProjectsAndOnlyWhenAskedItsKinds() {
        var preferences = NotificationPreferences()
        let result = JSONValue.object([
            "subscribed": .bool(true), "approvals": .bool(true), "notify": .array([.string("turn")]),
            "projects": .array([
                .object(["projectId": .string("recipes"), "notify": .array([])]),
                .object(["projectId": .string("site"), "notify": .array([.string("needs-you"), .string("turn")])]),
            ]),
        ])
        preferences.adopt(result, machineID: "studio", kinds: false)
        XCTAssertEqual(preferences.notify, [.needsYou])
        XCTAssertEqual(preferences.projects, ["studio": ["recipes": .off]])
        preferences.adopt(result, machineID: "studio", kinds: true)
        XCTAssertEqual(preferences.notify, [.turn])
    }

    func testAMachineWithoutASubscriptionChangesNothing() {
        var preferences = NotificationPreferences()
        preferences.set(.off, machineID: "studio", projectID: "recipes")
        preferences.adopt(
            .object([
                "subscribed": .bool(false), "approvals": .bool(false), "notify": .array([]), "projects": .array([]),
            ]),
            machineID: "studio", kinds: true)
        XCTAssertEqual(preferences.projects, ["studio": ["recipes": .off]])
        XCTAssertEqual(preferences.notify, [.needsYou])
    }

    func testQuietHoursRideOnTheSubscriptionOnlyWhileTheyAreOn() {
        var preferences = NotificationPreferences()
        preferences.quiet.days = [1, 2, 3, 4, 5]
        XCTAssertNil(preferences.subscription(machineID: "studio", timeZone: "Europe/Amsterdam")["quietHours"])
        preferences.quiet.on = true
        XCTAssertEqual(
            preferences.subscription(machineID: "studio", timeZone: "Europe/Amsterdam")["quietHours"],
            .object([
                "days": .array([1, 2, 3, 4, 5].map { .number($0) }), "start": .string("22:00"), "end": .string("07:00"),
                "timeZone": .string("Europe/Amsterdam"),
            ]))
        preferences.quiet.on = false
        XCTAssertNil(preferences.subscription(machineID: "studio")["quietHours"])
        XCTAssertEqual(preferences.quiet.days, [1, 2, 3, 4, 5])
    }

    func testQuietHoursWriteTheirTimesAsAClock() {
        var preferences = NotificationPreferences()
        preferences.quiet = QuietHours(on: true, days: [6, 7], start: 0, end: 6 * 60 + 5)
        let hours = preferences.subscription(machineID: "studio", timeZone: "UTC")["quietHours"]
        XCTAssertEqual(hours?["start"], .string("00:00"))
        XCTAssertEqual(hours?["end"], .string("06:05"))
        XCTAssertEqual(hours?["days"], .array([.number(6), .number(7)]))
    }

    func testAMachinesQuietHoursAreOnlyAdoptedWithItsKinds() {
        let result = JSONValue.object([
            "subscribed": .bool(true), "approvals": .bool(true), "notify": .array([.string("needs-you")]),
            "projects": .array([]),
            "quietHours": .object([
                "days": .array([.number(1), .number(7)]), "start": .string("23:15"), "end": .string("06:45"),
                "timeZone": .string("Europe/Amsterdam"),
            ]),
        ])
        var preferences = NotificationPreferences()
        preferences.adopt(result, machineID: "studio", kinds: false)
        XCTAssertNil(preferences.quietHours)
        preferences.adopt(result, machineID: "studio", kinds: true)
        XCTAssertEqual(
            preferences.quietHours, QuietHours(on: true, days: [1, 7], start: 23 * 60 + 15, end: 6 * 60 + 45))
    }

    func testHoursThatAreNoHoursAreNotAdopted() {
        XCTAssertNil(QuietHours(wire: nil))
        XCTAssertNil(
            QuietHours(wire: .object(["days": .array([]), "start": .string("22:00"), "end": .string("07:00")])))
        XCTAssertNil(
            QuietHours(
                wire: .object(["days": .array([.number(1)]), "start": .string("25:00"), "end": .string("07:00")])))
        XCTAssertNil(
            QuietHours(
                wire: .object(["days": .array([.number(9)]), "start": .string("22:00"), "end": .string("07:00")])))
    }

    func testPreferencesStoredBeforeQuietHoursStillLoad() throws {
        let old = #"{"notify":["turn"],"projects":{}}"#
        let preferences = try JSONDecoder().decode(NotificationPreferences.self, from: Data(old.utf8))
        XCTAssertEqual(preferences.notify, [.turn])
        XCTAssertNil(preferences.quietHours)
        XCTAssertFalse(preferences.quiet.on)
    }

    func testQuietHoursSurviveARestart() {
        let name = "NotificationPreferencesTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        var preferences = NotificationPreferences()
        preferences.quiet = QuietHours(on: true, days: [2, 4], start: 21 * 60, end: 5 * 60)
        preferences.save(defaults)
        XCTAssertEqual(NotificationPreferences.load(defaults)?.quietHours, preferences.quietHours)
    }

    func testPreferencesSurviveARestart() {
        let name = "NotificationPreferencesTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        XCTAssertNil(NotificationPreferences.load(defaults))
        var preferences = NotificationPreferences(notify: [.turn])
        preferences.set(.needsYou, machineID: "studio", projectID: "recipes")
        preferences.save(defaults)
        XCTAssertEqual(NotificationPreferences.load(defaults), preferences)
    }

    func testADeletedSoundPackIsNoLongerTheChoiceOfThisPhoneOrAProject() {
        let packs = NotificationSounds.customPacks
        let chosen = NotificationSounds.pack
        let deleted = NotificationSounds.CustomPack(id: "custom-\(UUID().uuidString)", name: "Mine")
        let kept = NotificationSounds.CustomPack(id: "custom-\(UUID().uuidString)", name: "Other")
        let machine = UUID().uuidString
        defer {
            NotificationSounds.customPacks = packs
            NotificationSounds.pack = chosen
            NotificationSounds.setPack(nil, machineID: machine, projectID: "other")
        }
        NotificationSounds.customPacks = [deleted, kept]
        NotificationSounds.pack = deleted.id
        NotificationSounds.setPack(deleted.id, machineID: machine, projectID: "app")
        NotificationSounds.setPack(kept.id, machineID: machine, projectID: "other")

        NotificationSounds.delete(deleted)

        XCTAssertEqual(NotificationSounds.customPacks, [kept])
        XCTAssertEqual(NotificationSounds.pack, NotificationSounds.defaultPack)
        XCTAssertNil(NotificationSounds.pack(machineID: machine, projectID: "app"))
        XCTAssertEqual(NotificationSounds.pack(machineID: machine, projectID: "other"), kept.id)
    }
}

private actor FakeAccountAPI: AccountAPI {
    var result: AccountResult?
    var refusal: AddressBookRequestError?
    private(set) var deletions: [AccountDeletePayload] = []

    init(result: AccountResult? = nil) {
        self.result = result
    }

    func refuse(_ code: String?) {
        refusal = code.map { AddressBookRequestError(code: $0, status: 400, message: "Refused") }
    }

    func account(accessToken: String) async throws -> AccountResult {
        guard let result else { throw AddressBookRequestError(code: "network", status: 0, message: "Offline") }
        return result
    }

    func deleteAccount(accessToken: String, payload: AccountDeletePayload) async throws {
        deletions.append(payload)
        if let refusal { throw refusal }
    }
}

@MainActor final class AccountDeletionTests: XCTestCase {
    private let github = Account(id: "a", provider: .github, login: "someone", displayName: .value("Bas Milius"))
    private var signedOut = 0
    private var appleCodes = 0

    private func model(_ api: FakeAccountAPI, account: Account? = nil, appleCancelled: Bool = false)
        -> AccountDeletionModel
    {
        AccountDeletionModel(
            account: account ?? github, api: api, accessToken: { "token" },
            appleCode: {
                self.appleCodes += 1
                if appleCancelled { throw LoginError.cancelled }
                return "apple-code"
            },
            signOut: { self.signedOut += 1 })
    }

    func testNothingIsSentUntilTheNameIsTyped() async {
        let api = FakeAccountAPI()
        let deletion = model(api)
        deletion.typed = "Bas"
        XCTAssertFalse(deletion.confirmed)
        await deletion.delete()
        let sent = await api.deletions
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(signedOut, 0)
    }

    func testATypedNameDeletesAndSignsOut() async {
        let api = FakeAccountAPI()
        let deletion = model(api)
        deletion.typed = " bas milius"
        await deletion.delete()
        let sent = await api.deletions
        XCTAssertEqual(sent, [AccountDeletePayload(confirmation: " bas milius")])
        XCTAssertTrue(deletion.deleted)
        XCTAssertEqual(signedOut, 1)
        XCTAssertEqual(appleCodes, 0)
    }

    func testAnAppleIdentityOnTheAccountSendsAFreshCode() async {
        let api = FakeAccountAPI(
            result: AccountResult(
                account: github,
                identities: [
                    Identity(provider: .github, login: "someone", createdAt: 1),
                    Identity(provider: .apple, login: nil, createdAt: 2),
                ]))
        let deletion = model(api)
        await deletion.load()
        XCTAssertTrue(deletion.usesApple)
        deletion.typed = "Bas Milius"
        await deletion.delete()
        let sent = await api.deletions
        XCTAssertEqual(sent, [AccountDeletePayload(confirmation: "Bas Milius", appleAuthorizationCode: "apple-code")])
        XCTAssertEqual(appleCodes, 1)
    }

    func testANamelessAppleAccountAsksForTheWordAndStopsWhenAppleIsCancelled() async {
        let api = FakeAccountAPI()
        let deletion = model(api, account: Account(id: "a", provider: .apple, login: nil), appleCancelled: true)
        XCTAssertTrue(deletion.asksForWord)
        XCTAssertEqual(deletion.confirmationName, "DELETE")
        deletion.typed = "delete"
        await deletion.delete()
        let sent = await api.deletions
        XCTAssertTrue(sent.isEmpty)
        XCTAssertNil(deletion.problem)
        XCTAssertEqual(signedOut, 0)
    }

    func testARefusalSaysWhyAndKeepsTheAccount() async {
        let api = FakeAccountAPI()
        await api.refuse("apple-revocation-failed")
        let deletion = model(api, account: Account(id: "a", provider: .apple, login: nil))
        deletion.typed = "DELETE"
        await deletion.delete()
        XCTAssertEqual(
            deletion.problem,
            "Apple did not end Sign in with Apple for Ruimte, so your account is still here. Try again.")
        XCTAssertFalse(deletion.deleted)
        XCTAssertEqual(signedOut, 0)

        await api.refuse("confirmation-mismatch")
        await deletion.delete()
        XCTAssertEqual(deletion.problem, "That is not the name of this account. Type DELETE to delete it.")

        await api.refuse(nil)
        await deletion.delete()
        XCTAssertNil(deletion.problem)
        XCTAssertEqual(signedOut, 1)
        XCTAssertEqual(appleCodes, 3)
    }

    func testTheAddressBookUnreachableKeepsTheAccountThisPhoneKnows() async {
        let deletion = model(FakeAccountAPI())
        await deletion.load()
        XCTAssertEqual(deletion.confirmationName, "Bas Milius")
        XCTAssertFalse(deletion.usesApple)
    }
}

@MainActor final class MachineAgentsTests: XCTestCase {
    func testASwitchKeepsANameNobodyChoseUnchosen() {
        let endpoint = EndpointWire.decoded(
            EndpointWire.info(["label": .string("studio.local"), "nameSource": .string("default"), "icon": .null]))
        XCTAssertEqual(
            MachineAgentsModel.identityPayload(endpoint: endpoint, setting: .resumeAtReset, value: true),
            .object(["name": .null, "icon": .null, "resumeAtReset": .bool(true)]))
        let named = EndpointWire.decoded(
            EndpointWire.info([
                "label": .string("Studio"), "nameSource": .string("chosen"),
                "icon": .object(["kind": .string("lucide"), "value": .string("monitor")]),
            ]))
        XCTAssertEqual(
            MachineAgentsModel.identityPayload(endpoint: named, setting: .agentsDeleteAnyView, value: false),
            .object([
                "name": .string("Studio"), "icon": .object(["kind": .string("lucide"), "value": .string("monitor")]),
                "agentsDeleteAnyView": .bool(false),
            ]))
    }

    func testInstalledAgentsCarryTheirAccountsInOneLine() {
        let providers = [
            ProviderWire.provider(
                "claude", name: "Claude Code", version: "2.0.14",
                models: [ProviderWire.model("opus"), ProviderWire.model("old", legacy: true)], defaultModel: "opus"),
            ProviderWire.provider("grok", name: "Grok", installed: false),
        ].map(\.providerInfo)
        let accounts = JSONValue.object([
            "accounts": .object([
                "claude": .object(["kind": .string("claude")]),
                "work": .object(["kind": .string("claude"), "label": .string("Work")]),
            ]),
            "statuses": .array([
                AccountsWire.status("claude", email: "bas@example.com", plan: "Max"),
                AccountsWire.status("work", state: "signed-out"),
            ]),
        ])
        let agents = MachineAgentsModel.agents(providers: providers, accounts: accounts.accountsSnapshot)
        XCTAssertEqual(agents.map(\.kind), ["claude"])
        XCTAssertEqual(agents[0].models.map(\.slug), ["opus"])
        XCTAssertEqual(agents[0].accounts.map(\.detail), ["Max · bas@example.com", "Not signed in"])
        XCTAssertEqual(agents[0].accounts.map(\.name), ["Claude Code", "Work"])
        XCTAssertEqual(agents[0].accounts[1].state, "signed-out")
    }

    func testAPlanReadsAsItsProviderWritesIt() {
        XCTAssertEqual(["max", "prolite", "Team"].map { PlanName.of($0) }, ["Max", "Pro Lite", "Team"])
        XCTAssertNil(PlanName.of(nil))
        XCTAssertNil(PlanName.of(""))
    }

    @MainActor func testNewChatsListsEveryAgentOnceWithTheModelsOfAllMachines() {
        let older = [ProviderWire.provider("claude", models: [ProviderWire.model("opus")], defaultModel: "opus")]
        let newer = [
            ProviderWire.provider("claude", models: [ProviderWire.model("opus"), ProviderWire.model("fable")]),
            ProviderWire.provider("codex", models: [ProviderWire.model("astra")]),
            ProviderWire.provider("grok", models: []),
        ]
        let agents = NewChatsModel.merged([older.map(\.providerInfo), newer.map(\.providerInfo)])
        XCTAssertEqual(agents.map(\.kind), ["claude", "codex"])
        XCTAssertEqual(agents[0].models.map(\.slug), ["opus", "fable"])
        XCTAssertEqual(agents[0].defaultModel, "opus")
    }

    @MainActor func testVoiceSuggestsTheLanguagesOfThisDeviceItSpeaks() {
        let offered = ["en", "fr", "de", "nl"]
        let suggested = VoicePreferences.suggestedLanguages(
            preferred: ["nl-NL", "tlh", "en-US", "en-GB"], offered: offered)
        XCTAssertEqual(suggested, ["nl", "en"])
        XCTAssertEqual(VoicePreferences.otherLanguages(than: suggested, offered: offered), ["de", "fr"])
    }

    @MainActor func testAnAccountListThatFailedSaysSoAndLeavesTheAgents() async {
        let machine = ScriptedMachine([
            .providerList: { _ in ProviderWire.list([ProviderWire.provider("claude")]) },
            .accountsList: { _ in
                .object(["accounts": .object(["claude": .object(["kind": .string("claude")])]), "statuses": .array([])])
            },
            .endpointInfo: { _ in Self.endpoint },
        ])
        machine.refusals[.accountsList] = "failed"
        let model = MachineAgentsModel(client: machine)
        await model.load()
        XCTAssertEqual(model.agents.map(\.kind), ["claude"])
        XCTAssertNotNil(model.state.problem)
        machine.refusals = [:]
        await model.load()
        XCTAssertNil(model.state.problem)
        XCTAssertEqual(model.agents.first?.accounts.map(\.id), ["claude"])
    }

    @MainActor func testAnEndpointReadThatFailedSaysSoAndKeepsTheSwitches() async {
        let machine = ScriptedMachine([
            .providerList: { _ in ProviderWire.list([ProviderWire.provider("claude")]) },
            .accountsList: { _ in .object(["accounts": .object([:]), "statuses": .array([])]) },
            .endpointInfo: { _ in Self.endpoint },
        ])
        let model = MachineAgentsModel(client: machine)
        await model.load()
        XCTAssertNil(model.state.problem)
        machine.refusals[.endpointInfo] = "failed"
        await model.load()
        XCTAssertNotNil(model.state.problem)
        XCTAssertEqual(model.endpoint?.visualReplies, true)
    }

    private static let endpoint = JSONValue.object([
        "id": .string("studio"), "label": .string("Studio"), "nameSource": .string("default"),
        "platform": .string("darwin"), "version": .string("0.42.1"), "reachability": .string("lan"),
        "authenticated": .bool(true), "icon": .null, "visualReplies": .bool(true),
    ])

    @MainActor func testTheAgentsSettingsFollowTheMachineOrder() {
        let providers = [ProviderWire.provider("claude").providerInfo]
        let accounts = JSONValue.object([
            "accounts": .object([
                "claude": .object(["kind": .string("claude")]),
                "off": .object(["kind": .string("claude"), "order": .number(0), "enabled": .bool(false)]),
                "work": .object(["kind": .string("claude"), "order": .number(1)]),
            ]),
            "statuses": .array([]),
        ])
        let agents = MachineAgentsModel.agents(providers: providers, accounts: accounts.accountsSnapshot)
        XCTAssertEqual(agents[0].accounts.map(\.id), ["off", "work", "claude"])
    }
}
