# Haalbaarheidsproef van 19 december 2026

**Gestopt bij de controle op interne bestemmingen.** Bronstand `16883721f`, Electron 45.8.2 op macOS, Playwright 1.66.0-alpha-2026-12-10 uit de installatie van `playwright-cli` 0.1.26. De proef gebruikte een tijdelijk profiel en een eigen lokaal testaccount met een door de testserver gecontroleerde sessiecookie.

De geïsoleerde Electron-opstelling gebruikte de gebundelde Ruimte-modules `browser-routes.ts`, `guest.ts` en `reserved-ports.ts`. Een tijdelijk hoofdvenster koppelde twee gasten via `browser:bind-route` op de lokale route in `persist:ruimte`. Een tijdelijke brug bediende alleen gast A. De volledige Ruimte Dev-app en de verbinding via de machine zijn nog niet getest.

| Onderdeel | Waarneming |
| --- | --- |
| Verbinden via `chromium.connectOverCDP` | 27 milliseconden in één meting via de tijdelijke brug. Eén pagina zichtbaar. |
| Aanmelding en concept | A behield de sessie, het concept en de markering in het geheugen bij verbinden. B behield het eigen concept en de markering tot het einde. |
| Invullen en klikken | Na `guest.insertText` stond er daadwerkelijk “café”. Eén klik verhoogde de teller van nul naar één. |
| Kader, beeld en scrollen | Tekst uit een lokaal ingesloten kader gelezen, opname voltooid en verticale positie 320,5 gemeten. |
| Interne bestemming | De tijdelijke ontvanger op een gereserveerde poort ontving een verzoek na een gewone klik. Verwacht aantal nul. |
| Loskoppelen | Na sluiten van de Playwright-verbinding hing de tijdelijke debugger nog aan A tot het proces stopte. De brug moet expliciet loskoppelen. |
| Openstaand | Zelfstandige proef met `playwright-cli`, volledige route, focus tijdens typen elders, Inspect, beperkingen van lokale verbindingen, intrekken tijdens gebruik en de overige acceptatieproeven. |

## Opgeschoond protocolfragment

Alleen de namen in volgorde van ontvangst bij het verbinden. De tijdelijke brug behandelde `Browser.setDownloadBehavior` zonder de instelling te wijzigen en weigerde `Emulation.setEmulatedMedia`. Deze waarneming bepaalt geen toegangsrechten.

```text
Browser.getVersion
Target.setAutoAttach
Browser.setDownloadBehavior
Page.enable
Page.getFrameTree
Log.enable
Page.setLifecycleEventsEnabled
Runtime.enable
Page.addScriptToEvaluateOnNewDocument
Network.enable
Target.setAutoAttach
Emulation.setFocusEmulationEnabled
Emulation.setEmulatedMedia
Inspector.enable
Runtime.runIfWaitingForDebugger
Target.getTargetInfo
Page.createIsolatedWorld
Page.createIsolatedWorld
Runtime.evaluate
Runtime.callFunctionOn
```

## De bevinding zonder netwerkverkeer herhalen

Voer vanuit de hoofdmap de volgende vergelijking van de twee bestaande regels uit. Deze roept uitsluitend lokale functies aan.

```sh
bun --conditions=source -e '
import { browserDestinationAllowed } from "./apps/desktop/src/browser-route-policy";
import { WELL_KNOWN_RUIMTE_PORTS as ports } from "./apps/server/src/ports/reserved-ports";
const route = { webContentsId: 1, endpointId: "local" };
console.log(ports.length, ports.filter(port =>
  browserDestinationAllowed(route, "http://127.0.0.1:" + port + "/")
).length)'
```

Uitkomst `16 16`. De lokale bestemmingsregel laat alle zestien adressen door. Dit bewijst geen toegang tot gegevens van die diensten. De bestaande regel voor lokaal gebruikersverkeer kent geen aparte toestand voor agentbediening. De zeven bestaande tests van beide modules slagen.

Voor de handmatige controle reserveerden we in het proefproces met `reservedPorts.reserve` de willekeurige poort van een eigen lege testserver. `deniedRuimtePorts([])` bevatte die poort. De klik op de testlink leverde toch een aanvraag voor `/probe` op. Geen echte beheerdienst is benaderd.

## Voor hervatting

Toets in de proef een afzonderlijke controle voor bestuurbare gasten bij de daadwerkelijke bestemmingscontrole in Electron. De machine kent ook dynamische reserveringen. Bij ontbrekende of verouderde informatie moet bediening uit blijven. Toets ook bestaande pagina’s, omleidingen, kaders en achtergrondverzoeken. Alleen expliciete navigatieopdrachten filteren mist de geteste klik. Behoud gewone lokale ontwikkelpagina’s voor gebruikers. Herhaal de proef met een lege testontvanger en eis nul verzoeken voordat de productimplementatie begint.

## Herproef met afscherming

In dezelfde geïsoleerde opstelling kreeg alleen de bestuurde gast een controle op gereserveerde bestemmingen. De tijdelijke brug verwijderde bij het sluiten van de verbinding de luisteraar en ontkoppelde de debugger expliciet.

| Controle | Playwright | playwright-cli 0.1.26 |
| --- | --- | --- |
| Bestaande aanmelding en markering | Behouden, verbinding in 26 milliseconden | Behouden bij attach en snapshot |
| Gewone klik naar gereserveerde testontvanger | Geen verzoek | Geen verzoek via klik vanuit de pagina |
| Achtergrondverzoek, omleiding en ingesloten kader naar dezelfde ontvanger | Geen verzoek | Niet herhaald |
| Tweede concept en markering | Ongewijzigd | Ongewijzigd |
| Focus verborgen venster bij begin en einde | Geen focus | Geen focus |
| Debugger na loskoppelen op beide gasten en hoofdvenster | Overal los | Overal los |

Dit is bewijs voor de tijdelijke brug. De volledige route, actuele poortinformatie van de machine en bediening tijdens gebruik van een ander venster vergen nog afzonderlijke controle.
