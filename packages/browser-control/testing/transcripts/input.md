# P10 · Playwright-invoer op de Electron-gast

## Opstelling

Op 19 december 2026 getest op macOS met Electron 45.8.2, Bun 1.4.4, Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26. Beide ongewijzigde programma’s draaiden afzonderlijk tegen één echte Electron-webview. Iedere uitvoering kreeg een vers tijdelijk Electron-profiel, een eigen commandoregelprofiel en een lokale testsite met twee pagina’s. De testsite had een tekstveld, een knop met aparte tellers voor links en rechts en een herkenbare kop per pagina. Een markering in het oorspronkelijke document bevestigde bij Playwright dat verbinden de gast niet herlaadde.

Een nagebootste houder leverde geordende berichten en poortvernieuwingen aan de echte desktopbrug. Het tijdelijke WebSocket-eindpunt op loopback gaf precies één virtuele pagina uit via `VirtualBrowser`. De desktopbrug gebruikte `openGuestControl` en de debugger van de echte gast. De proef gebruikte geen algemene debugpoort, geen account en geen bestaande Ruimte-processen. Het gastverkeer bleef beperkt tot de testsite.

## Bevindingen en herstel

- Playwright stuurde `force: 0` bij bewegen en `force: 0.5` bij indrukken, ook voor de rechtermuisknop. Vóór de wijziging wees de lijst met toegestane velden beide opdrachten af met `-32602`. De locator bleef opnieuw proberen en verliep. Een directe rechtermuisklik via `page.mouse.click` gaf de protocolweigering terug. Na de wijziging mogen die twee waarden de validatie passeren. De gast ontvangt de bestaande muisvelden zonder `force`.
- Bij `goto` stuurde Playwright `referrerPolicy: "unsafeUrl"` zonder verwijzend adres. De validatie accepteert precies die compatibiliteitswaarde en verwijdert haar. De bestaande bestemmingscontrole geldt voor de resulterende navigatie en teruggaan gebruikt de gecontroleerde Chromium-geschiedenis.
- `playwright-cli fill` kreeg bij `DOM.describeNode` een Chromium-antwoord met `shadowRoots` voor het invoerveld. De uitvoerfilter levert de beschreven node en houdt de interne schaduwboom en haar verwijzingen buiten het antwoord.
- Met alleen de protocolwijzigingen verliep een locatorklik in een verborgen venster vóór het eerste muisbericht. Playwright wachtte op stabiliteit tussen animatieframes. Tijdens de geverifieerde koppeling schakelt de desktopbrug de achtergrondvertraging van de geselecteerde gast tijdelijk uit. De eerdere instelling wordt bij afsluiten hersteld zolang de gast bestaat. Deze Electron-instelling kan de paginazichtbaarheid beïnvloeden en het tekenen van frames in hetzelfde venster actief houden. De proef heeft dat effect op andere gasten en het energieverbruik niet gemeten.

## Herproef

Beide programma’s zijn opnieuw uitgevoerd met een zichtbaar venster zonder vensterfocus en met een verborgen venster. De onderstaande resultaten golden in beide toestanden.

| Controle | Playwright-bibliotheek | `playwright-cli` |
| --- | --- | --- |
| Invullen | `getByLabel().fill()` leverde exact `café P10` op | `fill input` leverde exact `café P10` op |
| Linker- en rechterklik | `locator.click()` en `locator.click({ button: 'right' })` bereikten elk eenmaal hun eigen handler. Een afzonderlijke `page.mouse.click` activeerde daarna de rechterhandler voor de tweede keer | `click button` en `click button right` leverden respectievelijk `Left 1` en `Right 1` op. Beide tellers stonden op één |
| Snapshot | `locator('body').ariaSnapshot()` bevatte `First page` | `snapshot` bevatte de verwachte kop en bedieningselementen |
| Schermafbeelding | `page.screenshot()` leverde een decodeerbare afbeelding van 1400 × 740 pixels en 20.808 bytes | `screenshot` leverde een decodeerbare afbeelding van 700 × 370 pixels en 8.678 bytes |
| Navigeren en terug | `goto` en `goBack` bereikten achtereenvolgens `Second page` en `First page` | `goto` en `go-back` gaven dezelfde overgang in adres en snapshot |
| Focus en afsluiten | Geen Electron-vensterfocusgebeurtenis. Na afsluiten was de debugger los en de eerdere achtergrondinstelling hersteld | Dezelfde uitkomst na `detach` |

De gast meldde direct na klikken documentfocus. Het omringende Electron-venster bleef zonder vensterfocus. De proef omvatte geen fysieke invoer of typen in een tweede actief venster.

## Controles en resterende punten

- 24 gerichte tests voor het browserprotocol, de desktopbrug en de gastdebugger zijn geslaagd. De typecontroles van beide pakketten, de gerichte opmaakcontrole en `git diff --check` zijn geslaagd.
- De protocolsporen bevatten ook twee door de programma’s opgevangen afwijzingen, voor `Emulation.setEmulatedMedia` in de bibliotheek en een `Runtime.callFunctionOn`-aanroep in het commandoregelprogramma. De gevraagde handelingen slaagden met de bestaande beperkingen op deze aanroepen.
- Deze proef dekt de echte gast en desktopbrug met een nagebootste houder. De volledige Ruimte Dev-route, fysieke invoer in een tweede venster en de overige acceptatieproeven van P10 vallen buiten dit verslag. De brede controle is hier niet uitgevoerd. De lintopdracht via de aanwezige Bun-versie riep het gelijknamige projectscript opnieuw aan en is gestopt.
- Alle eigen Electron-processen, de lokale testservers en de afzonderlijke Playwright-sessies zijn beëindigd.
