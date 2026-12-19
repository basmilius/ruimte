# P8-eindcontrole in Ruimte Dev

## Opstelling

Op 19 december 2026 getest op macOS met Electron 45.8.2, Bun 1.4.4 en de Playwright-bibliotheek 1.66.0-alpha-2026-12-10. Bronstand `64ca8df7d` bevatte zowel de Playwright-verbinding als de Electron-koppeling. De proef draaide buiten de werkboom met een tijdelijk desktopprofiel, aparte machinegegevens en een eigen project met twee browserpagina’s op een lokale testserver. Broker en toegang via het lokale netwerk stonden uit. Er was geen algemeen debugluisterpunt en er is geen account gebruikt.

De proef gebruikte de gebouwde desktopclient met zijn eigen toepassingsherkomst. Via de ontwikkelserver krijgt de lokale verbinding geen desktoperkenning voor browserbediening. De gewone clientbouw strandde in de controle van opstartmodules omdat `page-control-transport.ts` in het opstartpakket terechtkomt. Voor de proef is die module uitsluitend in de tijdelijke kopie aan de lijst toegevoegd. Een proefaanroep vanuit de tijdelijke machine vroeg een eenmalig verbindingsbewijs aan bij het bestaande Playwright-eindpunt. De proef ging daarmee rechtstreeks naar de verbinding, via de geregistreerde desktopgast. De aanroep vanuit de agentgereedschappen valt buiten deze proef.

De proef stuurde muis- en toetsenbordgebeurtenissen naar de gebruikersinterface van Electron. Voor het gastmenu werd het contextmenu-evenement op de echte Electron-gast opgewekt. De desktop gaf het evenement via de bestaande brug door aan het menu.

## Uitkomsten

| Controle | Waarneming |
| --- | --- |
| Canvas en toestaan | Het vinkje stond uit vóór bevestiging. Een toetsenbordkeuze in het Engelse menu en een muiskeuze in het Nederlandse menu openden de waarschuwing met projectbereik, andere websites en behoud na herstart. Na bevestiging werd de toestemming zichtbaar. |
| Zijbalk en gast | De zijbalkrij van de losse browserweergave toonde de via haar gastmenu bevestigde toestand. In het Nederlands toonden canvas, zijbalkrij van de browsernode en gastmenu tijdens bediening dezelfde naam van de testagent. |
| Overzicht | Beide toegestane pagina’s verschenen in het Engelse overzicht. Het Nederlandse overzicht toonde zowel de actieve node als de gesloten weergave met opgeslagen toestemming. De gezamenlijke stop maakte het overzicht in beide talen leeg. |
| Intrekken tijdens bediening | Playwright vulde `café P8` in de echte gast. Uitschakelen via het Nederlandse gastmenu koppelde de debugger los en verbrak de Playwright-verbinding. Bij een tweede proef bewees een markering in de gast dat een opdracht al liep. De gezamenlijke stop toonde de status voor lopende intrekking, verbrak de verbinding en wees de wachtende opdracht af. |
| Herstart en herstel | Na herstart van desktop en machine kreeg dezelfde node opnieuw een geverifieerde binding en kon een verse Playwright-verbinding worden geopend. Na de gezamenlijke stop bevestigde de herstart van de machine een leeg overzicht, uitgeschakelde bediening op het canvas en een leeg vinkje in de zijbalk. Toen de verbinding wegviel, meldde het open overzicht dat de status onbevestigd was en schakelde het de gezamenlijke stop uit. Het overzicht herstelde vanzelf na terugkeer van de machine. |
| Focus | Playwright-invoer activeerde het Ruimte-venster op de achtergrond niet. Rechtstreeks stoppen via de werkbalk verloor vóór de wijziging de toetsenbordfocus. Na de wijziging stond de focus op de knop voor het bedieningsmenu met de bevestigde status uit. |

```text
toestemming bevestigd → toegestaan → in gebruik door testagent
paginaopdracht begonnen → gezamenlijke stop → intrekken in behandeling
verbinding verbroken → wachtende opdracht afgewezen → gastdebugger los
machine opnieuw gestart → overzicht leeg → geen actieve browserbinding
```

## Verificatie en open punten

- Zeven menutests en 44 gerichte tests voor opstartmodules, browserprotocol, desktopkoppeling, clienttransport en machinebediening zijn geslaagd. De typecontrole van de client en de opmaakcontrole van de twee gewijzigde clientbestanden zijn geslaagd.
- Fysieke muis- en toetsenbordinvoer op de voorgrond, focusoverdracht tussen twee actieve vensters en een schermafbeelding vergen nog visuele controle. De proef bevestigde gesimuleerde bediening, focus in het document en het ontbreken van vensteractivatie bij bediening op de achtergrond. De afbeeldingsopname van het achtergrondvenster gaf `UnknownVizError`.
- De Playwright-bibliotheek kon tekst invoeren en een opdracht starten. De locatorklik verliep in deze achtergrondopstelling na de ingestelde wachttijd en een afzonderlijke rechtermuisklik via Playwright kreeg een protocolweigering. De oorzaak is niet vastgesteld. Het commandoregelprogramma en de volledige muisroute vallen nog onder de integratieproef.
- De gewone clientbouw heeft nog een oplossing voor de controle van de opstartmodules nodig. De tijdelijke aanpassing is niet overgenomen in de werkboom.
- Electron, de machine, de ontwikkelserver, de lokale testpagina en de Playwright-processen van de proef zijn gestopt.
