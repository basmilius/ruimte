import { describe, expect, test } from 'bun:test';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ComputerAppGrants } from '@ruimte/contracts';
import type { LiveEvent } from '../client-sinks.ts';
import { codeOf } from '../fs/test-boundary.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { turnOver } from '../testing/settle.ts';
import type { SessionEvent } from '../wire.ts';
import { APPROVAL_WAIT_MS, CARD_MS } from './approvals.ts';
import { chatInfo, computerSetup, FakeHelper, SHELL_APP, terminalStatus, TEXT_EDIT, until, type ComputerSetup } from './computer-test-helpers.ts';
import { agentWords, findInstalledApp, resolveApp, SESSION_POLL_MS } from './computer-use.ts';
import { APP_IDLE_MS } from './lanes.ts';
import { ComputerUseStore } from './store.ts';

const appsFolder = tempHomes('ruimte-apps-');

// How long a call held by the person waits before it asks the helper again.
const HOLD_MS = 500;

describe('computer use', () => {
    test('refuses every call while it is off, and never starts the helper for one', async () => {
        const { computer, helper, launches } = await computerSetup({ enabled: false });
        helper.running = false;
        expect(await codeOf(computer.apps('chat-1'))).toBe('computer-use-off');
        expect(await codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}))).toBe('computer-use-off');
        expect(launches).toEqual([]);
        expect(helper.requests).toEqual([]);
    });

    test('starts the helper once it is turned on', async () => {
        const { computer, helper, launches, status } = await computerSetup({ enabled: false });
        helper.running = false;
        await computer.setEnabled(true, 'nl');
        expect(launches).toEqual(['/Applications/Ruimte Computer Use.app']);
        expect(status()).toMatchObject({ enabled: true, running: true, accessibility: true, screenRecording: true });
    });

    test('writes the overlay in the language it was turned on in, and in one a client switched to only while it is on', async () => {
        const { computer, home } = await computerSetup({ enabled: false });
        const overlay = async (): Promise<{ menuTitle: string }> => JSON.parse(await readFile(join(home, 'computer-use', 'overlay.json'), 'utf8'));
        await computer.setEnabled(true, 'nl-NL');

        expect(await overlay()).toMatchObject({ menuTitle: 'Ruimte bedient deze Mac', language: 'nl' });

        await computer.setLanguage('en');
        expect((await overlay()).menuTitle).toBe('Ruimte is using this Mac');
        await computer.setEnabled(false, undefined);
        await computer.setLanguage('nl');
        expect((await overlay()).menuTitle).toBe('Ruimte is using this Mac');
    });

    test('turning it off quits the helper and takes every card down', async () => {
        const { computer, helper, status } = await computerSetup();
        const call = codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}));
        await until(() => computer.pendingApprovals().length === 1);
        await computer.setEnabled(false, undefined);
        expect(await call).toBe('declined');
        expect(computer.pendingApprovals()).toEqual([]);
        expect(helper.running).toBe(false);
        expect(status()).toMatchObject({ enabled: false, running: false });
    });

    test('lists apps without asking anybody, with how the caller stands with each', async () => {
        const { computer } = await computerSetup();
        const { apps } = await computer.apps('chat-1');
        expect(apps.map(({ app, access }) => [app.name, access])).toEqual([
            ['TextEdit', 'ask'],
            ['Shells', 'terminal']
        ]);
        expect(computer.pendingApprovals()).toEqual([]);
    });

    test('refuses a missing grant before it names an app, and names every grant that is missing', async () => {
        const { computer, helper } = await computerSetup();
        helper.screenRecording = false;
        const refusal = await computer.operate('chat-1', 'state', 'TextEdit', {}).catch((error: unknown) => error as { code: string; message: string });
        expect(refusal).toMatchObject({ code: 'not-granted' });
        expect((refusal as { message: string }).message).toContain('the Screen Recording permission');
        helper.accessibility = false;
        expect(((await computer.apps('chat-1').catch((error: unknown) => error)) as { message: string }).message).toContain(
            'the Accessibility and Screen Recording permissions'
        );
        expect(computer.pendingApprovals()).toEqual([]);
    });

    test('is usable, and told to agents, only while it is on and both grants are there', async () => {
        const { computer, helper } = await computerSetup({ enabled: false });
        expect(computer.usable).toBe(false);
        helper.screenRecording = false;
        await computer.setEnabled(true, 'en');
        expect(computer.usable).toBe(false);
        helper.screenRecording = true;
        await computer.refreshStatus();
        expect(computer.usable).toBe(true);
        await computer.setEnabled(false, undefined);
        expect(computer.usable).toBe(false);
    });
});

describe('the approval of an app', () => {
    test('holds the call for a bounded time, then says the card is up', async () => {
        const { computer, timers } = await computerSetup();
        const events: SessionEvent[] = [];
        computer.subscribe('client-1', (event) => events.push(event));
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        const [card] = computer.pendingApprovals();
        expect(card).toMatchObject({
            nodeId: 'chat-1',
            surface: 'chat',
            nodeTitle: 'Node chat-1',
            projectName: 'Ruimte',
            app: { name: 'TextEdit', bundleId: TEXT_EDIT.bundleId },
            command: 'state',
            expiresAt: card!.createdAt + CARD_MS
        });
        expect(events.filter((event) => event.event === 'computer.approvals').at(-1)).toEqual({ event: 'computer.approvals', payload: { approvals: [card!] } });
        timers.advance(APPROVAL_WAIT_MS);
        expect(await codeOf(call)).toBe('awaiting-approval');
        // The card stays for the person after the call gave up.
        expect(computer.pendingApprovals()).toHaveLength(1);
    });

    test('a second call joins the card that stands instead of raising another', async () => {
        const { computer, timers } = await computerSetup();
        const first = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        timers.advance(APPROVAL_WAIT_MS);
        await codeOf(first);
        const second = computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        await until(() => computer.pendingApprovals()[0]!.expiresAt === timers.now + CARD_MS);
        expect(computer.pendingApprovals()).toHaveLength(1);
        timers.advance(APPROVAL_WAIT_MS);
        await codeOf(second);
    });

    test('"this time" lets the waiting call through and holds for that run of the chat only', async () => {
        const { computer, helper, runs } = await computerSetup();
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        expect(await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once')).toBe(true);
        expect((await call).tree).toHaveLength(2);
        // The helper was told the pid a person let in, never the name the agent typed.
        expect(helper.acted.at(-1)).toMatchObject({ command: 'state', app: '501' });
        await computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        expect(helper.acted.at(-1)).toMatchObject({ command: 'click', element: 1 });

        // The same chat after its conversation started over, and another agent once the Mac is its, are asked again.
        runs.set('chat-1', 'chat:fresh');
        const again = codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}));
        await until(() => computer.pendingApprovals().length === 1);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'deny');
        expect(await again).toBe('declined');
        computer.turnEnded('chat-1', 'done');
        const other = codeOf(computer.operate('term-1', 'state', 'TextEdit', {}));
        await until(() => computer.pendingApprovals().length === 1);
        expect(computer.pendingApprovals()[0]!.surface).toBe('terminal');
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'deny');
        expect(await other).toBe('declined');
    });

    test('"always" holds for every agent and survives a restart', async () => {
        const first = await computerSetup();
        const call = first.computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => first.computer.pendingApprovals().length === 1);
        await first.computer.answer(first.computer.pendingApprovals()[0]!.requestId, 'always');
        await call;
        const grants = JSON.parse(await readFile(join(first.home, 'computer-use', 'grants.json'), 'utf8'));
        expect(grants.always).toEqual([{ bundleId: TEXT_EDIT.bundleId, name: 'TextEdit', at: first.timers.now }]);

        const restarted = await computerSetup({ home: first.home, enabled: false });
        expect(restarted.computer.enabled).toBe(true);
        await restarted.computer.operate('term-1', 'state', 'TextEdit', {});
        expect(restarted.computer.pendingApprovals()).toEqual([]);
        expect((await restarted.computer.apps('term-1')).apps[0]!.access).toBe('always');
    });

    test('a no reaches the agent once, on the call after it when none was waiting', async () => {
        const { computer, timers } = await computerSetup();
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        timers.advance(APPROVAL_WAIT_MS);
        expect(await codeOf(call)).toBe('awaiting-approval');
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'deny');
        expect(await codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}))).toBe('declined');
        // Asking after that is a new question, with a card of its own.
        const asked = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        timers.advance(APPROVAL_WAIT_MS);
        await codeOf(asked);
    });

    test('a card nobody answers goes when its time is up, and a late answer is refused', async () => {
        const { computer, timers } = await computerSetup();
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        const { requestId } = computer.pendingApprovals()[0]!;
        timers.advance(APPROVAL_WAIT_MS);
        await codeOf(call);
        timers.advance(CARD_MS);
        expect(computer.pendingApprovals()).toEqual([]);
        expect(await computer.answer(requestId, 'once')).toBe(false);
    });

    test('a card of a chat or terminal that stopped running is dropped', async () => {
        const { computer, runs, timers } = await computerSetup();
        const call = computer.operate('term-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        runs.delete('term-1');
        expect(computer.pendingApprovals()).toEqual([]);
        timers.advance(APPROVAL_WAIT_MS);
        await codeOf(call);
    });
});

