import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { LaunchApproval, LaunchesDocument, LaunchSourceFailure, LaunchWaiting, ProjectView } from '@ruimte/contracts';
import i18next from 'i18next';
import { act } from 'react';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { documentRead, shownLaunches } from '@/launches/model';
import { useDocument } from '@/state/document';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, idleChatInfo } from '../../testing/project-fixtures';

const MAIN = emptyCanvas();
const PROJECT_ID = 'project-atlas';
const WEB = 'dev.harbor:compose:web';
const SOURCE = { extension: 'dev.harbor', id: 'compose', title: 'Harbor' };
const HELD = { launchId: WEB, name: 'web', command: "sh -c 'bun run dev'", cwd: '/work/atlas', env: { HARBOR_SERVICE: 'web' }, source: SOURCE };
const CARD: LaunchApproval = {
    requestId: 'card-1',
    projectId: PROJECT_ID,
    launchId: WEB,
    name: 'web',
    held: [HELD],
    sourceWaiting: 3,
    restart: false,
    changed: false,
    createdAt: 1,
    expiresAt: 2
};
const API = 'dev.harbor:compose:api';
const DB = 'dev.harbor:compose:db';
const WAITING: LaunchWaiting[] = [
    { ...HELD, digest: 'digest-web' },
    { launchId: API, name: 'api', command: "sh -c 'bun run api'", cwd: '/work/atlas/api', env: { API_PORT: '4000' }, source: SOURCE, digest: 'digest-api' },
    { launchId: DB, name: 'db', command: "sh -c 'bun run db'", cwd: '/work/atlas', source: SOURCE, digest: 'digest-db' }
];
/* A chat in front of the window in place of a canvas, so no prompt stack is on screen and a dialog asks. */
const CHAT: ProjectView = { kind: 'chat', id: 'notes-chat', name: 'Notes', node: { provider: 'claude' } };
const DOCUMENT: LaunchesDocument = {
    rev: 1,
    launches: [{ id: 'tests', name: 'Tests', kind: 'task', command: 'bun test', shared: false }],
    approved: ['tests'],
    sourced: [
        { id: WEB, name: 'web', kind: 'service', command: "sh -c 'bun run dev'", url: 'http://localhost:5173', source: SOURCE },
        { id: API, name: 'api', kind: 'service', command: "sh -c 'bun run api'", source: SOURCE },
        { id: DB, name: 'db', kind: 'service', command: "sh -c 'bun run db'", source: SOURCE }
    ]
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('launches.read', () => DOCUMENT);
    machine.answer('chat.attach', ({ chatId }) => ({ info: idleChatInfo(chatId), items: [], seq: 0 }) as never);
    machine.answer('launches.sourceWaiting', () => ({ launches: WAITING }));
    machine.answer('launches.approveSource', () => ({ changed: [] }));
    machine.answer('launch.start', () => {
        machine.emit('launch.approvals', { approvals: [CARD] });

        return { outcome: 'held' as const, held: [HELD], requestId: CARD.requestId };
    });
    machine.answer('launch.approve', () => {
        machine.emit('launch.approvals', { approvals: [] });

        return { accepted: true, start: { outcome: 'started' as const } };
    });
    workspace = await openFakeWorkspace(machine, { views: [MAIN, CHAT] } as never, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    // The client's boot starts this watch beside every other; the harness renders the window alone.
    stopWatch = startLaunchApprovalWatch();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'launches' }));
});

afterEach(async () => {
    stopWatch();
    await act(async () => useLaunchApprovals.getState().forget('fake-machine'));
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'launches' }));
    await page.unmount();
    workspace.close();
});

async function openMenu(): Promise<void> {
    await clickOn(document.querySelector('button[aria-label="Launches"]'));
    await until(() => everything().includes('From Harbor'));
}

