import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { FsEntry } from '@ruimte/contracts';
import { act } from 'react';
import { closeProject, deleteProject } from '@/project/open';
import { useEndpoints } from '@/state/endpoints';
import { useFiles } from '@/state/files';
import { useFilesRoot } from '@/state/files-root';
import { useGit } from '@/state/git';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { enterWorkspace } from '@/workspace/connections';
import { forgetEndpoint } from '@/workspace/forget-endpoint';
import { clickOn, mount, until, untilUnderFakeClock, type Mounted } from '../../testing/dom';
import { buttonWithText, chip, everything, menuItem, treeRow } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { FAKE_PROJECT, openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, gitStatus, projectSummary } from '../../testing/project-fixtures';

const HERE = 'fake-machine';
const THERE = 'other-machine';
const FOLDER = FAKE_PROJECT.folder;
const SRC = `${FOLDER}/src`;
const DEEP = `${SRC}/deep`;
const WORKTREE = '/work/worktrees/lexer';
const SECOND = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();

/* Holds back every answer about files and commits until it is let through, as a slow connection does. */
class Gate {
    private held: ReturnType<typeof Promise.withResolvers<void>> | null = null;

    shut(): void {
        this.held = Promise.withResolvers<void>();
    }

    open(): void {
        this.held?.resolve();
        this.held = null;
    }

    async pass(): Promise<void> {
        await this.held?.promise;
    }
}

let gate: Gate;
let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let extra: string;
let disconnectThere: (() => void) | null = null;

function entry(path: string, kind: FsEntry['kind'] = 'file'): FsEntry {
    return { name: path.slice(path.lastIndexOf('/') + 1), path, kind, size: null, mtime: 0, hidden: false, ignored: false };
}

/* `name` is in every row and commit of this machine, so what is on screen says where it came from. */
function answerAs(target: FakeMachine, name: string): void {
    target.answer('fs.list', async ({ path }) => {
        await gate.pass();
        const entries =
            path === SRC
                ? [entry(DEEP, 'directory')]
                : path === DEEP
                  ? [entry(`${DEEP}/leaf.ts`)]
                  : path === FOLDER
                    ? [entry(SRC, 'directory'), entry(`${path}/${name}-atlas${extra}.ts`)]
                    : [entry(`${path}/${name}-${path.slice(path.lastIndexOf('/') + 1)}.ts`)];

        return { path, entries, truncated: false };
    });
    target.answer('git.repos', ({ folder }) => ({ repos: [{ path: folder, label: 'repo', kind: 'root' as const }], truncated: false }));
    target.answer('git.status', ({ cwd }) => gitStatus({ branch: cwd === WORKTREE ? 'lexer' : 'main' }));
    target.answer('git.worktree-list', () => ({ worktrees: [{ path: WORKTREE, branch: 'lexer' }] }));
    target.answer('git.log', async ({ cwd }) => {
        await gate.pass();
        const subject = `${name} commit in ${cwd}${extra}`;

        return { commits: [{ hash: subject, shortHash: 'abc1234', subject, author: 'Bas', at: 1_760_000_000, refs: [] }], cursor: null };
    });
}

/* Both projects of a machine; the panels of each start on the panel that is up now, with `src` and `src/deep` left open. */
function answerProjects(target: FakeMachine): void {
    target.answer('project.open', ({ projectId }) => ({
        summary: projectId === SECOND.projectId ? SECOND : FAKE_PROJECT,
        document: { version: 3 as const, rev: 1, name: 'Project', color: FAKE_PROJECT.color, views: [MAIN] },
        local: { activeViewId: MAIN.id, views: {} }
    }));
}

async function show(kind: 'files' | 'git'): Promise<void> {
    await act(async () => useUi.getState().setPanel({ open: true, kind }));
}

/* Another panel in its place, since a column that slides shut keeps its panel until a transition that this page never ends. */
async function leavePanel(): Promise<void> {
    await import('@/language/ProblemsPanel');
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'problems' }));
    // The panel before it stands until this one is drawn.
    await until(() => shows('No problems in the open files.'));
}

async function openOn(endpointId: string, projectId: string, kind: 'files' | 'git'): Promise<void> {
    await act(async () => enterWorkspace(endpointId, { projectId }));
    await show(kind);
}

function shows(text: string): boolean {
    return everything().includes(text);
}

beforeEach(async () => {
    localStorage.clear();
    extra = '';
    gate = new Gate();
    machine = new FakeMachine();
    answerAs(machine, 'near');
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    answerProjects(machine);
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    jest.useRealTimers();
    gate.open();
    await act(async () => useUi.getState().setPanel({ open: false }));
    await page.unmount();
    workspace.close();
    disconnectThere?.();
    disconnectThere = null;
    useEndpoints.getState().remove(THERE);
    useFilesRoot.setState({ picked: {} });
    useGit.getState().setListMode('changes');
    useGit.setState({ logRepos: {} });
});

