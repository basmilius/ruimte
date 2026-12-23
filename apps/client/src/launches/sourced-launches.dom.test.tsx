import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { LaunchApproval, LaunchesDocument, LaunchSourceFailure } from '@ruimte/contracts';
import i18next from 'i18next';
import { act } from 'react';
import { startLaunchApprovalWatch } from '@/launches/approval-watch';
import { documentRead, shownLaunches } from '@/launches/model';
import { useLaunchApprovals } from '@/state/launch-approvals';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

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
    restart: false,
    changed: false,
    createdAt: 1,
    expiresAt: 2
};
const DOCUMENT: LaunchesDocument = {
    rev: 1,
    launches: [{ id: 'tests', name: 'Tests', kind: 'task', command: 'bun test', shared: false }],
    approved: ['tests'],
    sourced: [
        { id: WEB, name: 'web', kind: 'service', command: "sh -c 'bun run dev'", url: 'http://localhost:5173', source: SOURCE },
        { id: 'dev.harbor:compose:api', name: 'api', kind: 'service', command: "sh -c 'bun run api'", source: SOURCE }
    ]
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stopWatch: () => void;

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('launches.read', () => DOCUMENT);
    machine.answer('launches.approveSource', () => ({}));
    machine.answer('launch.start', () => {
        machine.emit('launch.approvals', { approvals: [CARD] });

        return { outcome: 'held' as const, held: [HELD], requestId: CARD.requestId };
    });
    machine.answer('launch.approve', () => {
        machine.emit('launch.approvals', { approvals: [] });

        return { accepted: true, start: { outcome: 'started' as const } };
    });
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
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

    test('ask a person before the first start, who approves the card first and then everything of the source', async () => {
        await until(() => document.querySelector('button[aria-label="Launches"]') !== null);
        await openMenu();
        await clickOn(document.querySelector('[aria-label="Launch web"]'));
        await until(() => everything().includes('Run web on this machine?'));

        expect(everything()).toContain("sh -c 'bun run dev'");
        expect(everything()).toContain('HARBOR_SERVICE=');
        expect(everything()).toContain('"Harbor", from an extension, read this from a file in the project. It asks again when that file changes.');

        await clickOn(buttonWithText('Approve all from Harbor'));
        await until(() => machine.requests('launches.approveSource').length === 1);

        const answers = machine.sent.filter(({ type }) => type === 'launch.approve' || type === 'launches.approveSource');

        // The card first, since the machine holds that yes to the command the person read.
        expect(answers.map(({ type, payload }) => [type, payload])).toEqual([
            ['launch.approve', { requestId: CARD.requestId }],
            ['launches.approveSource', { projectId: PROJECT_ID, extension: 'dev.harbor', source: 'compose' }]
        ]);
        expect(machine.requests('launch.start')).toEqual([{ projectId: PROJECT_ID, launchId: WEB }]);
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