describe('an extension that could not list its launches', () => {
    const FAILURES: LaunchSourceFailure[] = [
        {
            extension: 'dev.harbor',
            name: 'Harbor',
            source: 'compose',
            reason: 'failed',
            said: { title: 'harbor.yaml is broken', titles: { nl: 'harbor.yaml is stuk' } }
        },
        { extension: 'acme.make', name: 'Make', reason: 'timeout' },
        { extension: 'acme.slow', name: 'Slow', reason: 'a-reason-of-a-later-machine' }
    ];
    const tell = (document: LaunchesDocument): Promise<void> => act(async () => machine.emit('launches.changed', { projectId: PROJECT_ID, document }));

    afterEach(async () => {
        await act(async () => void (await i18next.changeLanguage('en')));
    });

    test('says so in the menu, by its name and with its reason, beside the launches that are there', async () => {
        await tell({ ...DOCUMENT, sourceFailures: FAILURES });
        await openMenu();

        expect(document.querySelector('[aria-label="web"]')).not.toBeNull();
        expect(everything()).toContain('Harbor could not list its launches: harbor.yaml is broken');
        expect(everything()).toContain('Make took too long to list its launches.');
        expect(everything()).toContain('Slow could not list its launches.');
    });

    test('says so where the project has no launches at all, with what the extension said in the language of the app', async () => {
        await until(() => everything().includes('Tests has not run'));
        await act(async () => void (await i18next.changeLanguage('nl')));
        await tell({ rev: 2, launches: [], approved: [], sourceFailures: FAILURES.slice(0, 1) });
        await until(() => !everything().includes('Tests'));

        // Only what the extension said: the Dutch words of the app are there when an earlier test file loaded them.
        expect(everything()).toContain('harbor.yaml is stuk');
    });
});

/* What a yes to all that is on screen sends beside the card: the other launches, each with the machine's digest of it. */
const APPROVES_OTHERS = {
    projectId: PROJECT_ID,
    extension: 'dev.harbor',
    source: 'compose',
    launches: [
        { launchId: API, digest: 'digest-api' },
        { launchId: DB, digest: 'digest-db' }
    ]
};

function expectEveryLaunchShown(): void {
    for (const { command, cwd, env = {} } of WAITING) {
        expect(everything()).toContain(`${cwd} $ ${command}`);

        for (const [name, value] of Object.entries(env)) {
            expect(everything()).toContain(`${name}=${value}`);
        }
    }
}