function addOtherMachine(): FakeMachine {
    const there = new FakeMachine();
    answerAs(there, 'far');
    answerProjects(there);
    const known = useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === HERE)!;
    useEndpoints.getState().add({ ...known, id: THERE, label: 'Other machine', daemonId: THERE });
    disconnectThere = connectFakeMachine(there, THERE);

    return there;
}

describe('the files panel opened again', () => {
    test('shows the tree it had at once and brings in what changed behind it', async () => {
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);
        await leavePanel();
        extra = '-new';
        gate.shut();

        await show('files');
        expect(treeRow('near-atlas.ts')).not.toBeNull();

        await act(async () => gate.open());
        await until(() => treeRow('near-atlas-new.ts') !== null);
        expect(treeRow('near-atlas.ts')).toBeNull();
    });

    test('draws the folders that were left open together the first time', async () => {
        const deep = Promise.withResolvers<void>();
        useFiles.getState().setExpandedDirs(['src', 'src/deep']);
        machine.answer('fs.list', async ({ path }) => {
            if (path === DEEP) {
                await deep.promise;
            }

            return {
                path,
                entries: path === FOLDER ? [entry(SRC, 'directory')] : path === SRC ? [entry(DEEP, 'directory')] : [entry(`${DEEP}/leaf.ts`)],
                truncated: false
            };
        });
        jest.useFakeTimers();
        await show('files');
        await untilUnderFakeClock(() => machine.requests('fs.list').some(({ path }) => path === DEEP));
        expect(treeRow('src/')).toBeNull();

        await act(async () => deep.resolve());
        await untilUnderFakeClock(() => treeRow('src/deep/leaf.ts') !== null);
    });

    test('reads the root again when it changed while a deep folder still held the first tree back', async () => {
        const deep = Promise.withResolvers<void>();
        let name = 'first';
        useFiles.getState().setExpandedDirs(['src', 'src/deep']);
        machine.answer('fs.list', async ({ path }) => {
            const answered = name;

            if (path === DEEP) {
                await deep.promise;
            }

            const entries = path === FOLDER ? [entry(SRC, 'directory'), entry(`${FOLDER}/${answered}.ts`)] : path === SRC ? [entry(DEEP, 'directory')] : [];

            return { path, entries, truncated: false };
        });
        jest.useFakeTimers();
        await show('files');
        // The first look and the one after the watch stands both have their answer about the root.
        await untilUnderFakeClock(() => machine.requests('fs.list').filter(({ path }) => path === DEEP).length === 2);
        name = 'second';
        await act(async () => machine.emit('fs.changed', { root: FOLDER, paths: [FOLDER] }));

        await act(async () => deep.resolve());
        await untilUnderFakeClock(() => treeRow('second.ts') !== null);
        expect(treeRow('first.ts')).toBeNull();
    });

    test('says so when the folder it remembers can no longer be read, and Try again reads it', async () => {
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);
        await leavePanel();
        machine.answer('fs.list', () => {
            throw new TransportError('not-found', 'This folder is gone.');
        });

        await show('files');
        await until(() => shows('This folder is gone.'));
        expect(treeRow('near-atlas.ts')).toBeNull();

        answerAs(machine, 'near');
        await clickOn(buttonWithText('Try again'));
        await until(() => treeRow('near-atlas.ts') !== null);
        expect(shows('This folder is gone.')).toBe(false);
    });

    test('asks another machine nothing about a folder that changed on the one before', async () => {
        const there = addOtherMachine();
        gate.shut();
        await show('files');
        await until(() => machine.requests('fs.list').length === 2);
        await act(async () => machine.emit('fs.changed', { root: FOLDER, paths: [FOLDER] }));

        await openOn(THERE, SECOND.projectId, 'files');
        await act(async () => gate.open());
        await until(() => treeRow('far-borealis.ts') !== null);
        expect(there.requests('fs.list').filter(({ path }) => path === FOLDER)).toEqual([]);
    });

    test('checks its folder anew on every return, also when the worktree in between never answered', async () => {
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);
        machine.answer('fs.list', async ({ path }) => {
            if (path === FOLDER) {
                throw new TransportError('not-found', 'This folder is gone.');
            }

            return new Promise(() => undefined);
        });

        await clickOn(chip('main'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => shows('Reading lexer'));
        await clickOn(buttonWithText('Project'));
        await until(() => shows('This folder is gone.'));
        expect(treeRow('near-atlas.ts')).toBeNull();
    });

    test('an older answer that comes in last does not replace a newer one', async () => {
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);
        const older = Promise.withResolvers<void>();
        let name = 'older';
        machine.answer('fs.list', async ({ path }) => {
            const answered = name;

            if (answered === 'older') {
                await older.promise;
            }

            return { path, entries: [entry(`${path}/${answered}.ts`)], truncated: false };
        });
        await act(async () => machine.emit('fs.changed', { root: FOLDER, paths: [FOLDER] }));
        name = 'newer';
        await act(async () => machine.emit('fs.changed', { root: FOLDER, paths: [FOLDER] }));
        await until(() => treeRow('newer.ts') !== null);

        await act(async () => older.resolve());
        expect(treeRow('newer.ts')).not.toBeNull();
        expect(treeRow('older.ts')).toBeNull();
    });

    test('never shows the tree of another worktree, project or machine', async () => {
        addOtherMachine();
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);

        gate.shut();
        await clickOn(chip('main'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => chip('lexer') !== null);
        expect(treeRow('near-atlas.ts')).toBeNull();
        await act(async () => gate.open());
        await until(() => treeRow('near-lexer.ts') !== null);

        gate.shut();
        await clickOn(buttonWithText('Project'));
        expect(treeRow('near-atlas.ts')).not.toBeNull();
        expect(treeRow('near-lexer.ts')).toBeNull();

        await openOn(HERE, SECOND.projectId, 'files');
        expect(treeRow('near-atlas.ts')).toBeNull();
        await act(async () => gate.open());
        await until(() => treeRow('near-borealis.ts') !== null);

        gate.shut();
        await openOn(HERE, FAKE_PROJECT.projectId, 'files');
        expect(treeRow('near-atlas.ts')).not.toBeNull();
        expect(treeRow('near-borealis.ts')).toBeNull();

        // The same project folder on another machine.
        await openOn(THERE, FAKE_PROJECT.projectId, 'files');
        expect(treeRow('near-atlas.ts')).toBeNull();
        await act(async () => gate.open());
        await until(() => treeRow('far-atlas.ts') !== null);
        expect(treeRow('near-atlas.ts')).toBeNull();
    });
});

