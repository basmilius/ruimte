# P10 · Geïntegreerde desktopproef

## Opstelling

Getest op 19 december 2026 op macOS met Electron 45.8.2, Chromium 156.0.8078.159, Bun 1.4.4, Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26. De proefkopie begon op `e9eac241c` en nam de parallelle fixes over voor de opstartmodules, de muis- en navigatieberichten, het beschrijven van invoervelden en de tijdelijke achtergrondinstelling van de Electron-gast.

De gebouwde client draaide op `app://ruimte`. Een echte Ruimte-machine gaf de browsergereedschappen aan echte lokale terminalsessies. De aanroep naar die gereedschappen liep via de gewone lokale route voor agentgereedschappen. De proef gebruikte twee browsernodes met eigen lokaal aangemelde testaccounts. De testsites controleerden de sessiecookie bij het opvragen van een afgeschermde pagina. Een tweede herkomst op dezelfde lokale host had een aparte aanmelding. De desktopkopie kreeg een eigen toepassingsnaam en tijdelijk profiel. Het proefscript bediende het toestemmingsmenu en las gastwaarden voor verificatie. Beide Playwright-programma’s bleven ongewijzigd.

De meetrondes gebruikten eigen lokale poorten en geen algemene debugpoort. De broker, toegang via het lokale netwerk, model- en prijsverversing en installatie van globale hooks stonden tijdens de meetrondes uit. De eerste opstartcontrole van de tijdelijke machine vroeg één keer de modelcatalogus op bij het adresboek. De meetrondes begonnen na het stoppen van die instantie.

## Acceptatiematrix

| Proef | Waarneming |
| --- | --- |
| Standaard uit | `browser_list` gaf geen toegestane pagina. `browser_connect`, `browser_shot` en `browser_state` weigerden de uitgeschakelde node. Dezelfde vier aanroepen vanuit een terminal in een eigen tweede project leverden ook na toestemming geen toegang of herkenbare pagina-inhoud op. |
| Geïntegreerde verbinding | Na bevestiging in het canvasmenu stond alleen gast A in `browser_list`. Beide programma’s boden precies één pagina aan. De bestaande aanmelding, de markering in het oorspronkelijke document en het onopgeslagen concept bleven behouden bij het verbinden. In de laatste meetronde kostte uitgifte plus verbinding 39 milliseconden voor de bibliotheek. De aanroep van het commandoregelprogramma inclusief de eerste momentopname kostte 500 milliseconden, gemeten na uitgifte. |
| Handelingen | Beide programma’s vulden het echte veld met accenten en verhoogden ieder precies eenmaal de klikteller. De scrollpositie was na de bibliotheekproef 397,5 pixels en na de commandoregelproef 415,5 pixels. Gast B behield in die reeks zijn concept, markering, teller en scrollpositie. |
| Beeld | `browser_shot` gaf een afbeelding van gast A van 41.613 bytes. De beelden van de bibliotheek en het commandoregelprogramma waren 4.310 en 9.862 bytes. De opname van het Ruimte-venster is visueel bekeken. Beide gasten stonden naast elkaar met verschillende achtergrondkleuren, aanmeldingen en concepten. Op het uitgesneden bewijs staan alleen de twee proefpagina’s. |
| Focus | Het Ruimte-venster was aan het begin en einde van de Playwright-reeks zonder focus. Electron gaf tijdens beide programma’s nul focusgebeurtenissen voor dat venster. Dit meet vensterfocus. Er is geen fysieke invoer of typen in een tweede actief venster gemeten. |
| Toegestane en interne bestemmingen | Beide programma’s navigeerden naar de tweede toegestane herkomst met bestaande aanmelding en gingen terug. De bibliotheek controleerde daarnaast navigatie binnen de eerste herkomst en teruggaan. Een Playwright-navigatieopdracht naar de interne machinebestemming kreeg een weigering. De gast bleef op de proefpagina. |
| Gebeurtenis | Een bericht dat rechtstreeks op gast A ontstond, kwam spontaan als consolegebeurtenis binnen bij Playwright. |
| Bezet en parallel | Een tweede terminalsessie kreeg direct `browser-control-busy` voor gast A. Met beide pagina’s toegestaan konden twee sessies tegelijk verbinden, ieder met de titel van de eigen gast. Een verbruikt verbindingsbewijs werd geweigerd. Het bijbehorende bestand had toegangsmodus `0600` en verdween bij de eerste verbinding. |
| Intrekken | Een markering in de gast bewees dat een evaluatie al liep. Na uitschakelen via het canvasmenu werden die opdracht en de tweede door Playwright gestarte opdracht afgewezen. De tweede opdracht liet geen uitvoeringsmarkering achter. De verbinding sloot, de debugger koppelde los en een nieuwe aanvraag werd geweigerd. In een aparte proef verdween het ongebruikte verbindingsbestand bij uitschakelen en kon Playwright daarmee geen verbinding meer maken. Opnieuw inschakelen lukte. |
| Herstart | Na herstart van zowel desktop als machine stond gast A weer in de lijst en werkte een nieuw verbindingsbewijs. Na uitschakelen en een tweede herstart stond de gast niet meer in de lijst en werd verbinden geweigerd. |

