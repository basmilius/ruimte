# P10 · Geïntegreerde desktopproef

## Herproef op branchstand 91861c0e0

Op macOS met Bun 1.5.0 uit `/tmp/bun15/bin`, Electron 45.8.2, Chromium 156.0.8078.159, Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26. De bewaarde proefopstelling is opnieuw opgebouwd in een aparte kopie van `91861c0e0`, met de gebouwde client op `app://ruimte`, twee echte gasten en uitsluitend lokale proefaccounts. De broker en netwerkdeur stonden uit. Playwright liep via het gewone Ruimte-eindpunt op loopback.

### Oorzaak en herstel van onmiddellijke navigatie

Op de gepushte stand antwoordde de virtuele sessie met protocolfout `-32602` op de standaardwaarden in `Emulation.setEmulatedMedia`. Die fout kwam terug terwijl `Page.getFrameTree` nog liep. De Playwright-initialisatie handelt deze fout af door de pagina al te publiceren. Als het echte hoofdframe nog niet is vastgelegd, probeert `goto` te navigeren met het voorlopige frame. De sessieopzoeking meldt dan `Frame has been detached`. Het protocolspoor bevatte voor die poging geen `Page.navigate`.

De virtuele sessie bevestigt voortaan de bekende standaardwaarden lokaal. Electron ontvangt de mediaopdracht niet en een afwijkende instelling wordt geweigerd. De nieuwe regressietest speelt de parallelle initialisatie na, controleert directe navigatie en verifieert beide grenzen. De test faalde op de oorspronkelijke stand. Na herstel slaagden drie afzonderlijke verbindingen met `page.goto` als eerste paginaopdracht. Ook de daaropvolgende navigatie- en geschiedenisproef begon direct met `goto`. Deze aanroepen gebruikten geen `title()`, vaste wachttijd of herpoging.

```text
Oorspronkelijk  Page.getFrameTree onderweg → media-instellingen geweigerd → goto strandt vóór Page.navigate
Herstel        media-instellingen lokaal bevestigd → frame ontvangen → Page.navigate uitgevoerd
```

### Uitbreiding van de acceptatiematrix

| Proef | Waarneming |
| --- | --- |
| Intrekken tijdens beeldlevering | `browser_shot` legde gast A vast. Een meetpunt in de tijdelijke machinekopie hield het al geserialiseerde antwoord tegen vlak vóór de laatste toestemmingscontrole. Na intrekken via het canvasmenu kreeg de aanroeper een weigering zonder afbeelding of pad. De proef onderbrak de overdracht vóór de eerste afbeeldingsbytes naar de aanroeper. |
| Invoer in een tweede eigen venster | In één meetronde hield het tweede venster native focus tijdens zowel de bibliotheek- als de commandoregelproef. In een volgende ronde verloor het die focus tijdens `playwright-cli fill`. Het invoerveld behield focus, alle 79 periodiek aangeboden tekens kwamen in de verwachte volgorde aan en de afzonderlijke proeftekst voor elk programma kwam aan. Het Ruimte-venster met de gasten ontving tijdens beide rondes nul focusgebeurtenissen. De oorzaak van het wisselende native focusverlies is open. Fysieke invoer valt buiten deze meting. |
| Geheugen en reserveringen | Vóór, tijdens en direct na twee gelijktijdige verbindingen gebruikte de machine respectievelijk 202.800, 202.960 en 203.008 kibibyte resident geheugen. De som van de door Electron gerapporteerde werksets was 1.260.800, 1.264.480 en 1.267.952 kibibyte. Dit zijn drie snapshots van de proefprocessen. Tijdens bediening waren beide pagina’s bezet en luisterden beide verbindingspoorten. Na loskoppelen waren beide pagina’s weer beschikbaar en luisterde geen van die poorten. |
| Bestemmingen via achtergrondverzoeken | Een rechtstreeks achtergrondverzoek, een omleiding vanaf de toegestane website en een afbeeldingsverzoek naar een gereserveerde proefpoort werden geweigerd. Na een poging om die bestemming in een kader te laden beëindigde Ruimte de Playwright-verbinding. De proefontvanger telde nul verzoeken in alle vier de gevallen. |
| Houder verloren en opnieuw gebonden | Herladen van het Ruimte-venster trok de oude verbinding in. Met dezelfde opgeslagen toestemming kon de nieuw geregistreerde gast opnieuw verbinden. |
| Verwijderen en delen | Verwijderen van de bediende gast verbrak de actieve verbinding, verwijderde de node uit de agentlijst en weigerde nieuwe opnamen. In een afzonderlijke proef trok het delen van het canvas een actieve verbinding in. De agent kon daarna geen verse verbinding aanvragen. |
| Herstart opnieuw gecontroleerd | Dezelfde node werd met bewaarde toestemming bereikbaar via een nieuw bewijs. Na intrekken en een tweede herstart bleef die node dicht. |

### Verificatie en open controles

- De client en desktop bouwden in de proefkopie. `bun run check` en `git diff --check` slaagden. De gewone testsuite gaf 13.358 geslaagde en twee overgeslagen tests, zonder fouten. Daarnaast slaagden 64 gerichte tests en drie integratietests voor het eindpunt.
- Open voor een echte desktopproef blijven fysieke invoer, de oorzaak van het wisselende native focusverlies, afzonderlijk netwerkverlies, oude cliënten, echte externe aanroepers, automatisch samengestelde context, gesprekken en achtergrondagents, en gedeelde websiteopslag. De beeldproef bewijst intrekken vóór aflevering aan de aanroeper. Aan die aanroeper al geleverde bytes vallen buiten de proef.
- De herhaalcode en het opgeschoonde bewijs staan in `/tmp/ruimte-p10-repeat.XVcIJVsD/probe/`. De profiel- en sessiebestanden zijn verwijderd en de eigen processen zijn gestopt. Deze herproef is lokaal uitgevoerd zonder commit of push.

## Eerste geïntegreerde proef op e9eac241c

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
