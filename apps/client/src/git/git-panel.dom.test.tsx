import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import {
    REQUEST_SCHEMAS,
    type GitCapabilitiesResult,
    type GitStatus,
    type GitWorkingAgent,
    type ProjectCanvasView,
    type RequestType,
    type Worktree
} from '@ruimte/contracts';
import { act } from 'react';
import { COUNTS_QUIET_MS } from '@/controllers/worktrees';
import { focusedCanvas } from '@/state/canvas';
import { useGit } from '@/state/git';
import { serverInfoOf, useServers } from '@/state/server';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, openSubmenu, until, type Mounted } from '../../testing/dom';
import { buttonWithText, chip, menuItem, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { gitStatus } from '../../testing/project-fixtures';

const FOLDER = '/work/atlas';
const API = `${FOLDER}/api`;
const WEB = `${FOLDER}/web`;
const WORKTREE = '/work/worktrees/atlas/lexer';
const TEAM = {
    id: 'g1',
    kind: 'group' as const,
    title: 'Lexer team',
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    worktree: { path: WORKTREE, branch: 'lexer' }
};
const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: [TEAM], texts: [], edges: [], layouts: [] };
// A fixed moment, so the log groups its rows the same way on every run.
const COMMITTED_AT = 1_760_000_000;
const previousTimeZone = process.env.TZ;
process.env.TZ = 'Europe/Amsterdam';

afterAll(() => {
    if (previousTimeZone === undefined) {
        delete process.env.TZ;
    } else {
        process.env.TZ = previousTimeZone;
    }
});

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function status(branch: string, behind = 0): GitStatus {
    return gitStatus({
        branch,
        upstream: `origin/${branch}`,
        behind,
        files: [{ path: 'README.md', state: 'unstaged', status: 'M', added: 1, deleted: 0, binary: false }]
    });
}

async function refreshPanel(): Promise<void> {
    await clickOn(document.body.querySelector<HTMLElement>('button[aria-label="More git actions"]'));
    await until(() => menuItem('Refresh') !== null);
    await clickOn(menuItem('Refresh'));
}

/* Main checked out with a release branch beside it, and no stashes. */
function answerRefs(): void {
    machine.answer('git.refs', () => ({
        refs: [
            { name: 'main', kind: 'local' as const, current: true, isDefault: true, at: 0 },
            { name: 'release', kind: 'local' as const, current: false, isDefault: false, at: 0 }
        ],
        current: 'main',
        stashes: []
    }));
}

/* The top of the panel while it is inside a worktree. */
function worktreeRow(): HTMLElement | null {
    return document.body.querySelector<HTMLElement>('section[aria-label="Worktree"]');
}

beforeEach(async () => {
    setSystemTime(new Date((COMMITTED_AT + 7200) * 1000));
    localStorage.clear();
    machine = new FakeMachine();
    machine.answer('git.repos', () => ({
        repos: [
            { path: API, label: 'api', kind: 'nested' as const },
            { path: WEB, label: 'web', kind: 'nested' as const }
        ],
        truncated: false
    }));
    machine.answer('git.status', ({ cwd }) => status(cwd === WORKTREE ? 'lexer' : 'main'));
    machine.answer('git.worktree-list', () => ({ worktrees: [{ path: WORKTREE, branch: 'lexer' }] }));
    machine.answer('git.log', ({ cwd }) => ({
        commits: [
            {
                hash: `${cwd}-1`,
                shortHash: 'abc1234',
                subject: cwd === API ? 'feat: api work' : cwd === WEB ? 'feat: web work' : 'feat: lexer work',
                author: 'Bas',
                at: COMMITTED_AT,
                refs: cwd === API ? ['v1.0', 'v1.1'] : []
            }
        ],
        cursor: null
    }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'git' }));
    await until(() => chip('2 repos') !== null);
});

afterEach(async () => {
    await act(async () => {
        useUi.getState().setPanel({ open: false, kind: 'git' });
        useGit.getState().setListMode('changes');
    });
    await page.unmount();
    workspace.close();
    useServers.getState().forget('fake-machine');
    setSystemTime();
});

