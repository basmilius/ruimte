# P11 · Agentbediening op machinepagina’s

Machinepagina’s blijven geblokkeerd voor agentbediening. In acht meetrondes op macOS met Apple silicon en Chrome 159.0.8154.108 wachtte gebruikersinvoer op dezelfde pagina tot de lopende opdracht klaar was. Zolang die opdracht liep, stuurde Ruimte geen beeldbevestigingen. Beide versies van Bun gedroegen zich op deze punten hetzelfde.

## Opstelling

De proef draaide op werkboomstand `954a5beb7`. Bun 1.4.5 (`a7733435c`) stond in een tijdelijke installatie. Voor de vergelijking is `/tmp/bun15/bin/bun` gebruikt. Iedere ronde begon met een nieuw tijdelijk browserprofiel en twee eigen pagina’s op een tijdelijke poort op het lokale adres. `BrowserManager.withBun` maakte de bestaande `BrowserSession` en `Bun.WebView` aan. Het meetprogramma plaatste de lange opdracht via die sessie in `enqueuePage`. Gewone invoer, navigatie, afbeeldingen en streaming liepen via de bestaande methoden van Ruimte.

De lange opdracht wachtte asynchroon op een antwoord van de proefsite. De site markeerde de ontvangst van het verzoek als begintijd. Na ongeveer 250 milliseconden zette het meetprogramma een lokale intrekmarkering. Na ongeveer 1.500 milliseconden gaf de proefsite antwoord. De zelfgemaakte markering toetst de wachtrij. Intrekken via een echte machinebinding bleef onbereikbaar. Tijdens de proef gebruikte Chrome zijn ingebouwde debugpijp en draaide er geen algemene debugpoort.

## Metingen

Tijden zijn milliseconden na ontvangst van het lange verzoek. De tabel geeft minima en maxima over de herhalingen. Bij beeldbevestiging is het moment gemeten waarop Ruimte de bevestiging naar de browser stuurt.

| Bun | Beeldschaal | Rondes | Lange opdracht afgerond | Gebruikersinvoer afgerond | Eerste beeldbevestiging | Eerste beeld geleverd tijdens of na de opdracht | Afbeelding van tweede pagina |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.4.5 | 1 | 1 | 1.503 | 1.505 | 1.544 | 0 | 9 |
| 1.4.5 | 2 | 3 | 1.502 tot 1.504 | 1.503 tot 1.506 | 1.503 tot 1.577 | 1.566 tot 1.648 | 13 tot 30 |
| 1.5.0 | 1 | 1 | 1.506 | 1.507 | 1.538 | 14 | 34 |
| 1.5.0 | 2 | 3 | 1.503 | 1.504 | 1.534 tot 1.569 | 1.597 tot 1.615 | 19 tot 41 |

- Op beeldschaal 1 leverde de bestaande stream drie beelden per ronde vóór de site de opdracht vrijgaf. Op beeldschaal 2 leverde hij er nul. In alle rondes kwamen framegebeurtenissen binnen vóór vrijgave. Het bevestigen stond achter de lange opdracht. Bij dubbele schaal wachtte de afbeelding voor de stream daar eveneens op.
- Een gelijktijdige losse opname van de bediende pagina was na 1.534 tot 1.577 milliseconden klaar. De tweede pagina reageerde ondertussen binnen 9 tot 41 milliseconden.
- De lopende opdracht gaf in alle acht rondes alsnog haar browserresultaat terug na de lokale intrekmarkering. De wachtende proefopdracht kreeg pas daarna een beurt en sloeg haar bijwerking over omdat het meetprogramma de markering controleerde. Dit toont de plaats waar een wachtende opdracht kan worden tegengehouden. Het bewijst geen annulering van een lopende browseropdracht of onderbreking van een beeldoverdracht.

## Acceptatiematrix

| Onderdeel | Uitkomst |
| --- | --- |
| Gewone gebruikersbediening | Op beide versies slaagden klikken via aanwijzerinvoer, tekst met accenten, scrollen, een afbeelding en navigatie binnen dezelfde herkomst. De documentmarkering bleef tijdens bediening behouden. De andere pagina hield haar eigen invoerveld en klikteller. De gewone acties terug en vooruit strandden op ontbrekende `Bun.WebView`-methoden. |
| Toestemming, gegevens en geweigerde routes | De negatieve test weigert inschakelen voor een eigenaar op afstand en voor een geverifieerde desktopverbinding zonder geregistreerde gast. Er ontstaat geen toestemming of reservering. Staat, navigatie, tekst en beeld vallen ook niet terug op de machinepagina of een gewone paginamelding. Aanvullende gerichte tests dekken agents buiten het project, externe aanroepers, verwijzingen en context met nagebootste pagina’s. De Engelse en Nederlandse browsermenu’s tonen de reden en sturen geen toestemmingsverzoek. |
| Beide Playwright-programma’s, bestaande aanmelding en opslag | Een machinepagina krijgt geen verbinding. Het aantal aangeboden pagina’s, behoud van aanmelding en concept tijdens verbinden, navigatie naar een tweede herkomst, grenzen voor interne bestemmingen, gedeelde websiteopslag en gebeurtenissen vanuit de machinepagina zijn daarom niet als geïntegreerde succesroute gemeten. De proeven van P10 gelden voor Electron. |
| Intrekken en veranderende omstandigheden | De wachtrijmeting dekt een lopende en een wachtende proefopdracht. De gerichte desktop- en eindpunttests dekken onder andere het vervallen van een ongebruikt bewijs, het intrekken van wachtende opdrachten en het weigeren van late antwoorden. Verbindingsopbouw, beeldoverdracht tijdens intrekken, opnieuw inschakelen, wisseling van houder of route, gewijzigd delen, netwerkverlies, verwijderen en herstart konden voor de geblokkeerde machinebinding niet worden doorlopen. |
| Gelijktijdigheid en integratie | Beide echte machinepagina’s draaiden tegelijk en de tweede pagina bleef beelden leveren. Twee agents op dezelfde of verschillende machinepagina’s, echte gesprekken, terminalagents, achtergrondagents, fysieke invoer, geheugengebruik en achtergebleven machinereserveringen zijn niet in een vrijgegeven machinevariant gemeten. |