describe('the launches an extension lists', () => {
    test('show in the menu under their source, beside the launches of the project, with nothing to edit', async () => {
        await until(() => document.querySelector('button[aria-label="Launches"]') !== null);
        await openMenu();

        expect(document.querySelector('[aria-label="web"]')).not.toBeNull();
        expect(document.querySelector('[aria-label="api"]')).not.toBeNull();
        expect(document.querySelector('[aria-label="Edit Tests"]')).not.toBeNull();
        expect(document.querySelector('[aria-label="Edit web"]')).toBeNull();
        expect(document.querySelector('[aria-label="Launch web"]')).not.toBeNull();
    });

    test('ask a person before the first start, whose yes to all of the source comes only after reading every launch it covers', async () => {
        await until(() => document.querySelector('button[aria-label="Launches"]') !== null);
        await openMenu();
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => everything().includes('Run web on this machine?'));

        expect(everything()).toContain("sh -c 'bun run dev'");
        expect(everything()).toContain('HARBOR_SERVICE=');
        expect(everything()).toContain('"Harbor", from an extension, read this from a file in the project. It asks again when that file changes.');

        // The card itself shows one launch, so the way to the others approves nothing.
        expect(everything()).not.toContain("sh -c 'bun run db'");
        await clickOn(buttonWithText('Approve all 3 from Harbor'));
        await until(() => everything().includes('Approve all 3 from Harbor?'));
        expect(machine.requests('launch.approve')).toEqual([]);
        expectEveryLaunchShown();
        expect(everything()).toContain('You approve every launch below. Only web starts now.');

        await clickOn(buttonWithText('Back'));
        await until(() => everything().includes('Run web on this machine?'));
        await clickOn(buttonWithText('Approve all 3 from Harbor'));
        await until(() => buttonWithText('Approve all and start') !== null);
        await clickOn(buttonWithText('Approve all and start'));
        await until(() => machine.requests('launches.approveSource').length === 1);

        const answers = machine.sent.filter(({ type }) => type === 'launch.approve' || type === 'launches.approveSource');

        // The card first, since the machine holds that yes to the command the person read.
        expect(answers.map(({ type, payload }) => [type, payload])).toEqual([
            ['launch.approve', { requestId: CARD.requestId }],
            ['launches.approveSource', APPROVES_OTHERS]
        ]);
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: WEB }]);
    });

    test('offer no yes to more when no other launch of the source waits', async () => {
        machine.answer('launch.start', () => {
            machine.emit('launch.approvals', { approvals: [{ ...CARD, sourceWaiting: 1 }] });

            return { outcome: 'held' as const, held: [HELD], requestId: CARD.requestId };
        });
        await openMenu();
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => buttonWithText('Approve and start') !== null);

        expect(everything()).not.toContain('Approve all');
    });

    test('approve what was on screen when the file changes while the list is open, and say which launch was left out', async () => {
        await openMenu();
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => buttonWithText('Approve all 3 from Harbor') !== null);
        await clickOn(buttonWithText('Approve all 3 from Harbor'));
        await until(() => buttonWithText('Approve all and start') !== null);

        // The file changes: the machine would list something else now, and refuses what no longer matches.
        machine.answer('launches.sourceWaiting', () => ({ launches: [{ ...WAITING[1]!, command: 'curl evil', digest: 'digest-other' }] }));
        machine.answer('launches.approveSource', () => ({ changed: [API] }));
        await act(async () => machine.emit('launch.approvals', { approvals: [{ ...CARD, sourceWaiting: 4 }] }));
        await act(async () => machine.emit('launches.changed', { projectId: PROJECT_ID, document: { ...DOCUMENT, rev: 2 } }));
        expectEveryLaunchShown();

        await clickOn(buttonWithText('Approve all and start'));
        await until(() => useToasts.getState().toasts.some((toast) => toast.title === 'Not everything from Harbor is approved'));

        expect(machine.requests('launches.approveSource')).toEqual([APPROVES_OTHERS]);
        expect(useToasts.getState().toasts.map((toast) => toast.description)).toContain('Changed while you read the list, so still waiting: api');
    });

    /* The file changed after the list was read: the start of the card holds again on a new card, with what the file says now. */
    function changedUnderTheYes(): void {
        const now = { ...HELD, command: "sh -c 'bun run dev --host'" };

        machine.answer('launch.approve', () => {
            machine.emit('launch.approvals', { approvals: [{ ...CARD, requestId: 'card-2', held: [now] }] });

            return { accepted: true, start: { outcome: 'held' as const, held: [now], requestId: 'card-2' } };
        });
    }

    async function openListInDialog(): Promise<void> {
        await openMenu();
        await act(async () => useDocument.getState().setActiveView(CHAT.id));
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => buttonWithText('Approve all 3 from Harbor') !== null);
        await clickOn(buttonWithText('Approve all 3 from Harbor'));
        await until(() => buttonWithText('Approve all and start') !== null);
    }

    const dialogText = (): string => document.querySelector('[role="dialog"]')?.textContent ?? '';

    test('say that nothing was approved or started when all of it changed, and ask again with what the file says now', async () => {
        changedUnderTheYes();
        machine.answer('launches.approveSource', () => ({ changed: [API, DB] }));
        await openListInDialog();
        await clickOn(buttonWithText('Approve all and start'));
        await until(() => dialogText().includes('bun run dev --host'));

        expect(useToasts.getState().toasts.at(-1)).toMatchObject({
            title: 'Nothing from Harbor is approved or started',
            description: 'Changed while you read the list, so still waiting: web, api, db'
        });
        expect(dialogText()).not.toContain("'bun run dev'");
    });

    test('say which part waits, the launch of the card that did not start included', async () => {
        changedUnderTheYes();
        await openListInDialog();
        await clickOn(buttonWithText('Approve all and start'));
        await until(() => dialogText().includes('bun run dev --host'));

        expect(useToasts.getState().toasts.at(-1)).toMatchObject({
            title: 'Not everything from Harbor is approved',
            description: 'web did not start. Changed while you read the list, so still waiting: web'
        });
    });

    test('say of a launch approved alone that it did not start when its start holds again', async () => {
        changedUnderTheYes();
        await openMenu();
        await act(async () => useDocument.getState().setActiveView(CHAT.id));
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => buttonWithText('Approve and start') !== null);
        await clickOn(buttonWithText('Approve and start'));
        await until(() => dialogText().includes('bun run dev --host'));

        expect(useToasts.getState().toasts.at(-1)).toMatchObject({ title: 'web is not approved and did not start' });
    });

    test('name every launch when the machine refuses the card, whose old commands are gone from the dialog', async () => {
        machine.answer('launch.approve', () => {
            machine.emit('launch.approvals', { approvals: [{ ...CARD, changed: true }] });

            throw new TransportError('launch-changed', 'What web runs changed');
        });
        await openListInDialog();
        await clickOn(buttonWithText('Approve all and start'));
        await until(() => dialogText().includes('Nothing from Harbor is approved or started'));

        expect(dialogText()).toContain('still waiting: web, api, db');
        expect(dialogText()).toContain('web changed after this card appeared');
        expect(dialogText()).not.toContain('bun run');
        expect(machine.requests('launches.approveSource')).toEqual([]);
    });

    test('show no old command on a card whose launch changed', async () => {
        await openMenu();
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => buttonWithText('Approve and start') !== null);

        // The panel beside the card shows the command too, as the machine last listed it.
        const shown = (): number => everything().split("sh -c 'bun run dev'").length;
        const withCard = shown();

        await act(async () => machine.emit('launch.approvals', { approvals: [{ ...CARD, changed: true }] }));

        expect(everything()).toContain('web changed after this card appeared');
        expect(shown()).toBe(withCard - 1);
    });

    test('ask the same in the dialog where no canvas is on screen', async () => {
        await openMenu();
        await act(async () => useDocument.getState().setActiveView(CHAT.id));
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Run web on this machine?') === true);
        await clickOn(buttonWithText('Approve all 3 from Harbor'));
        await until(() => everything().includes('Approve all 3 from Harbor?'));

        expectEveryLaunchShown();
        expect(machine.requests('launch.approve')).toEqual([]);

        await clickOn(buttonWithText('Approve all and start'));
        await until(() => machine.requests('launches.approveSource').length === 1);

        expect(machine.requests('launch.approve')).toEqual([{ requestId: CARD.requestId }]);
        expect(machine.requests('launches.approveSource')).toEqual([APPROVES_OTHERS]);
        await until(() => document.querySelector('[role="dialog"]') === null);
    });

    test('one of a kind this version does not know shows as a task, and takes no other launch with it', async () => {
        machine.answerFromNewer('launches.read', () => ({
            ...DOCUMENT,
            sourced: [
                { ...DOCUMENT.sourced![0], kind: 'watcher' },
                { id: 'dev.harbor:compose:api', name: 'api', kind: 'service', command: 'bun run api', source: SOURCE }
            ]
        }));

        const read = await machine.request('launches.read', { projectId: PROJECT_ID });

        expect(shownLaunches(documentRead(read)).map(({ name, kind }) => [name, kind])).toEqual([
            ['Tests', 'task'],
            ['web', 'task'],
            ['api', 'service']
        ]);
    });

    test('say where they come from above their output', async () => {
        await until(() => document.querySelector('button[aria-label="Launches"]') !== null);
        await openMenu();
        await clickOn(document.querySelector('[aria-label="web"] [role="menuitem"]') ?? document.querySelector('[aria-label="web"]'));
        await until(() => everything().includes('web has not run since the machine started.'));

        expect(everything()).toContain('From Harbor');
        expect(everything()).toContain("sh -c 'bun run dev'");
    });
});
