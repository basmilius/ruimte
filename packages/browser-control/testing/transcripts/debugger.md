# Gastdebugger bij Inspect en intrekken

Handmatige vervolgproef op 19 december 2026 met Electron 45.8.2 op macOS,
Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26. De aparte kopie
van de [herproef](electron-45.8.2.md#herproef-met-afscherming) gebruikte per
uitvoering een nieuw Electron-profiel, een unieke sessienaam voor
`playwright-cli`, twee lokale testpagina’s en een tijdelijke lokale brug
voor gast A. De proef gebruikte uitsluitend een synthetische sessiecookie en
opende geen algemene debugpoort.

| Controle | Playwright-bibliotheek | playwright-cli |
| --- | --- | --- |
| Intrekken tijdens een actieve opdracht | Actieve evaluatie afgebroken, nul late resultaten | Actieve evaluatie afgebroken, nul late resultaten |
| Eerst ontkoppelen, dan Inspect openen | Eigen Inspect-venster zichtbaar, nieuwe koppeling geweigerd | Eigen Inspect-venster zichtbaar, nieuwe koppeling geweigerd |
| Inspect openen zonder voorafgaande sluiting | Gebeurtenis `devtools-opened` ontkoppelde de debugger en brak de actieve opdracht af | Niet afzonderlijk herhaald |
| Uitgaand verkeer naar het lokale adres geweigerd door macOS | `EPERM` bij verbinden, debugger bleef los | `EPERM` bij verbinden, debugger bleef los |

## Actieve opdracht en opruimen

De evaluatie liep in de renderer en wachtte op een expliciete vrijgave. De
proef wachtte eerst op een consolebericht dat de renderer vanuit die evaluatie
stuurde. Na intrekken of Inspect verbrak de brug de verbinding. Een nieuwe
verbinding op het oude adres kreeg `ECONNREFUSED`. Vervolgens liet de proef
de renderer zijn belofte afhandelen. Er kwam geen antwoord meer bij Playwright
aan. Beide gasten behielden hun markering en onopgeslagen concept.

Na expliciet sluiten waren de aantallen luisteraars weer gelijk aan de
nulmeting. De hulp verwijdert alleen haar eigen luisteraars. Na een
`detach`-gebeurtenis verliest de hulp haar eigenaarschap. Bij het vernietigen
van de gast roept ze de native ontkoppeling niet meer aan. De test met
nepobjecten controleert ook dat een later aangehechte debugger in dat geval
ongemoeid blijft.

Opgeschoonde volgorde uit beide proeven met expliciete sluiting, zonder
adressen, sessienamen of waarden uit de testpagina.

```text
Runtime.callFunctionOn
Runtime.consoleAPICalled: actieve opdracht gestart
Gastdebugger los, eigen luisteraars verwijderd
Actieve opdracht afgewezen, verbinding gesloten
Renderer geeft de wachtende belofte vrij
Late resultaten: 0
```

Dit bewijst dat intrekken de verbinding en antwoordlevering stopt. De wachtende
code bleef in de renderer aanwezig. Eerder gestarte scripts en hun effecten
kunnen dus doorlopen.

## Inspect

Het eigen Inspect-venster werd zichtbaar nadat de proef eerst
`openInspectorWindow` zonder coördinaten aanriep en pas na
`devtools-opened` het element aanwees. De rechtstreekse tak
`openInspectorWindow(..., { x, y })` bracht in deze opstelling geen zichtbaar
Inspect-venster voort. Bij direct openen van de standaard losstaande
ontwikkelaarstools blokkeerde de bestemmingscontrole de interne pagina.
Deze observaties gelden voor de geïsoleerde proef.

Electron gaf bij het zichtbare eigen Inspect-venster
`isDevToolsOpened() === false`. De hulp vraagt daarom ook naar de door de
aanroeper bijgehouden Inspect-status. Het product moet de actieve koppeling
sluiten vóór het Inspect-venster opent. De reactie op `devtools-opened` is
een vangnet zodra dat venster opent. De specifieke route voor Inspect op
coördinaten blijft een integratiecontrole in Ruimte Dev.
[Electron-documentatie over de debugger](https://www.electronjs.org/docs/latest/api/debugger)

## Beperkte lokale verbindingen

`sandbox-exec` weigerde uitgaand verkeer naar `localhost:*` voor elk
Playwright-proces, inclusief het proces dat `playwright-cli` voor de eigen
sessie startte. Dezelfde tijdelijke brug was vanuit de onbeperkte omgeving
bereikbaar in de proeven met actieve evaluatie. Tijdens beide geweigerde
pogingen accepteerde de brug geen verbinding. Dit ondersteunt een duidelijke
melding dat deze uitvoeromgeving de lokale verbinding blokkeert.

Gerichte controles in deze werkboom omvatten vijftien tests voor de
gastdebugger, het Inspect-venster en de bestemmingsregels, plus de
TypeScript-controle van de desktop. De tijdelijke brug is de enige
handmatig geteste route voor dit verslag.