/* Raises the card for TextEdit and answers it for this time; the call it held goes through. */
async function allowOnce(computer: ComputerSetup['computer'], nodeId: string): Promise<void> {
    const call = computer.operate(nodeId, 'state', 'TextEdit', {});
    await until(() => computer.pendingApprovals().length === 1);
    await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
    await call;
}

/* Whether the node is asked again: a card goes up, which the test then lets expire unanswered. */
async function asksAgain(setup: ComputerSetup, nodeId: string): Promise<boolean> {
    const acted = setup.helper.acted.length;
    const call = codeOf(setup.computer.operate(nodeId, 'click', 'TextEdit', { element: 1 }));
    await until(() => setup.computer.pendingApprovals().length > 0 || setup.helper.acted.length > acted);
    const asked = setup.computer.pendingApprovals().length > 0;
    setup.timers.advance(APPROVAL_WAIT_MS);
    await call;
    for (const card of setup.computer.pendingApprovals()) {
        await setup.computer.answer(card.requestId, 'deny');
    }
    // The no of that answer reaches the agent on its next call; take it here so the test starts clean.
    if (asked) {
        await codeOf(setup.computer.operate(nodeId, 'click', 'TextEdit', { element: 1 }));
    }
    return asked;
}

describe('"this time"', () => {
    test('lasts until the turn of a chat ends', async () => {
        const setup = await computerSetup();
        setup.computer.observe(chatInfo('chat-1', 'running'));
        await allowOnce(setup.computer, 'chat-1');
        expect(await asksAgain(setup, 'chat-1')).toBe(false);
        setup.computer.turnEnded('chat-1', 'done');
        expect(await asksAgain(setup, 'chat-1')).toBe(true);
    });

    test('lasts while a terminal agent waits on the person, and ends when it goes idle', async () => {
        const setup = await computerSetup();
        setup.computer.observe(terminalStatus('term-1', 'running'));
        await allowOnce(setup.computer, 'term-1');
        setup.computer.observe(terminalStatus('term-1', 'needs-you'));
        setup.computer.observe(terminalStatus('term-1', 'running'));
        expect(await asksAgain(setup, 'term-1')).toBe(false);
        setup.computer.observe(terminalStatus('term-1', 'idle'));
        expect(await asksAgain(setup, 'term-1')).toBe(true);
    });

    test('given between turns lasts through the next one', async () => {
        const setup = await computerSetup();
        setup.computer.observe(chatInfo('chat-1', 'running'));
        setup.computer.observe(chatInfo('chat-1', 'idle'));
        await allowOnce(setup.computer, 'chat-1');
        setup.computer.observe(chatInfo('chat-1', 'idle'));
        setup.computer.observe(chatInfo('chat-1', 'running'));
        expect(await asksAgain(setup, 'chat-1')).toBe(false);
        setup.computer.observe(chatInfo('chat-1', 'idle'));
        expect(await asksAgain(setup, 'chat-1')).toBe(true);
    });

    test('goes when computer use is turned off', async () => {
        const setup = await computerSetup();
        await allowOnce(setup.computer, 'chat-1');
        await setup.computer.setEnabled(false, undefined);
        await setup.computer.setEnabled(true, 'en');
        expect(await asksAgain(setup, 'chat-1')).toBe(true);
    });
});

describe('a card whose agent is gone', () => {
    test('goes at once when a terminal agent exits or a node closes', async () => {
        const { computer } = await computerSetup();
        const published: number[] = [];
        computer.subscribe('client-1', (event) => {
            if (event.event === 'computer.approvals') {
                published.push(event.payload.approvals.length);
            }
        });
        const terminal = codeOf(computer.operate('term-1', 'state', 'TextEdit', {}));
        await until(() => computer.pendingApprovals().length === 1);
        computer.observe(terminalStatus('term-1', 'exited'));
        expect(await terminal).toBe('declined');
        expect(published.at(-1)).toBe(0);

        const chat = codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}));
        await until(() => computer.pendingApprovals().length === 1);
        computer.nodeClosed('chat-1');
        expect(await chat).toBe('declined');
        expect(published.at(-1)).toBe(0);
    });
});

