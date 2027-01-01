import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { systemClock } from '@adecore/agents/coordination';
import type { BrowserStep } from '@ruimte/actions';
import type { LiveFrame } from '@ruimte/contracts';
import { isLiveFrame } from '../client-sinks.ts';
import { isLocalAddress } from '../visuals/local-address.ts';
import { BrowserRuns, type BrowserRunAnswer } from './browser-runs.ts';
import { FirefoxEngine } from './firefox/driver.ts';
import { findChrome, findFirefox } from './locate.ts';
import { systemBrowserRuns } from './system-seam.ts';
import { findWebkitHelper } from './webkit/helper.ts';

const FORM = `<!doctype html><title>Sign in</title><style>footer{position:fixed;bottom:0;left:0;right:0;height:60px;background:#eee}body{margin:0;padding:20px 20px 100px}
.narrow{display:none}@media(max-width:500px){.narrow{display:block}}</style>
<h1>Sign in</h1><p>Use your <b>work</b> account.</p>
<form action="/welcome"><label for="email">Email</label><input id="email" name="email" type="email" required>
<label>Password <input name="password" type="password"></label>
<label><input type="checkbox" name="stay"> Stay signed in</label>
<label>Plan <select name="plan"><option value="f">Free</option><option value="p">Paid</option></select></label>
<label>Start <input type="date" name="start"></label>
<button>Sign in</button></form>
<div id="host"></div><button id="later" style="margin-top:3000px">Far away</button><p class="narrow">Small screen</p>
<a href="/other" target="_blank">Open a window</a>
<footer>Footer</footer>
<script>customElements.define('x-card',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<button>In the shadow</button>'}});
document.getElementById('host').append(document.createElement('x-card'));
document.querySelector('button').addEventListener('click',(event)=>{window.trusted=event.isTrusted});console.error('A line of the page')</script>`;

const COVERED = `<!doctype html><title>Covered</title><button style="position:fixed;top:40px;left:40px">Buy</button><footer style="position:fixed;inset:0;background:#fffc">Cookies</footer>`;

/* A menu that opens right where the pointer went, and a button that says something else under it. */
const HOVER = `<!doctype html><title>Hover</title><style>body{margin:0}nav{position:relative;width:200px;height:40px}nav button{width:200px;height:40px}
nav .menu{display:none;position:absolute;top:0;left:0}nav:hover .menu{display:block}</style>
<nav><button>Products</button><button class="menu" onclick="document.title='Deleted'">Delete all</button></nav>
<button style="margin-top:80px" onmouseenter="this.textContent='Unfollow'" onclick="document.title='Unfollowed'">Follow</button>`;

const LONG = 'A name that goes on for much longer than a list has room for, '.repeat(2);
const FIELDS = `<!doctype html><title>Fields</title><h1>Nothing to focus</h1><input aria-label="Search" autofocus>
<input aria-label="Locked" value="fixed" readonly><input aria-label="Stubborn" value="kept" oninput="this.value='kept'"><input aria-label="Name" value="Ada">
<select aria-label="Plan"><option>Free</option><optgroup label="Gone" disabled><option>Old</option></optgroup></select>
<input aria-label="Shy" value="old" onfocus="this.blur()"><div contenteditable aria-label="Note"><p>Old note</p></div>
<select aria-label="Twice"><option value="1">One</option><option value="1">Uno</option></select><select aria-label="Fixed" onchange="this.selectedIndex=0"><option>First</option><option>Second</option></select>
<p>Row</p><p>Row</p><button onclick="document.title='First'">${LONG}one</button><button onclick="document.title='Second'">${LONG}two</button>
<div id="host"></div><script>const root=document.getElementById('host').attachShadow({mode:'open'});root.innerHTML='<input aria-label="Inside">';
document.addEventListener('keydown',(event)=>{window.keys=(window.keys??'')+event.composedPath()[0].ariaLabel+event.key})</script>`;