## Verificatie

- Bun 1.4.5 gaf 13.359 geslaagde tests, twee overgeslagen en nul fouten in de volledige gewone testsuite. Daarnaast slaagden 76 gerichte tests, negen gebruikersinterfacetests en drie integratietests voor het Playwright-eindpunt.
- `bun run check` slaagde op Bun 1.5.0. Op Bun 1.4.5 stopte dezelfde opdracht bij de typecontrole op drie moduledeclaraties buiten browserbediening, voor `test-runtime.js`, `server-runtime.js` en `design/SKILL.md`. De losse lintopdracht viel op die versie terug in het eigen script en is gestopt. `git diff --check` slaagde.
- De proef heeft geen Ruimte-profiel, accountgegevens of verbindingsbewijs nodig. Tijdelijke profielen en eigen proefprocessen zijn opgeruimd.

## Onafhankelijk herhalen

Draai dit vanaf de hoofdmap van de werkboom met geïnstalleerde projectafhankelijkheden en Chrome. Gebruik op een andere architectuur het bijbehorende Bun-pakket. Staat Bun 1.5.0 elders, geef het uitvoerbare bestand door als `P11_BUN_15`.

```sh
(
    set -eu
    p11_dir=$(mktemp -d /tmp/ruimte-p11-repeat.XXXXXX)
    trap 'rm -rf "$p11_dir"' EXIT
    npm install --prefix "$p11_dir" --no-audit --no-fund @oven/bun-darwin-aarch64@1.4.5
    p11_bun="$p11_dir/node_modules/@oven/bun-darwin-aarch64/bin/bun"
    awk '/^```javascript$/ { probe = 1; next } probe && /^```$/ { exit } probe' \
        packages/browser-control/testing/transcripts/machine.md > "$p11_dir/probe.mjs"
    for p11_runtime in "$p11_bun" "${P11_BUN_15:-/tmp/bun15/bin/bun}"; do
        [ -x "$p11_runtime" ] || continue
        "$p11_runtime" --version
        for p11_scale in 1 2 2 2; do
            "$p11_runtime" "$p11_dir/probe.mjs" "$p11_scale"
        done
    done
    "$p11_bun" test --conditions=source apps/server/src/browser apps/server/src/handlers/browser.test.ts \
        apps/server/src/tools/browser-tools.test.ts packages/browser-control/src \
        apps/client/src/browser/control-state.test.ts apps/client/src/browser/page-control-transport.test.ts
    "$p11_bun" --config=dom.bunfig.toml test --conditions=source apps/client/src/browser/browser-control.dom.test.tsx
    "$p11_bun" --config=integration.bunfig.toml test --conditions=source apps/server/src/browser/playwright-endpoint.integration.test.ts
)
```

Het meetprogramma geeft één regel met meetwaarden per ronde. Zoek naar nul bij `acksDuring`, invoer na `releasedAt` en bij beeldschaal 2 nul bij `framesDuring`. Een regel bevat timing, beeldgrootte en status, zonder netwerkadressen of pagina-inhoud.