describe('a terminal', () => {
    test('is refused even with an approval for always, and remembered after it was seen', async () => {
        const initial = await computerSetup();
        const grants = new ComputerUseStore(initial.home, () => 0);
        await grants.load();
        await grants.allowAlways(SHELL_APP.bundleId!, SHELL_APP.name);
        const { computer, helper } = await computerSetup({ home: initial.home });
        expect(computer.grants().always.map((app) => app.bundleId)).toContain(SHELL_APP.bundleId!);
        expect(await codeOf(computer.operate('chat-1', 'state', 'Shells', {}))).toBe('terminal');
        expect(computer.pendingApprovals()).toEqual([]);
        expect(helper.acted).toEqual([]);
        // Without a shell running now it is still the terminal it was.
        helper.apps = [TEXT_EDIT, { ...SHELL_APP, pid: 900 }];
        expect(await codeOf(computer.operate('chat-1', 'key', 'Shells', { combos: ['cmd+n'] }))).toBe('terminal');
        const restarted = await computerSetup({ home: initial.home, overrides: { processes: async () => [] } });
        expect(await codeOf(restarted.computer.operate('chat-1', 'state', 'Shells', {}))).toBe('terminal');
        expect(restarted.helper.acted).toEqual([]);
    });

    test('launched by open is refused before its tree goes back, and known from then on', async () => {
        const { computer, helper } = await computerSetup({
            overrides: { findApp: async (name) => (name === 'Shells' ? { name: 'Shells', bundleId: SHELL_APP.bundleId! } : null) }
        });
        helper.apps = [TEXT_EDIT];
        helper.launchable = SHELL_APP;
        const open = codeOf(computer.operate('chat-1', 'open', 'Shells', { withState: true }));
        await until(() => computer.pendingApprovals().length === 1);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        expect(await open).toBe('terminal');
        expect((await computer.apps('chat-1')).apps.find(({ app }) => app.name === 'Shells')?.access).toBe('terminal');
    });

    test('is never Ruimte, whose shells sit under the daemon, and which asks like any other app', async () => {
        const ruimte = { name: 'Ruimte', pid: 600, bundleId: 'app.ruimte.desktop.dev' };
        const { computer, helper } = await computerSetup({
            overrides: {
                processes: async () => [
                    { pid: 600, ppid: 1, tty: null },
                    { pid: 601, ppid: 600, tty: null },
                    { pid: 602, ppid: 601, tty: 'ttys009' }
                ]
            }
        });
        helper.apps = [TEXT_EDIT, ruimte];
        expect((await computer.apps('chat-1')).apps.map(({ access }) => access)).toEqual(['ask', 'ask']);
    });

    test('is known by its bundle id before any window of it runs a shell, and also before it is launched', async () => {
        const terminal = { name: 'Terminal', pid: 950, bundleId: 'com.apple.Terminal' };
        const { computer, helper } = await computerSetup({ overrides: { processes: async () => [] } });
        helper.apps = [TEXT_EDIT, terminal];
        expect(await codeOf(computer.operate('chat-1', 'state', 'Terminal', {}))).toBe('terminal');
        expect((await computer.apps('chat-1')).apps.find(({ app }) => app.name === 'Terminal')?.access).toBe('terminal');
        helper.apps = [TEXT_EDIT];
        expect(await codeOf(computer.operate('chat-1', 'open', terminal.bundleId, {}))).toBe('terminal');
        expect(computer.pendingApprovals()).toEqual([]);
        expect(helper.acted).toEqual([]);
    });
});

describe('taking a grant back', () => {
    const grantEvents = (computer: ComputerSetup['computer']): ComputerAppGrants[] => {
        const events: ComputerAppGrants[] = [];
        computer.subscribe('client-1', (event) => {
            if (event.event === 'computer.grants') {
                events.push(event.payload);
            }
        });
        return events;
    };

    test('"always" is listed and taken back, and every client hears each change', async () => {
        const setup = await computerSetup();
        const { computer, timers } = setup;
        const events = grantEvents(computer);
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => computer.pendingApprovals().length === 1);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'always');
        await call;
        const always = [{ bundleId: TEXT_EDIT.bundleId!, name: 'TextEdit', at: timers.now }];
        expect(computer.grants()).toEqual({ always, terminals: [], thisTime: [] });
        expect(events.at(-1)?.always).toEqual(always);

        expect(await computer.revoke(TEXT_EDIT.bundleId!, 'always')).toBe(true);
        expect(events.at(-1)?.always).toEqual([]);
        const heard = events.length;
        expect(await computer.revoke(TEXT_EDIT.bundleId!, 'always')).toBe(false);
        expect(events).toHaveLength(heard);
        expect(await asksAgain(setup, 'chat-1')).toBe(true);
    });

    test('an app that is no terminal is asked about again, until it runs a shell again', async () => {
        const { computer, helper } = await computerSetup();
        const events = grantEvents(computer);
        expect(await codeOf(computer.operate('chat-1', 'state', 'Shells', {}))).toBe('terminal');
        expect(events.at(-1)?.terminals.map((entry) => entry.bundleId)).toEqual([SHELL_APP.bundleId!]);

        expect(await computer.revoke(SHELL_APP.bundleId!, 'terminal')).toBe(true);
        expect(events.at(-1)?.terminals).toEqual([]);
        helper.apps = [TEXT_EDIT, { ...SHELL_APP, pid: 900 }];
        expect((await computer.apps('chat-1')).apps.find(({ app }) => app.name === 'Shells')?.access).toBe('ask');
        helper.apps = [TEXT_EDIT, SHELL_APP];
        expect((await computer.apps('chat-1')).apps.find(({ app }) => app.name === 'Shells')?.access).toBe('terminal');
        expect(computer.grants().terminals).toHaveLength(1);
    });

    test('"this time" is listed with its node, taken from that agent alone, and gone with the turn', async () => {
        const setup = await computerSetup();
        const { computer, timers } = setup;
        const events = grantEvents(computer);
        computer.observe(chatInfo('chat-1', 'running'));
        await allowOnce(computer, 'chat-1');
        expect(computer.grants().thisTime).toEqual([
            { bundleId: TEXT_EDIT.bundleId!, name: 'TextEdit', at: timers.now, nodeId: 'chat-1', nodeTitle: 'Node chat-1', projectName: 'Ruimte' }
        ]);
        expect(events.at(-1)?.thisTime).toHaveLength(1);

        expect(await computer.revoke(TEXT_EDIT.bundleId!, 'thisTime', 'term-1')).toBe(false);
        expect(await computer.revoke(TEXT_EDIT.bundleId!, 'thisTime', 'chat-1')).toBe(true);
        expect(events.at(-1)?.thisTime).toEqual([]);
        expect(await asksAgain(setup, 'chat-1')).toBe(true);

        await allowOnce(computer, 'chat-1');
        expect(events.at(-1)?.thisTime).toHaveLength(1);
        computer.turnEnded('chat-1', 'done');
        expect(events.at(-1)?.thisTime).toEqual([]);
    });
});