/* Elements without a box of their own around ones that have one, and around ones that are hidden. */
const BOXLESS = `<!doctype html><title>Boxless</title><div style="display:contents"><button>In a wrapper</button><p>Words in a wrapper</p>
<div style="display:none"><button>Not drawn</button></div><div style="visibility:hidden"><button>Not seen</button></div></div>
<div style="display:none"><div style="display:contents"><button>Under one not drawn</button></div></div>
<div style="display:contents;visibility:hidden">Hidden words<button>Hidden in a wrapper</button></div>
<x-frame><button>In a slot</button><button slot="nowhere">Without a slot</button></x-frame>
<x-button onclick="document.title='Pressed'">Text</x-button>
<button onclick="document.title='Saved'"><span style="display:contents">Save</span></button>
<script>const define=(name,html)=>customElements.define(name,class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML=html}});
define('x-frame','<section><slot></slot></section>');define('x-button','<button><slot></slot></button>')</script>`;

let home: string;
let site: ReturnType<typeof Bun.serve>;
let base: string;
/* Stands on a port of Ruimte, and hears whatever gets through to it. */
let closed: ReturnType<typeof Bun.serve>;
let reached: string[] = [];
let runs: BrowserRuns;
let mode: 'supervised' | 'full-access' = 'supervised';
/* `public.test` is this server on an address the tests call public, so nothing leaves the machine. */
let publicAddress: string | null = '::1';

function pageOf(request: Request): Response | Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const html = (body: string): Response => new Response(body, { headers: { 'content-type': 'text/html' } });
    switch (pathname) {
        case '/login':
            return html(FORM);
        case '/covered':
            return html(COVERED);
        case '/welcome':
            return html(
                `<!doctype html><title>Welcome</title><h1>Welcome ${searchParams.get('email')}</h1><p>${searchParams.get('plan')} ${searchParams.get('start')} ${searchParams.get('stay')}</p>`
            );
        case '/fields':
            return html(FIELDS);
        case '/boxless':
            return html(BOXLESS);
        case '/other':
            return html('<!doctype html><title>Other</title><h1>Other page</h1>');
        case '/hover':
            return html(HOVER);
        case '/empty':
            return new Response(null, { status: 204 });
        case '/download':
            return new Response('a,b', { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="a.csv"' } });
        case '/leaving':
            return html('<!doctype html><title>Leaving</title><script>setTimeout(()=>{location.href="/other"},700)</script>');
        case '/slow':
            return new Promise<Response>(() => undefined);
        case '/moving':
            return html(
                '<!doctype html><title>Moving</title><h1 id="n">0</h1><script>let n=0;setInterval(()=>{document.getElementById("n").textContent=++n},50)</script>'
            );
        case '/closed':
            return Response.redirect(`http://localhost:${closed.port}/redirect`);
        case '/out':
            return Response.redirect(`http://public.test:${site.port}/welcome?email=out`);
        case '/dialogs':
            return html(
                '<!doctype html><title>Dialogs</title><button onclick="alert(1);this.textContent=confirm(2)?\'yes\':\'no\'">Ask</button><input type="file" aria-label="File">'
            );
        default:
            return new Response('nothing', { status: 404 });
    }
}

/* Every browser here, each through the same tests. A Firefox that is not installed can be named, for a machine that should keep it out of its apps. */
const firefox = process.env.RUIMTE_TEST_FIREFOX ?? findFirefox();
const BROWSERS = [
    { browser: 'chrome', engine: 'ChromeEngine', path: findChrome() },
    { browser: 'firefox', engine: 'FirefoxEngine', path: firefox },
    { browser: 'webkit', engine: 'WebkitEngine', path: findWebkitHelper() }
] as const;

/* The processes of a browser on a profile under this folder, apart from the watchdog that names it too. */
function processesUnder(folder: string): string[] {
    const listing = Bun.spawnSync(['ps', '-axo', 'command=']).stdout.toString();
    return listing.split('\n').filter((line) => line.includes(`--user-data-dir=${folder}`) || line.includes(`--profile ${folder}`));
}

async function until(met: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !met(); i++) {
        await Bun.sleep(50);
    }
    expect(met()).toBe(true);
}