describe('the commit log opened again', () => {
    test('shows the commits it had at once and brings in the new ones behind it', async () => {
        await show('git');
        await until(() => shows(`near commit in ${FOLDER}`));
        await leavePanel();
        extra = ' anew';
        gate.shut();

        await show('git');
        expect(shows(`near commit in ${FOLDER}`)).toBe(true);
        expect(shows('anew')).toBe(false);

        await act(async () => gate.open());
        await until(() => shows(`near commit in ${FOLDER} anew`));
    });

    test('keeps the commits it had when reading fails, says so, and reads again on Try again', async () => {
        const answerPaged = (subject: string): void =>
            machine.answer('git.log', ({ cursor }) => ({
                commits: [{ hash: subject, shortHash: 'abc1234', subject, author: 'Bas', at: 1_760_000_000, refs: [] }],
                cursor: cursor === undefined ? 'older' : null
            }));
        answerPaged('feat: before');
        await show('git');
        await until(() => buttonWithText('Load more') !== null);
        await leavePanel();
        machine.answer('git.log', () => {
            throw new TransportError('git-failed', 'The history is locked');
        });

        await show('git');
        await until(() => shows('Could not read the history.'));
        expect(shows('feat: before')).toBe(true);
        expect(buttonWithText('Load more')).toBeNull();

        answerPaged('feat: after');
        await clickOn(buttonWithText('Try again'));
        await until(() => shows('feat: after'));
        expect(shows('feat: before')).toBe(false);
        expect(shows('Could not read the history.')).toBe(false);
        expect(buttonWithText('Load more')).not.toBeNull();
    });

    describe('over two repositories', () => {
        const API = `${FOLDER}/api`;
        const WEB = `${FOLDER}/web`;
        let round: string;
        let failing: string | null;

        const pickRepo = async (from: string, to: string): Promise<void> => {
            // The menu of the pick before may still be closing.
            await until(() => buttonWithText(from) !== null && menuItem(to, 'menuitemradio') === null);
            await clickOn(buttonWithText(from));
            await until(() => menuItem(to, 'menuitemradio') !== null);
            await clickOn(menuItem(to, 'menuitemradio'));
        };

        beforeEach(async () => {
            round = 'first';
            failing = null;
            machine.answer('git.repos', () => ({
                repos: [
                    { path: API, label: 'api', kind: 'nested' as const },
                    { path: WEB, label: 'web', kind: 'nested' as const }
                ],
                truncated: false
            }));
            machine.answer('git.log', async ({ cwd }) => {
                await gate.pass();

                if (cwd === failing) {
                    throw new TransportError('git-failed', 'The history is locked');
                }

                const subject = `${round} of ${cwd}`;

                return { commits: [{ hash: subject, shortHash: 'abc1234', subject, author: 'Bas', at: 1_760_000_000, refs: [] }], cursor: null };
            });
            await show('git');
            await until(() => shows(`first of ${API}`) && shows(`first of ${WEB}`));
        });

        test('keeps the latest page of each, whichever of them failed', async () => {
            await leavePanel();
            round = 'second';
            failing = WEB;
            await show('git');
            await until(() => shows(`second of ${API}`));
            expect(shows(`first of ${WEB}`)).toBe(true);

            round = 'third';
            failing = API;
            await clickOn(buttonWithText('Try again'));
            await until(() => shows(`third of ${WEB}`));
            expect(shows(`second of ${API}`)).toBe(true);
            expect(shows('Could not read the history.')).toBe(true);
        });

        test('still says a page could not be read when the panel opens again', async () => {
            await leavePanel();
            failing = WEB;
            await show('git');
            await until(() => shows('Could not read the history.'));
            await leavePanel();
            gate.shut();

            await show('git');
            expect(shows(`first of ${WEB}`)).toBe(true);
            expect(shows('Could not read the history.')).toBe(true);

            failing = null;
            await act(async () => gate.open());
            await until(() => !shows('Could not read the history.'));
        });

        test('a further page that comes in after a return does not replace the log read since', async () => {
            const older = Promise.withResolvers<void>();
            machine.answer('git.log', async ({ cwd, cursor }) => {
                const answered = round;

                if (cursor !== undefined) {
                    await older.promise;
                }

                const subject = cursor === undefined ? `${answered} of ${cwd}` : `older of ${cwd}`;

                return { commits: [{ hash: subject, shortHash: 'abc1234', subject, author: 'Bas', at: 1_760_000_000, refs: [] }], cursor: 'older' };
            });
            await pickRepo('All repos', 'api');
            await until(() => buttonWithText('Load more') !== null);
            await clickOn(buttonWithText('Load more'));
            await pickRepo('api', 'web');
            await until(() => shows(`first of ${WEB}`) && !shows(`first of ${API}`));
            round = 'second';
            await pickRepo('web', 'api');
            await until(() => shows(`second of ${API}`));

            await act(async () => older.resolve());
            await until(() => buttonWithText('Load more') !== null);
            expect(shows(`second of ${API}`)).toBe(true);
            expect(shows(`first of ${API}`)).toBe(false);
        });
    });

    test('never shows the commits of another worktree, project or machine', async () => {
        addOtherMachine();
        await show('git');
        await until(() => shows(`near commit in ${FOLDER}`));

        gate.shut();
        await clickOn(chip('main'));
        await until(() => menuItem('lexer') !== null);
        await clickOn(menuItem('lexer'));
        await until(() => chip('lexer') !== null);
        expect(shows('near commit in')).toBe(false);
        await act(async () => gate.open());
        await until(() => shows(`near commit in ${WORKTREE}`));

        gate.shut();
        await openOn(HERE, SECOND.projectId, 'git');
        expect(shows('near commit in')).toBe(false);
        await act(async () => gate.open());
        await until(() => shows(`near commit in ${SECOND.folder}`));

        gate.shut();
        await openOn(THERE, SECOND.projectId, 'git');
        expect(shows('near commit in')).toBe(false);
        await act(async () => gate.open());
        await until(() => shows(`far commit in ${SECOND.folder}`));
        expect(shows('near commit in')).toBe(false);
    });
});