describe('naming an app', () => {
    test('by pid, bundle id or name, the way the helper reads one', () => {
        const apps = [TEXT_EDIT, SHELL_APP, { name: 'Twin', pid: 3 }, { name: 'Twin', pid: 4 }];
        expect(resolveApp('501', apps)).toEqual({ kind: 'running', app: TEXT_EDIT });
        expect(resolveApp('COM.EXAMPLE.TEXTEDIT', apps)).toEqual({ kind: 'running', app: TEXT_EDIT });
        expect(resolveApp('textedit.app', apps)).toEqual({ kind: 'running', app: TEXT_EDIT });
        expect(resolveApp('Twin', apps).kind).toBe('ambiguous');
        expect(resolveApp('Nothing', apps)).toEqual({ kind: 'none' });
    });

    test('by the file name of its bundle where macOS shows the name localized', () => {
        const calculator = { name: 'Rekenmachine', pid: 42, bundleId: 'com.apple.calculator', bundleName: 'Calculator' };
        expect(resolveApp('Calculator', [TEXT_EDIT, calculator])).toEqual({ kind: 'running', app: calculator });
        expect(resolveApp('calculator.app', [TEXT_EDIT, calculator])).toEqual({ kind: 'running', app: calculator });
        expect(resolveApp('Rekenmachine', [TEXT_EDIT, calculator])).toEqual({ kind: 'running', app: calculator });
    });

    test('that does not run, by the file name of its bundle or the name it shows', async () => {
        const folder = await appsFolder();
        await mkdir(join(folder, 'Calculator.app'));
        await mkdir(join(folder, 'zoom.us.app'));
        const plists: Record<string, Record<string, string>> = {
            [join(folder, 'Calculator.app', 'Contents', 'Info.plist')]: { CFBundleIdentifier: 'com.apple.calculator', CFBundleDisplayName: 'Calculator' },
            [join(folder, 'zoom.us.app', 'Contents', 'Info.plist')]: { CFBundleIdentifier: 'us.zoom.xos', CFBundleDisplayName: 'Zoom' }
        };
        const sources = { folders: [folder], read: async (plist: string, key: string) => plists[plist]?.[key] ?? null };
        expect(await findInstalledApp('calculator.app', sources)).toEqual({ name: 'Calculator', bundleId: 'com.apple.calculator' });
        expect(await findInstalledApp('Zoom', sources)).toEqual({ name: 'zoom.us', bundleId: 'us.zoom.xos' });
        expect(await findInstalledApp('zoom.us', sources)).toEqual({ name: 'zoom.us', bundleId: 'us.zoom.xos' });
        expect(await findInstalledApp('Missing', sources)).toBeNull();
    });

    test('refuses an app that does not run, except for open, which finds it by bundle id or file name', async () => {
        const { computer, helper } = await computerSetup();
        expect(await codeOf(computer.operate('chat-1', 'state', 'Notes', {}))).toBe('unknown-app');
        const open = computer.operate('chat-1', 'open', 'Notes', {});
        await until(() => computer.pendingApprovals().length === 1);
        expect(computer.pendingApprovals()[0]!.app).toEqual({ name: 'Notes', bundleId: 'com.example.notes' });
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        await open;
        expect(helper.acted.at(-1)).toMatchObject({ command: 'open', app: 'com.example.notes' });
        expect(await codeOf(computer.operate('chat-1', 'open', 'Missing', {}))).toBe('unknown-app');
    });

    test('takes a name with a dot for a bundle id only when no app is called that', async () => {
        const { computer } = await computerSetup({
            overrides: { findApp: async (name) => (name === 'zoom.us' ? { name: 'zoom.us', bundleId: 'us.zoom.xos' } : null) }
        });
        const waiting = ['zoom.us', 'com.example.notes'].map((query) => codeOf(computer.operate('chat-1', 'open', query, {})));
        await until(() => computer.pendingApprovals().length === 2);
        expect(computer.pendingApprovals().map(({ app }) => app.bundleId)).toEqual(['us.zoom.xos', 'com.example.notes']);
        await computer.setEnabled(false, 'en');
        await Promise.all(waiting);
    });

    test('puts the helper words for its own command line in words for an agent', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        helper.error = 'element 3 is no longer at (1, 2); Run `cu state` again';
        expect(await codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 3 }))).toBe('app-refused');
        expect(agentWords('Run `cu state` again')).toBe('Run `computer_state` again');
        expect(agentWords('Accessibility is not granted to Ruimte Computer Use. Run `cu doctor` and follow its steps.')).toBe(
            'Accessibility is not granted to Ruimte Computer Use. A person grants it to Ruimte Computer Use in System Settings.'
        );
    });

    test('passes on a call only the front can do as needs-front, and never goes to the front itself', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        helper.error = 'A drag needs the real pointer, and so the app in front. Call again with front: that brings the app forward';
        helper.errorCode = 'needs-front';
        const refusal = await computer.operate('chat-1', 'drag', 'TextEdit', { element: 1, toElement: 2 }).catch((error: unknown) => error);
        expect(refusal).toMatchObject({ code: 'needs-front', message: helper.error });
        // Nothing tried it again with the front on the agent's behalf.
        expect(helper.acted.filter((request) => request.command === 'drag').map((request) => request.front)).toEqual([undefined]);
    });
});

/* Lets chat-1 into TextEdit for always, and forgets what that showed. */
async function letIn(setup: ComputerSetup): Promise<void> {
    const call = setup.computer.operate('chat-1', 'state', 'TextEdit', {});
    await until(() => setup.computer.pendingApprovals().length === 1);
    await setup.computer.answer(setup.computer.pendingApprovals()[0]!.requestId, 'always');
    await call;
    await until(() => setup.helper.presences.at(-1) === 'think');
    setup.helper.requests.length = 0;
}

describe('the presence at the cursor', () => {
    test('asks for permission with the app, then works between actions and waits on the person', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        const call = computer.operate('chat-1', 'state', 'TextEdit', {});
        await until(() => helper.presences.length === 1);
        expect(helper.presences).toEqual(['permission: Waiting for permission for TextEdit']);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        await call;
        await until(() => helper.presences.length === 2);
        computer.observe(chatInfo('chat-1', 'needs-you'));
        await until(() => helper.presences.length === 3);
        computer.observe(chatInfo('chat-1', 'running'));
        await until(() => helper.presences.length === 4);
        computer.turnEnded('chat-1', 'done');
        computer.observe(chatInfo('chat-1', 'idle'));
        await until(() => helper.presences.length === 5);
        expect(helper.presences).toEqual(['permission: Waiting for permission for TextEdit', 'think', 'waiting', 'think', 'done']);
    });

    test('ends the session when a chat is interrupted or a terminal goes, and ignores an agent that operated nothing', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        computer.observe(terminalStatus('term-1', 'needs-you'));
        computer.observe(chatInfo('chat-2', 'idle'));
        computer.turnEnded('chat-1', 'aborted');
        await until(() => helper.presences.length === 1);
        expect(helper.presences).toEqual(['end']);
        await until(() => setup.status().session === null);

        await computer.operate('term-1', 'state', 'TextEdit', {});
        computer.observe(terminalStatus('term-1', 'running'));
        await until(() => helper.presences.at(-1) === 'think');
        computer.exited('term-1');
        await until(() => helper.presences.at(-1) === 'end');
        const shown = helper.presences.length;
        computer.observe(terminalStatus('term-1', 'running'));
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(helper.presences).toHaveLength(shown);
        expect(setup.status().session).toBeNull();
    });

    test('keeps the session while the helper still acts for a turn that was interrupted, and ends it once it answered', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        const answer = helper.send.bind(helper);
        let reached = false;
        let release = (): void => undefined;
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });
        helper.send = async (request) => {
            if (request.command === 'type') {
                reached = true;
                await released;
            }
            return answer(request);
        };
        const call = computer.operate('chat-1', 'type', 'TextEdit', { text: 'hello' });
        await until(() => reached);
        computer.turnEnded('chat-1', 'aborted');
        for (let i = 0; i < 5; i++) {
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
        expect(helper.presences).toEqual([]);
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('chat-1');
        release();

        expect(await codeOf(call)).toBe('not-in-session');

        await until(() => helper.presences.length === 1);
        expect(helper.presences).toEqual(['end']);
        expect(computer.holder(TEXT_EDIT.bundleId)).toBeNull();
    });

    test('ends a session the person paused as well, once the turn is interrupted', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        await computer.control('pause');
        computer.turnEnded('chat-1', 'aborted');
        await until(() => setup.status().session === null);
        expect(helper.presences).toEqual(['end']);
        expect(helper.session.active).toBe(false);
    });

    test('shows no error for an action the helper refused, which the agent recovers from itself', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        helper.error = 'element 3 is gone or has no frame any more; run `cu state` again';
        expect(await codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 3 }))).toBe('app-refused');
        await until(() => helper.presences.length === 1);
        expect(helper.presences).toEqual(['think']);
    });

    test('shows why the session ends when the agent stops with an error, and ends it', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        computer.turnEnded('chat-1', 'error');
        await until(() => setup.status().session === null);
        expect(helper.presences).toEqual(['error: The agent stopped with an error']);
        expect(helper.requests.at(-1)).toMatchObject({ command: 'presence', state: 'error', ends: true });
        expect(helper.session.active).toBe(false);
    });
});