```javascript
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { BrowserManager } = await import(process.cwd() + '/apps/server/src/browser/manager.ts');
const home = mkdtempSync(join(tmpdir(), 'ruimte-p11-profile-'));
let started;
let release;
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/hold') {
            started();
            await new Promise((resolve) => { release = resolve; });
            return new Response('done');
        }
        if (path === '/favicon.ico') {
            return new Response(null, { status: 404 });
        }
        return new Response(`<!doctype html><title>P11 ${path}</title>
            <textarea autofocus></textarea><button onclick="window.clicked++">Probe</button>
            <div style="height:3000px"></div><script>
            window.clicked = 0;
            window.marker = Math.random();
            setInterval(() => { document.body.style.backgroundColor = 'rgb(' + (Date.now() % 255) + ', 240, 230)'; }, 40);
            </script>`, { headers: { 'content-type': 'text/html' } });
    }
});
const manager = BrowserManager.withBun(home);
const frames = [];
manager.subscribe('alpha', (event) => {
    if (event.event === 'browser.frame') {
        frames.push(performance.now());
    }
});

try {
    const opened = await manager.open('a', 'alpha', new URL('/a', server.url).href, 640, 480, 'events', Number(process.argv[2] ?? 2));
    await manager.open('b', 'beta', new URL('/b', server.url).href, 640, 480);
    assert.equal(opened.title, 'P11 /a');
    // These are TypeScript-private properties on the existing sessions, used only in the probe.
    const [pageA, pageB] = manager.sessions.values();
    const evaluate = (session, expression) => session.enqueuePage(() => session.page.evaluate(expression));
    const marker = await evaluate(pageA, 'window.marker');
    const before = await manager.capture('a');
    assert.equal(Buffer.from(before).subarray(1, 4).toString(), 'PNG');
    await manager.input('a', 'alpha', { kind: 'text', text: 'één' });
    const point = await evaluate(pageA, '(() => { const rect = document.querySelector("button").getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; })()');
    for (const phase of ['down', 'up']) {
        await manager.input('a', 'alpha', { kind: 'pointer', phase, button: 'left', buttons: phase === 'down' ? 1 : 0, ...point });
    }
    await manager.input('a', 'alpha', { kind: 'wheel', x: 200, y: 200, deltaX: 0, deltaY: 400 });
    await Bun.sleep(200);
    assert.equal(await evaluate(pageA, 'document.querySelector("textarea").value'), 'één');
    assert.equal(await evaluate(pageA, 'window.clicked'), 1);
    assert.ok(await evaluate(pageA, 'scrollY') > 0);
    assert.equal(await evaluate(pageA, 'window.marker'), marker);
    assert.equal(await evaluate(pageB, 'document.querySelector("textarea").value'), '');
    assert.equal(await evaluate(pageB, 'window.clicked'), 0);

    const acknowledgments = [];
    const arrived = [];
    const raw = pageA.page.cdp.bind(pageA.page);
    pageA.page.cdp = (method, params) => {
        if (method === 'Page.screencastFrameAck') {
            acknowledgments.push(performance.now());
        }
        return raw(method, params);
    };
    pageA.page.addEventListener('Page.screencastFrame', () => arrived.push(performance.now()));
    await Bun.sleep(150);
    let revoked = false;
    let effect = false;
    const began = new Promise((resolve) => { started = resolve; });
    const running = pageA.enqueuePage(() => pageA.page.cdp('Runtime.evaluate', {
        expression: 'fetch("/hold").then(response => response.text())',
        awaitPromise: true,
        returnByValue: true
    }));
    await began;
    const zero = performance.now();
    const waiting = pageA.enqueuePage(() => { effect = !revoked; return Promise.resolve(); });
    const input = manager.input('a', 'alpha', { kind: 'text', text: ' à' }).then(() => performance.now());
    const picture = manager.capture('a').then(() => performance.now());
    const other = manager.capture('b').then(() => performance.now());
    await Bun.sleep(250);
    revoked = true;
    const revokedAt = performance.now();
    await Bun.sleep(1250);
    const releasedAt = performance.now();
    release();
    const late = await running;
    const settledAt = performance.now();
    await waiting;
    const [inputAt, pictureAt, otherAt] = await Promise.all([input, picture, other]);
    assert.equal(late.result.value, 'done');
    assert.equal(effect, false);
    assert.equal(await evaluate(pageA, 'document.querySelector("textarea").value'), 'één à');

    const first = (times) => {
        const time = times.find((value) => value >= zero);
        return time === undefined ? null : Math.round(time - zero);
    };
    await manager.navigate('a', 'alpha', new URL('/next', server.url).href);
    assert.equal(await evaluate(pageA, 'location.pathname'), '/next');
    const history = {};
    for (const command of ['back', 'forward']) {
        try {
            await manager.command('a', 'alpha', command);
            history[command] = await evaluate(pageA, 'location.pathname');
        } catch (error) {
            history[command] = error.message;
        }
    }
    console.log(JSON.stringify({
        bun: Bun.version, history, scale: Number(process.argv[2] ?? 2), pngBytes: before.length,
        revokedAt: first([revokedAt]), releasedAt: first([releasedAt]), settledAt: first([settledAt]),
        inputAt: first([inputAt]), pictureAt: first([pictureAt]), otherAt: first([otherAt]),
        frameArrivedAt: first(arrived), firstAckAt: first(acknowledgments), firstPublishedAt: first(frames),
        acksDuring: acknowledgments.filter((time) => time >= zero && time < releasedAt).length,
        framesDuring: frames.filter((time) => time >= zero && time < releasedAt).length,
        lateResultAfterLocalFlag: settledAt > revokedAt, queuedEffect: effect,
        debugPortFile: existsSync(join(home, 'browser', 'DevToolsActivePort'))
    }));
} finally {
    release?.();
    manager.closeAll();
    server.stop(true);
    rmSync(home, { recursive: true, force: true });
}
```