describe('a panel starts from nothing', () => {
    const readBoth = async (): Promise<void> => {
        await show('files');
        await until(() => treeRow('near-atlas.ts') !== null);
        await show('git');
        await until(() => shows(`near commit in ${FOLDER}`));
    };

    const expectNothingKept = async (): Promise<void> => {
        gate.shut();
        await openOn(HERE, FAKE_PROJECT.projectId, 'files');
        await until(() => shows('Reading atlas'));
        expect(treeRow('near-atlas.ts')).toBeNull();
        await show('git');
        expect(shows('near commit in')).toBe(false);
    };

    test('once its project was closed', async () => {
        await readBoth();
        await act(async () => closeProject());
        await expectNothingKept();
    });

    test('once its project was deleted from another one', async () => {
        await readBoth();
        await act(async () => enterWorkspace(HERE, { projectId: SECOND.projectId }));
        await act(async () => deleteProject(HERE, FAKE_PROJECT.projectId, false, null));
        await expectNothingKept();
    });

    test('once its machine was forgotten', async () => {
        const known = useEndpoints.getState().endpoints.find((endpoint) => endpoint.id === HERE)!;
        await readBoth();
        await act(async () => forgetEndpoint(HERE));
        useEndpoints.getState().add(known);
        const disconnect = connectFakeMachine(machine, HERE);
        await expectNothingKept();
        await act(async () => gate.open());
        disconnect();
    });
});