describe('the person holding the Mac', () => {
    test('holds a call while paused and runs it once they resume', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await letIn(setup);
        helper.hold('paused');
        const call = computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        await until(() => timers.waitingFor(HOLD_MS) > 0);
        expect(setup.status().session).toEqual({ mode: 'paused', nodeId: 'chat-1' });
        timers.advance(500);
        await until(() => timers.waitingFor(HOLD_MS) > 0);
        helper.hold('running');
        timers.advance(500);
        await call;
        expect(helper.acted.map((request) => request.command)).toEqual(['click']);
        expect(setup.status().session).toEqual({ mode: 'running', nodeId: 'chat-1' });
    });

    test('refuses with paused or taken-over once the hold is spent, and asks nothing of the app', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await letIn(setup);
        for (const [mode, code] of [
            ['paused', 'paused'],
            ['takenOver', 'taken-over']
        ] as const) {
            helper.hold(mode);
            const call = codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }));
            for (let waited = 0; waited < APPROVAL_WAIT_MS; waited += 500) {
                await until(() => timers.waitingFor(HOLD_MS) > 0);
                timers.advance(500);
            }
            expect(await call).toBe(code);
            expect(setup.status().session?.mode).toBe(mode);
        }
        expect(helper.acted).toEqual([]);
    });

    test('an action the person cut off is refused and never sent again, even when they resume', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await letIn(setup);
        helper.onAct = () => {
            helper.onAct = null;
            helper.hold('takenOver');
        };
        const call = computer.operate('chat-1', 'type', 'TextEdit', { text: 'hello' }).catch((error: unknown) => error as { code: string; message: string });
        await until(() => timers.waitingFor(HOLD_MS) > 0);
        helper.hold('running');
        timers.advance(500);
        const refusal = await call;
        expect(refusal).toMatchObject({ code: 'taken-over' });
        expect((refusal as { message: string }).message).toContain('a few seconds after they let go');
        // The helper also holds the Mac as taken over when macOS kept the operated app in front, and says no more in its code.
        expect((refusal as { message: string }).message).toContain('or macOS kept the app you operate in front of theirs');
        expect(helper.acted.map((request) => request.command)).toEqual(['type']);
    });
});

describe('the hold an agent asks for', () => {
    test('keeps the card up for that long instead of the default, and goes on as soon as the person answers', async () => {
        const { computer, helper, timers } = await computerSetup();
        const call = computer.operate('chat-1', 'state', 'TextEdit', {}, 30_000);
        await until(() => computer.pendingApprovals().length === 1);
        expect(timers.waitingFor(30_000)).toBe(1);
        timers.advance(25_000);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        await call;
        expect(helper.acted.map((request) => request.command)).toEqual(['state']);
    });

    test('is one budget for the card and the pause together', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        helper.hold('paused');
        const call = codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }, 20_000));
        await until(() => computer.pendingApprovals().length === 1);
        timers.advance(15_000);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        for (let waited = 0; waited < 5_000; waited += HOLD_MS) {
            await until(() => timers.waitingFor(HOLD_MS) > 0);
            timers.advance(HOLD_MS);
        }
        expect(await call).toBe('paused');
        expect(helper.acted).toEqual([]);
    });
});

describe('the trees an agent got', () => {
    test('are told against per agent and app, and forgotten with the node', async () => {
        const setup = await computerSetup();
        const { computer } = setup;
        await letIn(setup);
        const state = await computer.operate('chat-1', 'state', 'TextEdit', {});
        expect(computer.treeView('chat-1', state, 'full')).toEqual({ kind: 'full', reason: null });
        expect(computer.treeView('chat-1', state, 'diff')).toMatchObject({ kind: 'diff', added: 0, gone: 0, changed: 0 });
        expect(computer.treeView('term-1', state, 'diff')).toMatchObject({ kind: 'full', reason: 'the first state of this app you got' });
        computer.nodeClosed('chat-1');
        expect(computer.treeView('chat-1', state, 'diff')).toMatchObject({ kind: 'full' });
    });
});

describe('a stop by the person', () => {
    test('reaches the agent that held the session on its next call, state included, once', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        // From the bar or a key while the agent thinks: the machine hears of it only when it next asks.
        helper.stop();
        expect(await codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}))).toBe('stopped');
        expect(helper.session.stopped).toBe(false);
        expect(setup.status().session).toBeNull();
        // Nobody holds the session after a stop, so nothing is shown for the chat any more.
        computer.observe(chatInfo('chat-1', 'needs-you'));
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(helper.presences).toEqual([]);
        expect((await computer.operate('chat-1', 'state', 'TextEdit', {})).tree).toHaveLength(2);
        expect(setup.status().session).toEqual({ mode: 'running', nodeId: 'chat-1' });
    });

    test('from the button in Ruimte ends the session and takes back what was allowed this time', async () => {
        const { computer, timers } = await computerSetup();
        await allowOnce(computer, 'chat-1');
        expect((await computer.control('stop')).session).toBeNull();
        expect(await codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }))).toBe('stopped');
        const again = codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }));
        await until(() => computer.pendingApprovals().length === 1);
        timers.advance(APPROVAL_WAIT_MS);
        expect(await again).toBe('awaiting-approval');
    });
});

const NOTES = { name: 'Notes', pid: 502, bundleId: 'com.example.notes' };

function refusalOf(work: Promise<unknown>): Promise<{ code: string; message: string } | null> {
    return work.then(
        () => null,
        (error: unknown) => error as { code: string; message: string }
    );
}

/* Has the agent act in TextEdit, which is its app from then on. */
async function takeTextEdit(setup: ComputerSetup, nodeId = 'chat-1'): Promise<void> {
    await letIn(setup);
    await setup.computer.operate(nodeId, 'click', 'TextEdit', { element: 1 });
    setup.helper.requests.length = 0;
}

/* Lets the call run until it stands in line for an app. */
async function inLine(setup: ComputerSetup, count: number): Promise<void> {
    await until(() => (setup.status().waiting ?? []).length === count);
}

