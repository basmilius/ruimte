# Native focus in de P10-herproef

Het tweede proefvenster verloor native focus op branchstand `954a5beb7`, ook in verse Ruimte-profielen waarin Playwright helemaal niet was geladen. In een minimale proef met alleen Electron trad hetzelfde op zonder gesimuleerde invoer. In die proef ging een wisseling tussen twee andere voorgrondapps 36 milliseconden vooraf aan het focusverlies. De precieze aanleiding van de oorspronkelijke P10-ronde blijft open. De metingen wijzen geen oorzaak in de desktopcode aan. Daarom is er geen productwijziging of nieuwe regressietest.

## Opstelling

De geïntegreerde route gebruikte de gebouwde Ruimte-client op `app://ruimte`, twee lokale browsergasten met proefaccounts en de gewone, afgeschermde browserverbinding naar één gast. De proef draaide op macOS met Electron 45.8.2, Chromium 156.0.8078.159, Bun 1.5.0 uit `/tmp/bun15/bin`, Playwright 1.66.0-alpha-2026-12-10 en `playwright-cli` 0.1.26. De Electron-profielen, machinedossiers, lokale testsites en commandoregelsessies waren geïsoleerd. Er draaide geen algemene debugpoort.

Om bestaande toepassingen niet naar de achtergrond te sturen, opende het Ruimte-proefvenster zonder activatie en was het tweede proefvenster een niet-activerend macOS-paneel. De proef stelde de focus van het paneel één keer in bij aanvang. Daarna registreerde zij de native gebeurtenissen en las zij `BrowserWindow.isFocused()` ongeveer elke 25 milliseconden. Zij mat ook `document.hasFocus()` en het actieve invoerveld. De tekstproef gebruikte rechtstreeks `webContents.insertText()` op het tweede venster. Een aparte waarnemer registreerde alleen of de voorgrondapp wisselde, zonder namen of vensterinhoud vast te leggen.

## Geïntegreerde metingen

Iedere zelfstandige proef begon met een vers profiel en native focus in het tweede venster. Elke bibliotheek- en commandoregelfase maakte een eigen verbinding, vulde het gastveld vijf keer, klikte eenmaal en koppelde los. Alle gemeten gastwaarden klopten.

| Proef | Fasen per profiel | Native focusverlies | Metingen zonder focus | Exacte tekst in tweede venster |
| --- | ---: | --- | ---: | ---: |
| Zonder Playwright, profiel 1 | 5 | 1, in de eerste fase | 469 van 524 | 4 van 5 fasen |
| Zonder Playwright, profiel 2 | 5 | 1, in de eerste fase | 524 van 526 | 5 van 5 fasen |
| Playwright-bibliotheek | 5 | 1, in de tweede fase | 18 van 27 | 5 van 5 fasen |
| `playwright-cli` | 5 | 1, in de eerste fase | 539 van 588 | 4 van 5 fasen |

Het Ruimte-venster en de gast kregen in deze vier proeven geen focus. De waarnemer zag geen wisseling van voorgrondapp op de vier momenten van verlies. De documentfocus viel in dezelfde metingen weg als de vensterfocus. Het tekstveld bleef in alle metingen het actieve element. Het venster werd na een verlies niet opnieuw gefocust. Het aantal metingen zonder focus telt daardoor ook tijd na het eerste verlies mee.

In een extra gemengde reeks van vijf controlefasen, vijf bibliotheekfasen en vijf commandoregelfasen traden beide focusverliezen op tijdens de controlefasen, met de debugger losgekoppeld. De eerste bibliotheekfase en de eerste commandoregelfase begonnen en eindigden met native focus. Tijdens een latere commandoregelfase keerde de focus één keer terug zonder dat de proef daar een opdracht voor gaf. Deze reeks had nog geen afzonderlijke waarnemer voor de voorgrondapp.

## Minimale Electron-controle

De minimale proef gebruikte twee lokale Electron-vensters met een lege pagina en een tekstveld. De Ruimte-client, browsergasten, machine en Playwright ontbraken.

| Varianten van acht seconden | Proefvensters met focusverlies | Waarneming |
| --- | ---: | --- |
| Zonder gesimuleerde invoer | 1 van 2 | Een andere app kwam op de voorgrond, 36 milliseconden vóór de native blur. |
| Met rechtstreekse tekstinvoer naar de renderer | 1 van 2 | Ook hier kwam een andere app op de voorgrond, 36 milliseconden vóór de native blur. Alle 300 aangeboden tekens kwamen in die ronde in het tekstveld aan. |

Geen van beide andere toepassingen werd door de proef geactiveerd. Dezelfde Electron-versie voorkomt dat een runtimeverschil deze vergelijking verklaart. Het paneel wijkt af van het gewone tweede venster in de oorspronkelijke [P10-herproef](integrated.md). Electron gebruikt op macOS een ander activatiepad voor een paneel. [Electron 45.8.2, native vensters op macOS](https://github.com/electron/electron/blob/v45.8.2/shell/browser/native_window_mac.mm#L402-L445)

## Grenzen en verificatie

De geïsoleerde proef toont aan dat Playwright en Ruimte niet nodig zijn om hetzelfde focussignaal te krijgen. De waarnemer verklaart de vier geïntegreerde verliezen zonder zichtbare wisseling van voorgrondapp niet. De kleine aantallen en ongelijke faseduren ondersteunen geen vergelijking van verliespercentages per programma. Fysieke invoer is niet gemeten. Rechtstreekse tekstaflevering aan de renderer kan doorgaan nadat de native focus wegvalt en bewijst dus geen behoud van invoerfocus.

De herhaalcode en de opgeschoonde meetregels staan in `/tmp/ruimte-focus.F3o8TVaR/`. De tijdelijke profielen en lokale verbindingsbewijzen zijn verwijderd.

De projectcontrole en 25 gerichte tests voor desktop en browserbediening slaagden met Bun 1.5.0. De eigen proefprocessen zijn gestopt. Er is niets gecommit of gepusht.