describe('the git panel over a folder of two repositories', () => {
    test('capabilities are asked again when the writer kind changes, not for other settings, and an older answer is dropped', async () => {
        await until(() => machine.requests('git.capabilities').length > 0);

        const before = machine.requests('git.capabilities').length;
        const pending = Promise.withResolvers<GitCapabilitiesResult>();
        const identity = { ...serverInfoOf('fake-machine'), label: 'Mac' };

        machine.answer('git.capabilities', () => pending.promise);
        await act(async () => useServers.getState().setEndpoint('fake-machine', { ...identity, textModel: { provider: 'codex', model: null } }));
        await until(() => machine.requests('git.capabilities').length === before + 1);
        await act(async () =>
            useServers.getState().setEndpoint('fake-machine', { ...identity, keepAwake: 'always', textModel: { provider: 'codex', model: 'another-model' } })
        );

        expect(machine.requests('git.capabilities')).toHaveLength(before + 1);

        machine.answer('git.capabilities', () => ({ gh: false, messageProvider: 'claude', amend: true }));
        await act(async () => useServers.getState().setEndpoint('fake-machine', { ...identity, textModel: { provider: 'claude', model: null } }));

        const write = () => document.querySelector('button[aria-label="Writes for one repository at a time"]');

        await until(() => write() !== null);
        await act(async () => pending.resolve({ gh: false, messageProvider: null, amend: true }));

        expect(write()).not.toBeNull();
        expect(machine.requests('git.capabilities')).toHaveLength(before + 2);
    });

    test('an amend starts from the whole message of the last commit, and from nothing on a machine that gives only its subject', async () => {
        const amend = (): HTMLElement | null => document.body.querySelector<HTMLElement>('[role="checkbox"][aria-label="Amend"]');
        const message = (): string => document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]')!.value;
        const last = { hash: 'a1', shortHash: 'a1', subject: 'feat: api work', author: 'Bas', at: COMMITTED_AT, refs: [] };
        machine.answer('git.capabilities', () => ({ gh: false, messageProvider: null, amend: true }));
        machine.answer('git.status', ({ cwd }) => ({
            ...status('main'),
            files: cwd === API ? [{ path: 'README.md', state: 'staged' as const, status: 'M', added: 1, deleted: 0, binary: false }] : []
        }));
        await refreshPanel();
        // The machine is asked again what it can do once its writer changes.
        const identity = { ...serverInfoOf('fake-machine'), label: 'Mac' };
        await act(async () => useServers.getState().setEndpoint('fake-machine', { ...identity, textModel: { provider: 'codex', model: null } }));
        await until(() => amend() !== null);

        machine.answer('git.log', () => ({ commits: [last], cursor: null }));
        await clickOn(amend()!.closest('label'));
        expect(machine.requests('git.log').at(-1)).toEqual({ cwd: API, limit: 1, withBody: true });
        expect(message()).toBe('');
        await clickOn(amend()!.closest('label'));

        machine.answer('git.log', () => ({ commits: [{ ...last, body: 'Why it changed.\n\nRefs: #1' }], cursor: null }));
        await clickOn(amend()!.closest('label'));
        await until(() => message() !== '');
        expect(message()).toBe('feat: api work\n\nWhy it changed.\n\nRefs: #1');
    });

    test('rebasing a repository waits for the person to confirm and cancel leaves it alone', async () => {
        answerRefs();
        for (const approve of [false, true]) {
            await clickOn(chip('2 repos'));
            await openSubmenu('api');
            await openSubmenu('Branch');
            await clickOn(menuItem('Rebase onto…'));
            await until(() => buttonWithText('release') !== null);
            expect(machine.requests('git.action')).toEqual([]);
            await clickOn(buttonWithText('release'));
            await until(() => document.body.textContent?.includes('Rebase onto release?') === true || machine.requests('git.action').length > 0);
            expect(machine.requests('git.action')).toEqual([]);
            expect(document.body.textContent).toContain('Rebase onto release?');
            await clickOn(buttonWithText(approve ? 'Rebase' : 'Cancel'));
            await until(() => !document.body.textContent?.includes('Rebase onto release?'));
            if (!approve) {
                expect(machine.requests('git.action')).toEqual([]);
            }
        }
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([{ cwd: API, actionId: expect.any(String), kind: 'rebase', ref: 'release' }]);
    });

    test('the picker lists the worktrees, enters one and goes back to the project', async () => {
        await clickOn(chip('2 repos'));
        await until(() => menuItem('lexer') !== null);
        expect(menuItem('2 repos')).not.toBeNull();
        await clickOn(menuItem('lexer'));
        await until(() => chip('lexer') !== null);
        expect(chip('2 repos')).toBeNull();
        expect(worktreeRow()?.textContent).toContain('atlas');
        await clickOn(chip('lexer'));
        await until(() => menuItem('2 repos') !== null);
        await clickOn(menuItem('2 repos'));
        await until(() => chip('2 repos') !== null);
        expect(worktreeRow()).toBeNull();
    });

    for (const outcome of ['answered', 'failed'] as const) {
        test(`inspecting a worktree counts only that one, and the whole list again once it ${outcome}`, async () => {
            const parser = { path: '/work/worktrees/atlas/parser', branch: 'parser' };
            const lexer = { path: WORKTREE, branch: 'lexer', work: { changed: 0, untracked: 0, ahead: 0 } };
            const inspected = Promise.withResolvers<{ worktrees: Worktree[] }>();
            machine.answer('git.worktree-list', ({ paths }) => (paths === undefined ? { worktrees: [lexer, parser] } : inspected.promise));
            await until(() => document.body.querySelector('[role="radio"]') !== null);
            await clickOn(buttonWithText('Worktrees 1'));
            await until(() => document.body.querySelector('[aria-label="Worktree actions"]') !== null);
            await clickOn(document.body.querySelector<HTMLElement>('[aria-label="Worktree actions"]'));
            await until(() => menuItem('Inspect') !== null);
            // Past the quiet window of the count the picker asked for.
            setSystemTime(new Date(Date.now() + COUNTS_QUIET_MS));
            const before = machine.requests('git.worktree-list').length;
            await clickOn(menuItem('Inspect'));
            await until(() => machine.requests('git.worktree-list').length > before);

            expect(machine.requests('git.worktree-list').slice(before)).toEqual([{ repo: FOLDER, inspect: true, paths: [WORKTREE] }]);

            if (outcome === 'answered') {
                inspected.resolve({ worktrees: [lexer] });
            } else {
                inspected.reject(new TransportError('git-failed', 'The index is broken'));
            }

            const verdict = outcome === 'answered' ? 'Nothing to lose. It can be removed.' : 'The index is broken';
            await until(() => document.body.textContent?.includes(verdict) === true);
            await until(() => machine.requests('git.worktree-list').length === before + 2);
            expect(machine.requests('git.worktree-list').at(-1)).toEqual({ repo: FOLDER, inspect: true });

            await clickOn(buttonWithText('Close'));
            await clickOn(chip('2 repos'));
            await until(() => menuItem('lexer') !== null && menuItem('parser') !== null);
        });
    }

    test('a selection in a worktree is followed until the picker leaves it', async () => {
        await act(async () => focusedCanvas().getState().select([TEAM.id]));
        await until(() => chip('lexer') !== null);
        expect(worktreeRow()).not.toBeNull();
        await clickOn(chip('lexer'));
        await until(() => menuItem('2 repos') !== null);
        await clickOn(menuItem('2 repos'));
        await until(() => chip('2 repos') !== null);
    });

    test('a repository behind its upstream says so, and Sync brings it level', async () => {
        machine.answer('git.status', ({ cwd }) => status('main', cwd === API ? 3 : 0));
        await refreshPanel();
        await until(() => document.body.textContent?.includes('api is 3 commits behind origin') === true);
        const banner = [...document.body.querySelectorAll<HTMLElement>('[role="status"]')].find((candidate) =>
            candidate.textContent?.includes('api is 3 commits behind origin')
        );
        expect(document.body.textContent).not.toContain('web is');
        await clickOn(buttonWithText('Sync', banner));
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([expect.objectContaining({ cwd: API, kind: 'sync' })]);
    });

    test("the commit button's menu commits and pushes", async () => {
        machine.answer('git.status', ({ cwd }) => {
            const base = status('main');
            return cwd === API ? { ...base, files: [{ ...base.files[0]!, state: 'staged' as const }] } : base;
        });
        await refreshPanel();
        const field = (): HTMLTextAreaElement | null => document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]');
        await until(() => field() !== null);
        await typeInto(field()!, 'fix: the readme');
        const more = (): HTMLButtonElement | null => document.body.querySelector<HTMLButtonElement>('button[aria-label="More ways to commit"]');
        await until(() => more()?.disabled === false);
        await clickOn(more());
        await until(() => menuItem('Commit and push') !== null);
        await clickOn(menuItem('Commit and push'));
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([expect.objectContaining({ cwd: API, kind: 'commit-push' })]);
    });

    test('a repository without changes says so under its row while it is open', async () => {
        machine.answer('git.status', ({ cwd }) => (cwd === WEB ? { ...status('main'), files: [] } : status('main')));
        await refreshPanel();
        const tree = (): ShadowRoot | null => page.host.querySelector('.adecore-file-tree-host')?.shadowRoot ?? null;
        const emptyLine = (): HTMLElement | null => tree()?.querySelector<HTMLElement>('[data-empty-line="true"]') ?? null;
        await until(() => emptyLine() !== null);
        expect(emptyLine()!.querySelector<HTMLElement>('[data-item-section="content"]')?.dataset.emptyLabel).toBe('No changes');
        const repoRow = tree()!.querySelector<HTMLElement>(`[data-type="item"][data-item-path="${emptyLine()!.dataset.itemPath!.replace(/[^/]*$/, '')}"]`);
        expect(repoRow?.textContent).toContain('web');
        await clickOn(repoRow);
        await until(() => emptyLine() === null);
    });

    test('a commit row is one button, with its tags and the count of the rest as labels inside it', async () => {
        await until(() => document.body.textContent?.includes('feat: api work') === true);
        const row = [...document.body.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes('feat: api work'));
        expect(row?.textContent).toContain('v1.0');
        expect(row?.textContent).toContain('+1');
        expect(row?.querySelector('button')).toBeNull();
        expect(row?.lastElementChild?.textContent).toBe('2h');
    });

    test('the log narrows to one repository and widens again', async () => {
        await until(() => document.body.textContent?.includes('feat: web work') === true);
        expect(document.body.textContent).toContain('feat: api work');
        await clickOn(buttonWithText('All repos'));
        await until(() => menuItem('api', 'menuitemradio') !== null);
        await clickOn(menuItem('api', 'menuitemradio'));
        await until(() => !document.body.textContent?.includes('feat: web work'));
        expect(document.body.textContent).toContain('feat: api work');
        await clickOn(buttonWithText('api'));
        await until(() => menuItem('All repos', 'menuitemradio') !== null);
        await clickOn(menuItem('All repos', 'menuitemradio'));
        await until(() => document.body.textContent?.includes('feat: web work') === true);
    });

    test('a further page of the log that fails says so and can be asked again', async () => {
        const commit = (subject: string) => ({ hash: subject, shortHash: 'abc1234', subject, author: 'Bas', at: COMMITTED_AT, refs: [] });
        let reachable = false;
        machine.answer('git.log', ({ cursor }) => {
            if (cursor === undefined) {
                return { commits: [commit('feat: api work')], cursor: 'older' };
            }
            if (!reachable) {
                throw new TransportError('git-failed', 'The history is locked');
            }
            return { commits: [commit('chore: start')], cursor: null };
        });
        // Another set of repositories is what reads the log again.
        await clickOn(buttonWithText('All repos'));
        await until(() => menuItem('api', 'menuitemradio') !== null);
        await clickOn(menuItem('api', 'menuitemradio'));
        await until(() => buttonWithText('Load more') !== null);

        await clickOn(buttonWithText('Load more'));
        await until(() => useToasts.getState().toasts.length > 0);
        expect(useToasts.getState().toasts).toMatchObject([{ kind: 'error', title: 'Could not read the history.', description: 'The history is locked' }]);
        await until(() => buttonWithText('Load more') !== null);

        reachable = true;
        await clickOn(buttonWithText('Load more'));
        await until(() => document.body.textContent?.includes('chore: start') === true);
        expect(buttonWithText('Load more')).toBeNull();
    });
});