describe('one agent at a time in an app', () => {
    test('refuses another agent busy at once, naming the app and the node that acts there', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await takeTextEdit(setup);
        const refusal = await refusalOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }));
        expect(refusal?.code).toBe('busy');
        expect(refusal?.message).toContain('acts in TextEdit now, from "Node chat-1"');
        expect(refusal?.message).toContain('wait 40');
        expect(helper.acted).toEqual([]);
        await computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        expect(helper.acted.map((request) => request.command)).toEqual(['click']);
    });

    test('lets agents work in different apps side by side, each in a session of its own', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await takeTextEdit(setup);
        helper.apps = [...helper.apps, NOTES];
        const call = computer.operate('term-1', 'click', 'Notes', { element: 1 });
        await until(() => computer.pendingApprovals().length === 1);
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'always');
        await call;
        await computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('chat-1');
        expect(computer.holder(NOTES.bundleId)).toBe('term-1');
        expect(helper.acted.map(({ agent, name, color, app }) => ({ agent, name, color, app }))).toEqual([
            { agent: 'term-1', name: 'Node term-1', color: '#155dfc', app: '502' },
            { agent: 'chat-1', name: 'Node chat-1', color: '#155dfc', app: '501' }
        ]);
        expect(setup.status()).toMatchObject({
            session: { mode: 'running', nodeId: 'chat-1' },
            sessions: [
                { nodeId: 'chat-1', mode: 'running', app: { name: 'TextEdit' } },
                { nodeId: 'term-1', mode: 'running', app: { name: 'Notes' } }
            ]
        });
    });

    test('lets an agent read an app another acts in, and has it read again before it acts there itself', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        await computer.operate('term-1', 'state', 'TextEdit', {});
        await computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        await computer.operate('term-1', 'read', 'TextEdit', { element: 1 });
        computer.turnEnded('chat-1', 'done');
        expect(await codeOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }))).toBe('stale-state');
        await computer.operate('term-1', 'state', 'TextEdit', {});
        await computer.operate('term-1', 'click', 'TextEdit', { element: 1 });
        expect(helper.acted.map((request) => request.command)).toEqual(['state', 'click', 'read', 'state', 'click']);
    });

    test("holds a call with wait until the other agent's turn ends, and refuses busy once the wait is spent", async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await takeTextEdit(setup);
        const spent = codeOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 5_000));
        await inLine(setup, 1);
        timers.advance(5_000);
        expect(await spent).toBe('busy');
        expect(setup.status().waiting).toBeUndefined();

        const call = computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000);
        await inLine(setup, 1);
        expect(setup.status().waiting).toEqual(['term-1']);
        expect(setup.status().waitingFor).toMatchObject([{ nodeId: 'term-1', bundleId: TEXT_EDIT.bundleId, holder: { nodeId: 'chat-1' } }]);
        expect(helper.acted).toEqual([]);
        computer.turnEnded('chat-1', 'done');
        await call;
        expect(helper.acted.map((request) => request.command)).toEqual(['click']);
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
        expect(setup.status().waiting).toBeUndefined();
    });

    test('hands an app to an agent in line once the other does nothing there', async () => {
        const setup = await computerSetup();
        const { computer, timers } = setup;
        await takeTextEdit(setup);
        const call = computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000);
        await inLine(setup, 1);
        timers.advance(APP_IDLE_MS);
        await call;
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
        expect(await codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }))).toBe('busy');
    });

    test('shows the card of an agent in line, whose answer does not hand it the app', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await allowOnce(computer, 'chat-1');
        await computer.operate('chat-1', 'click', 'TextEdit', { element: 1 });
        const before = helper.acted.length;
        const call = computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000);
        await inLine(setup, 1);
        await until(() => computer.pendingApprovals().length === 1);
        expect(computer.pendingApprovals()[0]).toMatchObject({ nodeId: 'term-1', app: { name: 'TextEdit' } });
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('chat-1');
        expect(setup.status().waiting).toEqual(['term-1']);
        // An agent in line has no cursor of its own yet.
        expect(helper.requests.some((request) => request.command === 'presence' && request.agent === 'term-1')).toBe(false);
        expect(helper.acted).toHaveLength(before);
        computer.turnEnded('chat-1', 'done');
        await call;
        expect(helper.acted.at(-1)).toMatchObject({ command: 'click', agent: 'term-1' });
        expect(computer.pendingApprovals()).toEqual([]);
    });

    test("is let go when the agent's node closes, and a node in line that closes leaves it", async () => {
        const setup = await computerSetup();
        const { computer, runs } = setup;
        runs.set('chat-2', 'chat:c');
        await takeTextEdit(setup);
        const call = computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000);
        await inLine(setup, 1);
        computer.nodeClosed('chat-1');
        await call;
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
        const waiter = codeOf(computer.operate('chat-2', 'click', 'TextEdit', { element: 1 }, 60_000));
        await inLine(setup, 1);
        computer.nodeClosed('chat-2');
        expect(await waiter).toBe('not-in-session');
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
    });

    test('is let go when computer use is turned off, and a call in line hears so', async () => {
        const setup = await computerSetup();
        const { computer } = setup;
        await takeTextEdit(setup);
        const waiter = codeOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000));
        await inLine(setup, 1);
        await computer.setEnabled(false, undefined);
        expect(await waiter).toBe('computer-use-off');
        expect(computer.holder(TEXT_EDIT.bundleId)).toBeNull();
    });

    test('never lets a call reach the helper once its turn ended while it waited', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        helper.apps = [...helper.apps, NOTES];
        const call = codeOf(computer.operate('chat-1', 'state', 'Notes', {}, 60_000));
        await until(() => computer.pendingApprovals().length === 1);
        computer.turnEnded('chat-1', 'aborted');
        await computer.answer(computer.pendingApprovals()[0]!.requestId, 'once');
        expect(await call).toBe('not-in-session');
        expect(helper.acted).toEqual([]);
    });
});

describe('a stop by the person, with several agents at work', () => {
    test('of all reaches every agent that called since computer use was turned on, once each, and bans none', async () => {
        const setup = await computerSetup();
        const { computer, runs } = setup;
        runs.set('chat-2', 'chat:c');
        await takeTextEdit(setup);
        expect(await codeOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }))).toBe('busy');
        await computer.apps('chat-2');
        await computer.control('stop');
        for (const nodeId of ['chat-1', 'term-1', 'chat-2']) {
            expect(await codeOf(computer.apps(nodeId))).toBe('stopped');
        }
        // A stop is no ban: the first to act there again has the app.
        expect((await computer.apps('term-1')).apps).toHaveLength(2);
        await computer.operate('term-1', 'click', 'TextEdit', { element: 1 });
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
        // An agent that never called before the stop hears nothing of it.
        runs.set('chat-3', 'chat:d');
        expect((await computer.apps('chat-3')).apps).toHaveLength(2);
    });

    test('of all by the key is told once to an agent whose call it cut off', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await takeTextEdit(setup);
        await computer.operate('term-1', 'state', 'TextEdit', {});
        helper.onAct = () => {
            helper.onAct = null;
            helper.stopAll();
        };
        expect(await codeOf(computer.operate('chat-1', 'click', 'TextEdit', { element: 1 }))).toBe('stopped');
        await until(() => setup.status().sessions?.length === 0);
        expect((await computer.apps('chat-1')).apps).toHaveLength(2);
        expect(await codeOf(computer.apps('term-1'))).toBe('stopped');
    });

    test('of one leaves the others at work with what they were allowed this time', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await allowOnce(computer, 'chat-1');
        await allowOnce(computer, 'term-1');
        const status = await computer.control('stop', 'chat-1');
        expect(status.sessions).toEqual([{ nodeId: 'term-1', mode: 'running', app: { name: 'TextEdit', bundleId: TEXT_EDIT.bundleId } }]);
        expect(helper.requests.findLast((request) => request.command === 'stop')).toMatchObject({ agent: 'chat-1' });
        expect(computer.grants().thisTime.map(({ nodeId }) => nodeId)).toEqual(['term-1']);
        await computer.operate('term-1', 'click', 'TextEdit', { element: 1 });
        expect(await codeOf(computer.apps('chat-1'))).toBe('stopped');
    });

    test('refuses a call in line at once', async () => {
        const setup = await computerSetup();
        const { computer } = setup;
        await takeTextEdit(setup);
        const waiter = codeOf(computer.operate('term-1', 'click', 'TextEdit', { element: 1 }, 60_000));
        await inLine(setup, 1);
        await computer.control('stop');
        expect(await waiter).toBe('stopped');
        expect(setup.status().waiting).toBeUndefined();
        await computer.operate('term-1', 'click', 'TextEdit', { element: 1 });
        expect(computer.holder(TEXT_EDIT.bundleId)).toBe('term-1');
    });
});

describe('holding one of several agents', () => {
    test('leaves the others at work', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await letIn(setup);
        await computer.operate('term-1', 'state', 'TextEdit', {});
        await computer.control('pause', 'chat-1');
        expect(setup.status().sessions?.map(({ nodeId, mode }) => `${nodeId} ${mode}`)).toEqual(['chat-1 paused', 'term-1 running']);
        await computer.operate('term-1', 'click', 'TextEdit', { element: 1 });
        const held = codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}));
        for (let waited = 0; waited < APPROVAL_WAIT_MS; waited += HOLD_MS) {
            await until(() => timers.waitingFor(HOLD_MS) > 0);
            timers.advance(HOLD_MS);
        }
        expect(await held).toBe('paused');
        await computer.control('pause');
        expect(helper.sessionOf('term-1').mode).toBe('paused');
        await computer.control('resume');
        expect(setup.status().sessions?.every(({ mode }) => mode === 'running')).toBe(true);
    });

    test('does nothing for a node whose agent operates no app', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        const asked = helper.requests.length;
        await computer.control('stop', 'chat-9');
        expect(helper.requests).toHaveLength(asked);
    });
});

