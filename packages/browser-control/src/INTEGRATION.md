# Playwright per browsernode

Je kunt `@ruimte/browser-control` gebruiken vanuit de machine en de desktop. Beide kanten valideren paginaopdrachten en hun antwoorden en gebeurtenissen zelfstandig. Alleen de machine biedt de virtuele pagina en standaardcontext aan Playwright aan.

## P6 op de machine

Maak per geautoriseerde verbinding één `VirtualBrowser`. Reserveer vooraf de specifieke houder en generatie met `BrowserControlChannel.reserve`. Gebruik `browser.close()` als de verbinding wegvalt of de reservering eindigt.

```ts
let onEvent: Parameters<ControlPagePort['subscribe']>[0] | undefined;
let onLost: Parameters<ControlPagePort['subscribe']>[1] | undefined;

const reservation = await channel.reserve(target, agentName, {
    expectedGeneration,
    onEvent: ({ method, params }) => onEvent?.({ method, params }),
    onClose: () => onLost?.()
});

const browser = new VirtualBrowser({
    async send(call) {
        const reply = await reservation.drive(call);
        if ('error' in reply) {
            throw new Error('Browser control command failed');
        }
        return reply.result;
    },
    subscribe(event, lost) {
        onEvent = event;
        onLost = lost;
        return () => {
            onEvent = undefined;
            onLost = undefined;
        };
    },
    close: () => reservation.release()
}, {
    write: writeWithinSocketBudget,
    close: closeSocket
}, guestVersion);
```

Geef alleen tekstberichten aan `browser.receive(message)`. Begrens berichten al in de WebSocket-ontvanger op `CONTROL_COMMAND_BYTES` en begrens de uitvoerbuffer van de WebSocket. Laat `writeWithinSocketBudget` bij een volle of gesloten verbinding `false` teruggeven. De virtuele browser sluit dan en geeft de reservering vrij. `guestVersion` bevat uitsluitend vooraf gekozen Chromium-versievelden, zonder aanroep van een echte browseronderhandeling.

De opdrachten naar de houder lopen één voor één, zoals het kanaal van P4 vereist. De virtuele browser accepteert maximaal 32 gelijktijdige verzoeken. De grens van 15 seconden voor een paginaopdracht telt vanaf ontvangst, inclusief wachten in de rij. Het kanaal verifieert de geadresseerde houder, generatie, vraagcode, volgorde en eigen eindtijd bij het verzenden en ontvangen. Een verstreken actieve opdracht sluit de verbinding.

## P7 op de desktop

Bouw één `ControlledGuest` rond `attachGuestDebugger` voor de eerder geverifieerde gast. Laat de oproeper `onEvent` en `onClose` van de debugger aan de callbacks van `listen` koppelen. Gebruik alleen de door de koppeling verkregen `sendCommand` en `close`. Koppel `insertText` aan de native tekstinvoer van die gast.

```ts
const session = openGuestControl(
    adapter,
    ({ method, params }) => sendEventForCurrentBinding(method, params),
    (clean) => finishClosingCurrentBinding(clean)
);

async function onCommand(command: BrowserControlCommand) {
    // De desktopbrug heeft het bericht al geparseerd.
    if (!isCurrentOrderedCommand(command)) {
        return;
    }
    const { method, params, deadline, requestId, seq, binding } = command;
    const outcome = await session.run(method, params, deadline).then(
        (result) => ({ result }),
        () => ({ error: { code: -32000, message: 'Browser control command failed' } })
    );
    if (canStillReply(command)) {
        sendReply({ requestId, seq, binding, ...outcome });
    }
}
```

Controleer de identiteit, generatie, volgorde, geldigheid van de poortinformatie en het uiterste antwoordmoment bij ontvangst, vlak voor native uitvoering en bij aflevering. Bevestig opruiming alleen als `clean` waar is. Meld een mislukte opruiming of een lokaal geïnitieerde sluiting via de bestaande afsluitroute. Laat `session.close()` onmiddellijk lopen bij intrekken, verlies van contact, vernietiging van de gast en vóór Inspect. De package verwijdert eigen abonnementen, timers en verwijzingen, weigert wachtende opdrachten en laat de adapter de debugger ontkoppelen. Chromium ruimt de tijdelijke sessieinstellingen bij het ontkoppelen op. [Chromium-sessie](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/inspector/devtools_session.cc), [Chromium-paginaopruiming](https://raw.githubusercontent.com/chromium/chromium/main/third_party/blink/renderer/core/inspector/inspector_page_agent.cc)

De adapter bepaalt of directe navigatie, herladen en een historische bestemming zijn toegestaan. Leg vóór het openen daarnaast de gewone bestemmingsregels, actuele gereserveerde poorten, popupblokkade en bestandsbeperkingen aan de daadwerkelijke gast op. Die moeten ook gelden voor links, omleidingen, scripts en verzoeken uit kaders. Gebruik vaste onderdrukking van bestandskiezers en downloads zolang de koppeling actief is. De virtuele onderhandelingsopdrachten aan Playwright wijzigen die instellingen niet.

## Grenzen van de eerste versie

- Eén standaardcontext met één doel. Alleen kaders binnen de gecontroleerde debuggerverbinding worden aangeboden. Afzonderlijke doelen voor kaders, popups, workers en andere processen vallen buiten de koppeling.
- De binnenste berichten gebruiken de grenzen van P2 min 4 KiB per bericht voor de envelop. Commando en antwoord passen binnen 1 MiB, een gebeurtenis binnen 256 KiB. Een grote schermafbeelding kan daardoor worden geweigerd. Het pakket schrijft zelf geen bestanden.
- De netwerkprojectie bevat alleen navigatiesignalen voor documenten en laat onder meer headers, cookies, berichtinhoud, adresgegevens van de verbinding, inloggegevens, zoekparameters en fragmenten weg. Playwright krijgt daardoor geen volledige netwerkobservatie en kan geen verzoeken onderscheppen.
- De lokale onderhandeling reserveert geen echt venster en verandert de invoerfocus, media-instellingen en downloadinstellingen niet. Ingebouwde Playwright-opstartoproepen krijgen waar nodig lokaal antwoord. Profielbeheer, echte browserbindingen, emulatie, uploaden, downloaden en bestandsacties worden niet aangeboden.
- Evaluaties binnen de geselecteerde pagina kunnen de aangemelde pagina lezen en wijzigen. Intrekken stopt de levering en volgende opdrachten. Reeds uitgevoerde wijzigingen en gestarte scripts zijn niet terug te draaien.
- De opgeschoonde berichten zijn met nepobjecten gespeeld. Werkelijke focus, script- en kiezeropruiming bij Electron en de volledige combinatie van machine en desktop horen bij P7 en P10.

## P10-verificatie van de verbindingsvoorbeelden

Met het echte tijdelijke eindpunt, Bun 1.4.4 en een nagebootste paginahouder bood Playwright 1.66.0-alpha-2026-12-10 één pagina aan. `browser.close()` gaf de reservering vrij. Met `playwright-cli` 0.1.26 accepteerde het eindpunt de verbinding via `attach --cdp` en `--config`. De eerste momentopname bleef wachten bij de nagebootste houder. `detach` gaf de reservering vrij. Bij beide verbindingen verwijderde het eindpunt het configuratiebestand bij de eerste upgrade.

De aparte desktopproef moet bediening van de echte Electron-pagina, focus en intrekking tijdens gebruik bevestigen. Agentbediening van door de machine gerenderde pagina’s blijft geblokkeerd in afwachting van P11.