describe('an agent in a turn in the checkout', () => {
    const LEXER: GitWorkingAgent = { nodeId: 'chat-lexer', title: 'Lexer' };
    const NOTE = 'Lexer is still changing files here.';

    async function showStatus(files: GitStatus['files']): Promise<void> {
        machine.answer('git.status', ({ cwd }) => ({ ...status('main', cwd === API ? 3 : 0), files }));
        await refreshPanel();
        await until(() => buttonWithText('Sync') !== null);
    }

    /* Clicks an action or a branch of the api repository in the branch menu. */
    async function pickIn(...labels: string[]): Promise<void> {
        await clickOn(chip('2 repos'));
        await openSubmenu('api');
        for (const label of labels.slice(0, -1)) {
            await openSubmenu(label);
        }
        const last = labels.at(-1)!;
        const item = () => menuItem(last) ?? menuItem(last, 'menuitemradio');
        await until(() => item() !== null);
        await clickOn(item());
    }

    beforeEach(() => {
        answerRefs();
        machine.answer('git.workingAgents', () => ({ agents: [LEXER] }));
    });

    /* Picks the branch to merge or to rebase onto, up to the question that follows. */
    async function pickRelease(action: string): Promise<void> {
        await pickIn('Branch', action);
        await until(() => buttonWithText('release') !== null);
        await clickOn(buttonWithText('release'));
    }

    test('a merge names it, cancel merges nothing and Merge goes on', async () => {
        for (const approve of [false, true]) {
            await pickRelease('Merge branch…');
            await until(() => document.body.textContent?.includes('Merge release?') === true);
            expect(document.body.textContent).toContain(NOTE);
            expect(machine.requests('git.action')).toEqual([]);
            await clickOn(buttonWithText(approve ? 'Merge' : 'Cancel'));
            await until(() => !document.body.textContent?.includes('Merge release?'));
        }
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.workingAgents')).toEqual([{ paths: [API] }, { paths: [API] }]);
        expect(machine.requests('git.action')).toEqual([expect.objectContaining({ cwd: API, kind: 'merge', ref: 'release' })]);
    });

    test('agents without a title are counted', async () => {
        machine.answer('git.workingAgents', () => ({
            agents: [
                { nodeId: 'term-1', title: '' },
                { nodeId: 'term-2', title: '' }
            ]
        }));
        await pickIn('release');
        await until(() => document.body.textContent?.includes('Switch to release?') === true);
        expect(document.body.textContent).toContain('2 agents are still changing files here.');
    });

    test('a pull goes ahead without a question', async () => {
        await pickIn('Pull');
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([expect.objectContaining({ cwd: API, kind: 'pull' })]);
        expect(document.body.textContent).not.toContain(NOTE);
    });

    test('a switch in a clean checkout asks and stashes nothing', async () => {
        await showStatus([]);
        await pickIn('release');
        await until(() => document.body.textContent?.includes('Switch to release?') === true);
        expect(document.body.textContent).toContain(NOTE);
        expect(document.body.textContent).not.toContain('uncommitted changes');
        // An open list of branches would stand on top of the question. A closed one stays in the page here, marked as such.
        await until(() => document.querySelector('[role="menu"][data-open]') === null);
        await clickOn(buttonWithText('Switch'));
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([{ cwd: API, actionId: expect.any(String), kind: 'checkout', ref: 'release' }]);
    });

    test('a switch with uncommitted changes names it in the question it already asked', async () => {
        await pickIn('release');
        await until(() => document.body.textContent?.includes('Switch to release?') === true);
        expect(document.body.textContent).toContain('uncommitted changes');
        expect(document.body.textContent).toContain(NOTE);
        await clickOn(buttonWithText('Stash and switch'));
        await until(() => machine.requests('git.action').length === 1);
        expect(machine.requests('git.action')).toEqual([expect.objectContaining({ cwd: API, kind: 'checkout', ref: 'release', stash: true })]);
    });

    test('a rebase names it in its own question', async () => {
        await pickRelease('Rebase onto…');
        await until(() => document.body.textContent?.includes('Rebase onto release?') === true);
        expect(document.body.textContent).toContain(NOTE);
        expect(machine.requests('git.action')).toEqual([]);
    });

    test('a pull that finds both sides moved names it beside the choice', async () => {
        machine.answer('git.action', () => {
            throw new TransportError('diverged', 'main and the remote have both moved on.');
        });
        await pickIn('Pull');
        await until(() => document.body.textContent?.includes('How do you want to update main?') === true);
        expect(document.body.textContent).toContain(NOTE);
    });

    test('nobody in a turn, a question the machine fails and a machine that cannot say merge at once', async () => {
        machine.answer('git.workingAgents', () => ({ agents: [] }));
        await pickRelease('Merge branch…');
        await until(() => machine.requests('git.action').length === 1);

        machine.answer('git.workingAgents', () => {
            throw new TransportError('git-failed', 'No answer.');
        });
        await pickRelease('Merge branch…');
        await until(() => machine.requests('git.action').length === 2);

        const asked = machine.requests('git.workingAgents').length;
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'git.workingAgents'));
        await pickRelease('Merge branch…');
        await until(() => machine.requests('git.action').length === 3);
        expect(machine.requests('git.workingAgents')).toHaveLength(asked);
        expect(document.body.textContent).not.toContain('Merge release?');
    });
});