describe('a helper from before an update', () => {
    test('makes way for the one that is installed, since it knows one session for the whole Mac', async () => {
        const helper = new FakeHelper();
        helper.outdated = true;
        const { launches, status } = await computerSetup({ helper });
        expect(helper.requests.map((request) => request.command)).toContain('quit');
        expect(launches).toHaveLength(1);
        expect(status()).toMatchObject({ running: true, sessions: [] });
    });
});

describe('the status of the session', () => {
    test('says whether a session runs, its mode and which node holds it', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        const events: SessionEvent[] = [];
        computer.subscribe('client-1', (event) => events.push(event));
        expect(setup.status().session).toBeNull();
        await letIn(setup);
        expect(setup.status().session).toEqual({ mode: 'running', nodeId: 'chat-1' });
        helper.hold('paused');
        await computer.refreshStatus();
        expect(setup.status().session).toEqual({ mode: 'paused', nodeId: 'chat-1' });
        helper.hold('running');
        computer.turnEnded('chat-1', 'done');
        await until(() => setup.status().session === null);
        const sessions = events.flatMap((event) => (event.event === 'computer.status' ? [event.payload.session] : []));
        expect(sessions).toContainEqual({ mode: 'paused', nodeId: 'chat-1' });
        expect(sessions.at(-1)).toBeNull();
    });
});

describe('watching a session that runs', () => {
    test('shows a pause, a stop or the helper ending it by itself without a call, and stops asking once none runs', async () => {
        const setup = await computerSetup();
        const { helper, timers } = setup;
        await letIn(setup);
        expect(timers.waitingFor(SESSION_POLL_MS)).toBe(1);
        helper.hold('paused');
        timers.advance(SESSION_POLL_MS);
        await until(() => setup.status().session?.mode === 'paused');
        helper.hold('running');
        timers.advance(SESSION_POLL_MS);
        await until(() => setup.status().session?.mode === 'running');
        // The helper's own end after two quiet minutes.
        helper.sessions.clear();
        timers.advance(SESSION_POLL_MS);
        await until(() => setup.status().session === null);
        expect(timers.waitingFor(SESSION_POLL_MS)).toBe(0);
        const asked = helper.requests.length;
        timers.advance(SESSION_POLL_MS * 3);
        expect(helper.requests).toHaveLength(asked);
    });

    test('hears a stop from the bar, which the agent then hears on its next call', async () => {
        const setup = await computerSetup();
        const { computer, helper, timers } = setup;
        await letIn(setup);
        helper.stop();
        timers.advance(SESSION_POLL_MS);
        await until(() => setup.status().session === null && !helper.session.stopped);
        expect(await codeOf(computer.operate('chat-1', 'state', 'TextEdit', {}))).toBe('stopped');
    });
});

describe('a fresh helper for a new grant', () => {
    test('quits the helper, waits until it stops answering, and starts one that reads the grants anew', async () => {
        const { computer, helper, launches, status } = await computerSetup();
        helper.screenRecording = false;
        await computer.refreshStatus();
        expect(status().screenRecording).toBe(false);
        helper.lingerAfterQuit = 2;
        helper.screenRecording = true;
        const before = launches.length;
        const restarted = await computer.restart();
        expect(launches.length).toBe(before + 1);
        expect(restarted).toMatchObject({ enabled: true, running: true, screenRecording: true });
        expect(helper.requests.map((request) => request.command).indexOf('quit')).toBeGreaterThanOrEqual(0);
    });

    test('starts nothing while computer use is off', async () => {
        const { computer, helper, launches } = await computerSetup({ enabled: false });
        helper.running = false;
        expect(await computer.restart()).toMatchObject({ enabled: false, running: false });
        expect(launches).toEqual([]);
    });
});

describe('asking macOS for a grant', () => {
    test('has the helper ask for that one grant, starting it when it does not run', async () => {
        const { computer, helper, launches } = await computerSetup();
        helper.running = false;
        helper.screenRecording = false;
        const before = launches.length;
        expect(await computer.requestGrant('screenRecording')).toMatchObject({ running: true, screenRecording: false });
        expect(launches.length).toBe(before + 1);
        expect(helper.requests.at(-1)).toMatchObject({ command: 'doctor', prompt: true, grant: 'screenRecording' });
    });

    test('says macOS showed its own dialog only the first time, so the pane opens without one after', async () => {
        const { computer, helper } = await computerSetup();
        helper.screenRecording = false;
        expect(await computer.requestGrant('screenRecording')).toMatchObject({ prompted: true });
        expect(await computer.requestGrant('screenRecording')).toMatchObject({ prompted: false });
    });

    test('asks nothing while computer use is off', async () => {
        const { computer, helper } = await computerSetup({ enabled: false });
        await computer.requestGrant('accessibility');
        expect(helper.requests.some((request) => request.prompt === true)).toBe(false);
    });
});

describe("the person's buttons in Ruimte", () => {
    test('pause and resume the session the way the menu bar item does', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        await letIn(setup);
        expect((await computer.control('pause')).session).toEqual({ mode: 'paused', nodeId: 'chat-1' });
        expect(helper.session.mode).toBe('paused');
        // A second pause is no resume.
        expect((await computer.control('pause')).session).toEqual({ mode: 'paused', nodeId: 'chat-1' });
        expect((await computer.control('resume')).session).toEqual({ mode: 'running', nodeId: 'chat-1' });
        expect((await computer.control('takeOver', 'chat-1')).session).toEqual({ mode: 'takenOver', nodeId: 'chat-1' });
    });

    test('start no helper and change nothing when none runs', async () => {
        const { computer, helper, launches } = await computerSetup();
        helper.running = false;
        const before = launches.length;
        expect((await computer.control('stop')).session).toBeNull();
        expect(launches.length).toBe(before);
    });
});

const KEY_FRAME = new Uint8Array([0, 0, 0, 1, 0x67, 1, 0, 0, 0, 1, 0x65, 2]);
const DELTA_FRAME = new Uint8Array([0, 0, 0, 1, 0x41, 3]);

