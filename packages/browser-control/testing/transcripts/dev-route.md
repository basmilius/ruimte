# Handmatige proef met de desktoproute in Ruimte Dev

Op 19 december 2026 bedienden Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26 elk een al geopende, aangemelde browsernode via de echte route tussen machine, venster en Electron. Beide programma’s voerden tekst in, klikten, scrolden en maakten een schermafbeelding terwijl een tweede venster in Ruimte Dev focus hield.

## Opstelling

Ruimte-bronstand `43bc890ad`, Electron 45.8.2 op macOS en Bun 1.4.4. Ik gebruikte een eigen kopie van de geslaagde [Electron-herproef](electron-45.8.2.md), een tijdelijke kopie van de Ruimte-broncode, een tijdelijk Electron-profiel, een aparte gegevensmap van de machine en een eigen lokaal testaccount. De lokale testserver controleerde de sessiecookie bij elk bezoek aan een testpagina. Twee gewone browsernodes op hetzelfde canvas hadden elk een eigen concept en een willekeurige markering in het geheugen. Voor elk programma begon ik met een verse proefopstelling.

Een tijdelijke WebSocket op loopback gaf één verbinding met gast A en bood geen ontdekroute. De brug stuurde opdrachten met `BrowserPages.drive` via het bestaande `browser.drive` naar het echte Ruimte-venster. Daar liep de opdracht via de tijdelijke desktopbrug, met controle van het hoofdframe en de geregistreerde gast, naar de debugger van gast A. Het venster gaf het antwoord via `browser.driveResult` terug aan de machine. De machine leverde ook debuggergebeurtenissen af, verzameld bij antwoorden of per 25 milliseconden opgehaald. Electron draaide zonder algemene debugpoort. De machine gaf bij iedere opdracht haar gereserveerde poorten door, inclusief de dynamisch gereserveerde poort van een lege testontvanger.

De meetproeven draaiden met de broker en de poort voor het lokale netwerk uit. Bij de eerste opstartcontrole verbond de tijdelijke machine zich kort onder haar eigen testidentiteit met de standaardbroker. Ik heb die instantie gestopt en vóór de metingen opnieuw gestart met beide functies uit. Er is geen bestaand account of profiel gebruikt.

## Functiematrix

| Controle | Playwright-bibliotheek | playwright-cli |
| --- | --- | --- |
| Eén doel, bestaande aanmelding en concept | Eén pagina. Het concept `draft-A` bleef aanwezig bij verbinden. | Eén tabblad. De momentopname toonde het concept `draft-A` en de aangemelde testpagina. |
| Geen herlading | De markering van A bleef gelijk. De server telde twee paginaladingen, één voor A en één voor B. | Dezelfde controles met dezelfde uitkomst. |
| Accenten en klik | `locator.fill` leverde veldwaarde `café` via `guest.insertText`. Een locatorklik verhoogde de teller van nul naar één. | Invoer met `page.keyboard.insertText` leverde veldwaarde `café`. Een muisklik op de knop verhoogde de teller van nul naar één. |
| Scrollen, kader en opname | 413,5 pixels scrollpositie, tekst uit het ingesloten kader, schermafbeelding van 6.111 bytes. | 413,5 pixels scrollpositie, kadertekst in de momentopname, schermafbeelding van 5.807 bytes. |
| Tweede pagina | Concept, markering, teller en scrollpositie van B bleven gelijk. | Dezelfde controles met dezelfde uitkomst. |
| Gereserveerde bestemming | Nul verzoeken bij de testontvanger na een klik, een rechtstreeks achtergrondverzoek, een omleiding en een poging om een kader te laden. | Nul verzoeken bij de testontvanger na een klik. |
| Focus en typen in een ander venster | Het tweede venster hield focus bij begin, einde en elke gemeten invoeropdracht. Het ontving alle 6 geplande tekens. | Het tweede venster hield focus op dezelfde meetpunten en ontving alle 64 geplande tekens. |
| Loskoppelen | Na sluiten van de verbinding waren de debuggers van beide gasten en het hoofdvenster los. | Dezelfde controle na `playwright-cli detach`. |

Het Ruimte-venster met de browsernodes bleef zichtbaar en had geen focus. Voor de typetest voegde Electron elke 100 milliseconden één teken toe aan het tekstvak van het tweede venster zolang dat focus had. Alle ingevoegde tekens kwamen daar terecht. Dit meet invoer en focus tussen twee vensters van dezelfde toepassing met gesimuleerde tekstinvoer.

## Vertraging

Eén volledige meetreeks per programma. De rondgang begint vlak vóór `BrowserPages.drive` en eindigt na ontvangst en verwerking van het antwoord uit het venster. De meting omvat de tijdelijke brug en, bij de schermafbeelding, de overdracht van het kleine proefbeeld.

| Meting | Playwright-bibliotheek | playwright-cli |
| --- | ---: | ---: |
| Verbinden | 27 milliseconden voor `connectOverCDP` | 472 milliseconden voor het hele terminalcommando, inclusief opstarten en de eerste momentopname |
| Rondgang van de opdracht om de debugger te koppelen | 2,5 milliseconden | 2,4 milliseconden |
| Rondgang voor tekstinvoer | 0,9 milliseconden | 1,4 milliseconden |
| Rondgangen voor muisinvoer, inclusief scrollen | 6,0 tot 17,4 milliseconden | 5,5 tot 8,3 milliseconden |
| Rondgang voor de schermafbeelding | 14,3 milliseconden | 21,9 milliseconden |

## Opgeschoond protocolfragment

De namen links komen uit de proef. Het fragment laat adressen, verbindingsbewijzen, cookies, pagina-inhoud en beeldbytes weg.

```text
Browser.getVersion / Target.setAutoAttach  → één virtuele context, één gast
Page.enable / Runtime.enable               → browser.drive → venster → desktop → gast A
Input.insertText                          → guest.insertText → browser.driveResult
Page.captureScreenshot                    → browser.driveResult → beeld via de tijdelijke verbinding
Verbinding gesloten                       → expliciet loskoppelen → bevestigd
```

## Beperkingen

- Met een proeflimiet van 65.536 tekens liepen onder meer locators, de eerste momentopname en schermafbeeldingen vast. De geslaagde proeven gebruikten een limiet van 1.048.576 tekens voor de tijdelijke opdracht. `playwright-cli` stuurde onder meer een `Runtime.evaluate`-bericht van 348.968 tekens bij de momentopname. De geslaagde proeven behielden de standaardinstelling voor het afremmen van achtergrondpagina’s. Deze resultaten onderbouwen een begrensde berichtgrootte die rekening houdt met de scripts die Playwright zelf verstuurt.
- De proef meet één lokale machine en één paginahouder. Een geminimaliseerd venster, een geparkeerde browsernode, een andere toepassing op de voorgrond, een verbinding met een andere machine en omgevingen die loopbackverbindingen blokkeren vallen buiten deze meting.
- De afscherming is beproefd met eigen testbestemmingen. De proef dekt de geteste verzoektypen en het expliciete loskoppelen na afloop. Toestemmingen, wisselen van houder, intrekken tijdens een lopende opdracht, Inspect, geschiedenis en verschillende websites met bestaande aanmeldingen vallen buiten deze meting.