## Opgeschoond bewijs

```text
browser_list: uit → geen pagina's
browser_list: toegestaan → één browsernode
browser_connect → eenmalig bestand → één virtuele pagina
tweede aanroeper, zelfde gast → browser-control-busy
consolegebeurtenis in gast → Playwright ontvangt gebeurtenis
Page.navigate naar machinebestemming → geweigerd
Page.navigate naar tweede testherkomst → toegestaan → geschiedenis terug
evaluatie in gast begonnen → uitschakelen → opdrachten afgewezen → debugger los
uitgezet tijdens wachten op verbinding → bestand verwijderd → verbinding geweigerd
herstart met toestemming → nieuwe verbinding mogelijk
herstart na uitschakelen → verbinding geweigerd
```

Herhaalcode en opgeschoonde beelden staan in `/tmp/ruimte-p10.st46plKp/probe/`. Het bewaarde materiaal bevat geen profielen, verbindingsbewijzen, cookies of ruwe logboeken.

## Afwijkingen en restpunten

- Meteen `page.goto()` na het opnieuw verbinden mislukte in eerdere meetrondes met `Frame has been detached`. De verbinding bleef open, de gast bleef op de juiste pagina en de machine ontving voor deze poging geen `Page.navigate`. In twee volgende meetrondes slaagde de bibliotheek nadat de proef eerst `page.title()` had afgewacht. Het commandoregelprogramma slaagde na zijn gebruikelijke eerste momentopname. De oorzaak van de vroege fout is niet vastgesteld.
- De echte machineproef dekt geweigerde gereedschappen voor een uitgeschakelde node en een tweede project. Aanroepen van externe cliënten, oudere cliënten en automatisch samengestelde context zijn niet met echte clients herhaald. De gerichte tests dekken onder meer externe cliënten, andere projecten, context en herkenbare gegevens bij weigering.
- De geïntegreerde proef controleerde één rechtstreeks geweigerde interne bestemming. Verzoekvarianten via omleidingen, ingesloten kaders en achtergrondverzoeken zijn in deze opstelling niet herhaald. Gedeelde websiteopslag is niet gemeten. De twee aangemelde herkomsten in deze proef gebruikten aparte cookies op dezelfde lokale host.
- Intrekken midden in de beeldoverdracht, wisseling van houder of route, gewijzigd delen, netwerkverlies, verwijderen van de node en het oude adres na een volledige herstart zijn niet met echte gasten herhaald. Herstart met en zonder bewaarde toestemming, inname van een verbindingsbewijs, intrekken van een ongebruikt bewijs en verlies van de actieve verbinding zijn wel afzonderlijk gemeten.
- Lokale terminalsessies dienden als aanroepers. Een bestaand en nieuw gesprek en een achtergrondagent zijn niet in deze proef gestart. Het geheugenverbruik is niet gemeten. Direct opnieuw reserveren slaagde in de geteste loskoppelingen. Een vroege commandoregelproef met een onvolledige aanroep liet een ongebruikt bewijs gereserveerd tot het verlopen of intrekken ervan. De definitieve aanroep gebruikte zowel het verbindingsadres als het bestand met de vereiste koptekst.
- De client en desktop bouwden in de geïsoleerde kopie. In de werkboom slaagden 39 gerichte tests voor protocol, desktop, toegang en kanaal, plus drie integratietests voor het eindpunt. `git diff --check` slaagde. De volledige projectcontrole en P11 voor door de machine gerenderde pagina’s vallen buiten dit verslag.

Er zijn geen reparaties aan de productiecode, commits of pushes gedaan vanuit deze proef. Alle eigen machines, Electron-processen, terminalsessies, Playwright-sessies en lokale testsites zijn beëindigd.