describe('the picture of the window an agent works in', () => {
    const LIVE = { state: 'live' as const, stamp: 'a1', width: 1020, height: 640, scale: 1, still: false };
    const views = (helper: FakeHelper) => helper.requests.filter((request) => request.command === 'view');

    test('goes to whoever asks while the agent is at work, and says when nothing changed', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        expect(await computer.frame({ nodeId: 'chat-1', width: 1020 })).toEqual({ locked: false, picture: null });
        await letIn(setup);
        helper.view = { ...LIVE, image: 'anBlZw==', title: 'Untitled', cursor: { x: 0.5, y: 0.25, state: 'click' } };
        expect(await computer.frame({ nodeId: 'chat-1', width: 1020 })).toEqual({
            locked: false,
            picture: {
                stamp: 'a1',
                width: 1020,
                height: 640,
                scale: 1,
                still: false,
                image: 'anBlZw==',
                title: 'Untitled',
                cursor: { x: 0.5, y: 0.25, state: 'click' }
            }
        });
        helper.view = LIVE;
        expect((await computer.frame({ nodeId: 'chat-1', width: 1020, since: 'a1' })).picture).toMatchObject({ image: null, cursor: null });
        expect(views(helper).map(({ agent, width, since }) => ({ agent, width, since }))).toEqual([
            { agent: 'chat-1', width: 1020, since: undefined },
            { agent: 'chat-1', width: 1020, since: 'a1' }
        ]);
    });

    test('is taken once for two windows that ask at the same moment', async () => {
        const setup = await computerSetup();
        await letIn(setup);
        setup.helper.view = { ...LIVE, image: 'anBlZw==' };
        const ask = { nodeId: 'chat-1', width: 1020 };
        const [first, second] = await Promise.all([setup.computer.frame(ask), setup.computer.frame(ask)]);
        expect(second).toEqual(first);
        expect(views(setup.helper)).toHaveLength(1);
    });

    test('says the Mac is locked, after the lock ended the session', async () => {
        const setup = await computerSetup();
        await letIn(setup);
        const { computer, helper } = setup;
        helper.desktop = { token: 'locked', unavailable: true };
        helper.sessions.clear();
        helper.view = { state: 'locked' };
        await computer.refreshStatus();
        expect(await computer.frame({ nodeId: 'chat-1', width: 1020 })).toEqual({ locked: true, picture: null });
    });

    test('is filmed once for everyone who watches it, until the last one leaves', async () => {
        const setup = await computerSetup();
        await letIn(setup);
        const { computer, helper } = setup;
        const heard: Record<string, LiveEvent[]> = { a: [], b: [] };
        computer.films.subscribe('a', (event) => heard.a!.push(event));
        computer.films.subscribe('b', (event) => heard.b!.push(event));

        await computer.watch('a', { watchId: 'w1', nodeId: 'chat-1', width: 1280 });
        const [film] = helper.films;
        film!.view({ state: 'live', width: 1280, height: 800, scale: 2, still: false, title: 'Untitled' });
        film!.frame({ sequence: 0, width: 1280, height: 800, data: KEY_FRAME });
        await computer.watch('b', { watchId: 'w1', nodeId: 'chat-1', width: 1280 });
        film!.frame({ sequence: 1, width: 1280, height: 800, data: DELTA_FRAME });

        const view = {
            event: 'computer.view',
            payload: { watchId: 'w1', locked: false, picture: { width: 1280, height: 800, scale: 2, still: false, title: 'Untitled', cursor: null } }
        };
        const head = { watchId: 'w1', width: 1280, height: 800, format: 'h264' };
        expect(helper.films).toHaveLength(1);
        expect(heard.a).toMatchObject([
            view,
            { event: 'computer.video', payload: { ...head, sequence: 0, keyFrame: true }, bytes: KEY_FRAME },
            { event: 'computer.video', payload: { ...head, sequence: 1, keyFrame: false }, bytes: DELTA_FRAME }
        ]);
        expect(heard.b).toMatchObject([view, { payload: { sequence: 1 } }]);
        // The second viewer cannot start from a frame that builds on one it never got.
        expect(helper.requests.filter((request) => request.command === 'film-key')).toMatchObject([{ film: film!.request.film }]);

        computer.films.unwatch('a', 'w1');
        await turnOver();
        expect(helper.films).toHaveLength(1);
        computer.films.detachAll('b');
        await until(() => helper.films.length === 0);
        expect(heard.a).toHaveLength(3);
    });

    test('tells its viewers when the helper stops filming, so they can ask again', async () => {
        const setup = await computerSetup();
        await letIn(setup);
        const { computer, helper } = setup;
        const heard: LiveEvent[] = [];
        computer.films.subscribe('a', (event) => heard.push(event));
        await computer.watch('a', { watchId: 'w1', nodeId: 'chat-1', width: 1280 });
        helper.films[0]!.close();
        expect(heard).toEqual([{ event: 'computer.view', payload: { watchId: 'w1', locked: false, picture: null, ended: true } }]);

        await computer.watch('a', { watchId: 'w1', nodeId: 'chat-1', width: 1280 });
        helper.films[0]!.view({ state: 'locked' });
        expect(heard.at(-1)).toEqual({ event: 'computer.view', payload: { watchId: 'w1', locked: true, picture: null } });
    });

    test('is not filmed for an agent that is not at work or while computer use is off', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        const ask = { watchId: 'w1', nodeId: 'chat-1', width: 1280 };
        expect(() => computer.watch('a', ask)).toThrow(expect.objectContaining({ code: 'computer-not-at-work' }));
        await letIn(setup);
        await computer.setEnabled(false, undefined);
        expect(() => computer.watch('a', ask)).toThrow(expect.objectContaining({ code: 'computer-not-at-work' }));
        expect(helper.films).toEqual([]);
    });

    test('captures nothing once computer use is off', async () => {
        const setup = await computerSetup();
        await letIn(setup);
        await setup.computer.setEnabled(false, undefined);
        expect(await setup.computer.frame({ nodeId: 'chat-1', width: 1020 })).toEqual({ locked: false, picture: null });
        expect(await setup.computer.icon('com.example.textedit')).toBeNull();
        expect(views(setup.helper)).toEqual([]);
    });
});

describe('the screen for agents', () => {
    const sent = (helper: FakeHelper, command: string) => helper.requests.filter((request) => request.command === command);

    test('takes the apps an agent opens only once a person turned it on, and gives their windows back when it goes off', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        helper.agentScreen = { available: true };
        expect((await computer.refreshStatus()).agentScreen).toEqual({ enabled: false, problem: null });
        await letIn(setup);
        await computer.operate('chat-1', 'open', 'TextEdit', {});
        expect(helper.acted.at(-1)?.agentScreen).toBeUndefined();

        expect((await computer.setAgentScreen(true)).agentScreen).toEqual({ enabled: true, problem: null });
        await computer.operate('chat-1', 'open', 'TextEdit', {});
        expect(helper.acted.at(-1)).toMatchObject({ command: 'open', agentScreen: true });
        expect(sent(helper, 'close-agent-screen')).toEqual([]);

        expect((await computer.setAgentScreen(false)).agentScreen?.enabled).toBe(false);
        expect(sent(helper, 'close-agent-screen')).toHaveLength(1);
    });

    test('takes the window of one agent, and none while it is off', async () => {
        const setup = await computerSetup();
        const { computer, helper } = setup;
        helper.agentScreen = { available: true };
        await letIn(setup);
        await computer.control('toAgentScreen', 'chat-1');
        expect(sent(helper, 'to-agent-screen')).toEqual([]);

        await computer.setAgentScreen(true);
        await computer.control('toAgentScreen');
        expect(sent(helper, 'to-agent-screen')).toEqual([]);
        await computer.control('toAgentScreen', 'chat-1');
        expect(sent(helper, 'to-agent-screen').map(({ agent }) => agent)).toEqual(['chat-1']);
    });

    test('stays on when computer use goes off and on, and says why a Mac has none', async () => {
        const { computer, helper } = await computerSetup();
        helper.agentScreen = { available: false, problem: 'shared-spaces' };
        await computer.setAgentScreen(true);
        await computer.setEnabled(false, undefined);
        helper.running = true;
        expect((await computer.setEnabled(true, undefined)).agentScreen).toEqual({ enabled: true, problem: 'shared-spaces' });
    });

    test('is no part of the status of a helper from before it, which is asked nothing about it', async () => {
        const { computer, helper } = await computerSetup();
        await computer.setAgentScreen(true);
        expect((await computer.setAgentScreen(false)).agentScreen).toBeUndefined();
        expect(sent(helper, 'close-agent-screen')).toEqual([]);
    });
});