for (const { browser, engine, path } of BROWSERS) {
    describe.skipIf(path === null || process.platform === 'win32')(`browser_run in a real ${browser}`, () => {
        const run = (input: { url?: string; session?: string; browsers?: string[]; steps?: BrowserStep[] }): Promise<BrowserRunAnswer> =>
            runs.run('chat-1', {
                url: input.url ?? null,
                session: input.session ?? null,
                browsers: input.browsers ?? (input.session === undefined ? [browser] : null),
                steps: input.steps ?? []
            });

        beforeAll(() => {
            home = realpathSync(mkdtempSync(join(tmpdir(), 'browser-runs-')));
            site = Bun.serve({ port: 0, hostname: '::', fetch: pageOf });
            base = `http://127.0.0.1:${site.port}`;
            reached = [];
            closed = Bun.serve({
                port: 0,
                hostname: '::',
                fetch: (request) => {
                    reached.push(new URL(request.url).pathname);
                    return new Response('open');
                }
            });
            const system = systemBrowserRuns();
            runs = new BrowserRuns({
                home,
                seam: {
                    ...system,
                    engines: { ...system.engines, firefox: new FirefoxEngine(() => firefox) },
                    resolve: async (host) => (host === 'public.test' ? ['::1'] : []),
                    isLocal: (address) => address !== publicAddress && isLocalAddress(address, [])
                },
                clock: systemClock,
                enabled: () => true,
                deniedPorts: () => [closed.port!],
                modeOf: () => mode,
                describe: async () => ({ nodeTitle: 'Chat', projectId: null, projectName: null }),
                chats: { hold: () => undefined, release: () => undefined }
            });
        });

        // A test that fails leaves its session, and the next ones would run into the limit of two.
        afterEach(() => runs.endAll('gone'));

        afterAll(async () => {
            await runs.endAll('gone');
            await Promise.all([site.stop(true), closed.stop(true)]);
            rmSync(home, { recursive: true, force: true });
        });

        test('fills a form on two pages at once with trusted input, and ends without a trace', async () => {
            const answer = await run({
                url: `${base}/login`,
                browsers: [browser, `${browser}@390x844`],
                steps: [
                    { do: 'look' },
                    { do: 'fill', label: 'Email', value: 'a@b.co' },
                    { do: 'eval', script: 'getSelection().isCollapsed' },
                    { do: 'fill', label: 'Password', value: 'secret' },
                    { do: 'click', label: 'Stay signed in' },
                    { do: 'select', label: 'Plan', option: 'Paid' },
                    { do: 'fill', label: 'Start', value: '2026-12-30' },
                    { do: 'click', role: 'button', name: 'In the shadow' },
                    { do: 'click', role: 'button', name: 'Far away' },
                    { do: 'click', role: 'button', name: 'Sign in' },
                    { do: 'wait', text: 'Welcome a@b.co' },
                    { do: 'eval', script: 'document.querySelector("p").textContent' },
                    { do: 'shot' }
                ]
            });

            expect(answer.pages).toMatchObject([
                { id: browser, state: 'done', at: 13, note: 'Welcome' },
                { id: `${browser}@390x844`, state: 'done', at: 13, note: 'Welcome' }
            ]);
            expect(answer.results.filter(({ kind }) => kind === 'eval').map(({ text }) => text)).toEqual([
                'true',
                '"p 2026-12-30 on"',
                'true',
                '"p 2026-12-30 on"'
            ]);
            expect(answer.results.filter(({ kind }) => kind === 'error').map(({ text }) => text)).toEqual(['A line of the page', 'A line of the page']);
            expect(answer.looks[0]!.lines).toEqual([
                '{"role":"heading","name":"Sign in"}',
                'text\tUse your work account.',
                '{"role":"textbox","name":"Email"}\tvalue ""',
                '{"role":"textbox","name":"Password"}\tvalue ""',
                '{"role":"checkbox","name":"Stay signed in"}',
                '{"role":"combobox","name":"Plan"}\tvalue "Free"',
                '{"role":"textbox","name":"Start"}\tvalue ""',
                '{"role":"button","name":"Sign in"}',
                '{"role":"button","name":"In the shadow"}',
                '{"role":"button","name":"Far away"}',
                '{"role":"link","name":"Open a window"}',
                'text\tFooter'
            ]);
            expect(answer.looks[1]).toMatchObject({ pages: [`${browser}@390x844`], differsFrom: browser, lines: ['+ text\tSmall screen'] });
            expect(answer.shots.map(({ asked }) => asked)).toEqual([true, true]);
            expect(processesUnder(home).length).toBeGreaterThan(0);

            const closed = await run({ session: answer.session, steps: [{ do: 'close' }] });

            expect(closed.ended).toBe(true);
            expect(processesUnder(home)).toEqual([]);
            expect(readdirSync(join(home, 'browser-runs'))).toEqual([]);
        }, 40_000);

        test('says what is in the way of a click, and one page that fails leaves the other alone', async () => {
            const covered = await run({ url: `${base}/covered`, steps: [{ do: 'click', role: 'button', name: 'Buy' }] });

            expect(covered.pages[0]).toMatchObject({ state: 'failed', at: 1, code: 'covered', note: 'button "Buy" is covered by footer' });
            expect(covered.shots).toHaveLength(1);

            const next = await run({
                session: covered.session,
                url: `${base}/dialogs`,
                steps: [
                    { do: 'click', role: 'button', name: 'Ask' },
                    { do: 'wait', role: 'button', name: 'no' },
                    { do: 'click', label: 'File' }
                ]
            });

            expect(next.results.map(({ text }) => text)).toEqual(['alert "1" was accepted', 'confirm "2" was dismissed']);
            expect(next.pages[0]).toMatchObject({ state: 'failed', at: 3, code: 'no-uploads' });

            const history = await run({
                session: covered.session,
                url: `${base}/login`,
                steps: [
                    { do: 'click', role: 'link', name: 'Open a window' },
                    { do: 'wait', url: '/other' },
                    { do: 'back' },
                    { do: 'wait', label: 'Email' },
                    { do: 'reload' },
                    { do: 'close' }
                ]
            });

            expect(history.pages[0]).toMatchObject({ state: 'done', note: 'Sign in' });
        }, 60_000);

        test('says so when a field, a list or the focus did not take what a step asked', async () => {
            const { session } = await run({ url: `${base}/fields` });
            const after = async (...steps: BrowserStep[]) => {
                const { pages, results } = await run({ session, steps });
                return { ...pages[0]!, text: results.at(-1)?.text };
            };

            expect(await after({ do: 'fill', label: 'Locked', value: 'x' })).toMatchObject({ code: 'read-only' });
            expect(await after({ do: 'fill', label: 'Stubborn', value: '' })).toMatchObject({ code: 'not-filled' });
            expect(await after({ do: 'fill', label: 'Name', value: '' })).toMatchObject({ state: 'done' });
            expect(await after({ do: 'fill', label: 'Stubborn', value: 'new' })).toMatchObject({ code: 'not-filled' });
            expect(await after({ do: 'fill', label: 'Note', value: 'New note' }, { do: 'wait', text: 'New note', seconds: 1 })).toMatchObject({
                state: 'done'
            });
            expect(await after({ do: 'fill', label: 'Shy', value: 'new' })).toMatchObject({ code: 'no-focus' });
            expect(await after({ do: 'select', label: 'Plan', option: 'Old' })).toMatchObject({ code: 'no-option' });
            const second = 'document.querySelector("[aria-label=Twice]").selectedIndex';
            expect(await after({ do: 'select', label: 'Twice', option: 'Uno' }, { do: 'eval', script: second })).toMatchObject({ state: 'done', text: '1' });
            expect(await after({ do: 'select', label: 'Fixed', option: 'Second' })).toMatchObject({ code: 'not-selected' });
            expect(await after({ do: 'wait', text: 'Row', nth: 2 })).toMatchObject({ state: 'done' });
            expect(await after({ do: 'wait', text: 'Row', nth: 3, seconds: 1 })).toMatchObject({ code: 'timeout' });
            expect(await after({ do: 'press', key: 'Enter', role: 'heading' })).toMatchObject({ code: 'no-focus' });
            const inside = await after({ do: 'press', key: 'a', label: 'Inside' }, { do: 'eval', script: 'window.keys' });
            expect(inside).toMatchObject({ state: 'done', text: expect.stringMatching(/^"[^E]*Insidea"$/) });
        }, 60_000);

        test('looks again after pointing, and takes a button that names itself anew for the one it aimed at', async () => {
            const { session } = await run({ url: `${base}/hover` });
            const menu = await run({ session, steps: [{ do: 'click', role: 'button', name: 'Products' }] });
            expect(menu.pages[0]).toMatchObject({ state: 'failed', code: 'covered', note: 'button "Products" is covered by button "Delete all"' });

            const renamed = await run({
                session,
                steps: [{ do: 'click', role: 'button', name: 'Follow' }, { do: 'eval', script: 'document.title' }, { do: 'close' }]
            });
            expect(renamed.results.at(-1)!.text).toBe('"Unfollowed"');
        }, 60_000);

        test('says that an element is hidden and not that it is missing', async () => {
            const { session } = await run({ url: `${base}/login` });
            const codeOf = async (step: BrowserStep) => (await run({ session, steps: [step] })).pages[0]!.code;
            expect(await codeOf({ do: 'click', text: 'Small screen' })).toBe('hidden');
            expect(await codeOf({ do: 'click', text: 'Nowhere at all' })).toBe('not-found');
            await run({ session, steps: [{ do: 'close' }] });
        }, 60_000);

        test('an address that gives no page fails, and one the page replaces itself does not', async () => {
            const { session } = await run({ url: `${base}/login` });
            for (const path of ['/empty', '/download']) {
                const { pages, address } = await run({ session, steps: [{ do: 'go', url: `${base}${path}` }] });
                expect(pages[0]).toMatchObject({ state: 'failed', code: 'no-page' });
                expect(address).toBe(`${base}/login`);
            }
            const replaced = await run({
                session,
                url: `${base}/leaving`,
                steps: [{ do: 'go', url: `${base}/slow` }, { do: 'wait', url: '/other' }, { do: 'close' }]
            });
            expect(replaced).toMatchObject({ address: `${base}/other`, pages: [{ state: 'done' }] });
        }, 60_000);

        test('reads through an element without a box of its own, once, and past what is hidden', async () => {
            const { session, looks } = await run({ url: `${base}/boxless`, steps: [{ do: 'look' }] });
            expect(looks[0]!.lines.map((line) => line.replace(/^text\t/, ''))).toEqual([
                '{"role":"button","name":"In a wrapper"}',
                'Words in a wrapper',
                '{"role":"button","name":"In a slot"}',
                '{"role":"button","name":"Text"}',
                '{"role":"button","name":"Save"}'
            ]);
            for (const [step, title] of [
                [{ do: 'click', role: 'button', name: 'Text' }, 'Pressed'],
                [{ do: 'click', text: 'Save' }, 'Saved'],
                [{ do: 'click', text: 'Text' }, 'Pressed']
            ] as const) {
                expect((await run({ session, steps: [step] })).pages[0]).toMatchObject({ state: 'done', note: title });
            }
            await run({ session, steps: [{ do: 'close' }] });
        }, 60_000);

        test('finds every element by the locator an outline gave it, also one with a long name', async () => {
            const { session, looks } = await run({ url: `${base}/fields`, steps: [{ do: 'look' }] });
            const buttons = looks[0]!.lines
                .filter((line) => line.includes('"button"'))
                .map((line) => JSON.parse(line.split('\t')[0]!) as { role: string; name: string });
            const titles: (string | undefined)[] = [];
            for (const locator of buttons) {
                const { results } = await run({
                    session,
                    steps: [
                        { do: 'click', ...locator },
                        { do: 'eval', script: 'document.title' }
                    ]
                });
                titles.push(results.at(-1)?.text);
            }
            await run({ session, steps: [{ do: 'close' }] });

            expect(titles).toEqual(['"First"', '"Second"']);
        }, 60_000);

        test('reaches no public address before the person said yes, also through a redirect, and goes on after it', async () => {
            const going = run({ url: `${base}/out`, steps: [{ do: 'look' }] });
            await until(() => runs.status().approvals.length === 1);

            expect(runs.status().approvals[0]).toMatchObject({ host: `public.test:${site.port}`, nodeTitle: 'Chat' });
            runs.answerApproval(runs.status().approvals[0]!.requestId, true);

            const answer = await going;
            expect(answer.pages[0]).toMatchObject({ state: 'done', note: 'Welcome' });
            await run({ session: answer.session, steps: [{ do: 'close' }] });

            const refused = run({ url: `${base}/out` });
            await until(() => runs.status().approvals.length === 1);
            runs.answerApproval(runs.status().approvals[0]!.requestId, false);
            const no = await refused;

            expect(no.pages[0]).toMatchObject({ state: 'failed', code: 'declined', at: 0 });

            // The proxy behind it holds what the browser hands to nobody, such as a socket.
            const socket = await run({
                session: no.session,
                url: `${base}/login`,
                steps: [
                    {
                        do: 'eval',
                        script: `new Promise((done) => { const socket = new WebSocket('ws://public.test:${site.port}/'); socket.onerror = () => done('refused'); socket.onopen = () => done('open'); })`
                    },
                    { do: 'close' }
                ]
            });

            expect(socket.results.find(({ kind }) => kind === 'eval')?.text).toBe('"refused"');
        }, 60_000);

        test('opens no port of Ruimte, in Full access either, whatever of a page asks for it', async () => {
            mode = 'full-access';
            publicAddress = null;
            const answer = await run({ url: `http://localhost:${closed.port}/` });
            const redirected = await run({ session: answer.session, url: `${base}/closed` });
            const asking = `Promise.all(['localhost', '127.0.0.1', '[::1]'].flatMap((host) => {
                const at = '//' + host + ':${closed.port}/';
                const socket = new Promise((done) => { const it = new WebSocket('ws:' + at + 'socket'); it.onerror = done; it.onopen = done; });
                const image = new Promise((done) => { const it = new Image(); it.onerror = done; it.onload = done; it.src = 'http:' + at + 'image'; });
                return [socket, image, ...['http:' + at + 'fetch', '/closed'].map((url) => fetch(url, { mode: 'no-cors' }).catch(() => undefined))];
            })).then(() => 'asked')`;
            const page = await run({ session: answer.session, url: `${base}/other`, steps: [{ do: 'eval', script: asking }] });
            mode = 'supervised';
            publicAddress = '::1';

            expect(answer.pages[0]).toMatchObject({ state: 'failed', code: 'ruimte-port' });
            expect(redirected.pages[0]).toMatchObject({ state: 'failed' });
            expect(page.results.at(-1)?.text).toBe('"asked"');
            expect(reached).toEqual([]);
        }, 30_000);

        test('films a page only while somebody watches, and a stop ends it within a second', async () => {
            const { session } = await run({ url: `${base}/moving`, browsers: [browser, `${browser}@390x844`] });
            const frames: LiveFrame[] = [];
            runs.films.subscribe('client-1', (event) => {
                if (isLiveFrame(event)) {
                    frames.push(event);
                }
            });
            await runs.watch('client-1', { watchId: 'w1', sessionId: session, page: `${browser}@390x844`, width: 320 });
            await until(() => frames.length >= 5);

            expect(frames[0]!.payload).toMatchObject({ watchId: 'w1', width: 320 });

            runs.films.unwatch('client-1', 'w1');
            const seen = frames.length;
            await run({ session, steps: [{ do: 'wait', seconds: 0.5 }] });
            expect(frames.length).toBe(seen);

            const began = performance.now();
            await runs.control(session, 'stop');
            expect(performance.now() - began).toBeLessThan(1_000);
            expect(processesUnder(join(home, 'browser-runs', session))).toEqual([]);
        }, 30_000);

        test('leaves no browser and no profile behind a daemon that was killed', async () => {
            const folder = realpathSync(mkdtempSync(join(tmpdir(), 'browser-runs-killed-')));
            const profile = join(folder, 'one');
            const script = `
            import { ${engine} } from ${JSON.stringify(join(import.meta.dir, browser, 'driver.ts'))};
            await new ${engine}(() => ${JSON.stringify(path)}).launch({ profile: ${JSON.stringify(profile)}, network: { closedPorts: [] }, crashed: () => undefined, signal: new AbortController().signal });
            console.log('up');
            setInterval(() => undefined, 1000);`;
            const daemon = Bun.spawn([process.execPath, '--conditions=source', '-e', script], { stdout: 'pipe', stderr: 'inherit', cwd: import.meta.dir });
            await daemon.stdout.getReader().read();
            expect(processesUnder(profile).length).toBeGreaterThan(0);

            daemon.kill('SIGKILL');
            await until(() => processesUnder(profile).length === 0 && readdirSync(folder).length === 0);
            rmSync(folder, { recursive: true, force: true });
        }, 30_000);
    });
}
