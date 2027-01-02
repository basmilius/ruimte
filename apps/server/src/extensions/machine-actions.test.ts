import { describe, expect, test } from 'bun:test';
import { EXTENSION_FILE_MAX_BYTES, extensionActionOutputOf, extensionActionOutputToWire, type Artifact, type ArtifactVersion } from '@ruimte/contracts';
import type { ExtensionPublishInput } from '../artifacts/artifacts.ts';
import { outputOf, runMachineAction, type ExecuteAction, type MachineActionPorts, type PublishFiles } from './machine-actions.ts';
import { ExtensionRefusal } from './refusal.ts';

const NOTHING: Omit<MachineActionPorts, 'execute'> = {
    publish: async () => {
        throw new Error('No Output here');
    },
    readCapture: async (path) => {
        throw new Error(`No picture at ${path}`);
    },
    checkFile: async (path) => {
        throw new Error(`No file at ${path}`);
    }
};

describe('runMachineAction', () => {
    test('hands the action ids for refs and answers the picture, beside where it is for a client of the last release', async () => {
        const asked: unknown[] = [];
        const read: string[] = [];
        const execute = (async (action: string, input: unknown) => {
            asked.push({ action, input });

            return { nodeId: 'browser-1', open: true, page: null, error: null, path: '/tmp/shot.png' };
        }) as ExecuteAction;
        const readCapture = async (path: string) => {
            read.push(path);

            return new Uint8Array([137, 80, 78, 71]);
        };
        const output = await runMachineAction('browser.screenshot', { node: { id: 'browser-1' } }, { ...NOTHING, execute, readCapture });

        expect(output).toEqual({ node: { id: 'browser-1' }, open: true, page: null, error: null, path: '/tmp/shot.png', png: 'iVBORw==' });
        expect(extensionActionOutputOf('browser.screenshot', output)).toEqual({
            node: { id: 'browser-1' },
            open: true,
            page: null,
            error: null,
            png: new Uint8Array([137, 80, 78, 71])
        });
        expect(asked).toEqual([{ action: 'browser.screenshot', input: { nodeId: 'browser-1' } }]);
        expect(read).toEqual(['/tmp/shot.png']);
    });

    test('reads no picture for a page nobody has open', async () => {
        const execute = (async () => ({ nodeId: 'browser-1', open: false, page: null, error: null, path: null })) as ExecuteAction;

        expect(await runMachineAction('browser.screenshot', { node: { id: 'browser-1' } }, { ...NOTHING, execute })).toMatchObject({
            png: null,
            path: null
        });
    });

    test('runs what a client of the last release asks with a bare id as what one of today asks with a ref', async () => {
        const asked: unknown[] = [];
        const execute = (async (action: string, input: unknown) => {
            asked.push({ action, input });

            return { launchId: 'web', name: 'Web', routineId: 'nightly', title: 'Nightly', runId: 'run-1' };
        }) as ExecuteAction;

        await runMachineAction('launch.start', { launch: 'web' }, { ...NOTHING, execute });
        await runMachineAction('launch.start', { launch: { id: 'web' } }, { ...NOTHING, execute });
        await runMachineAction('routine.run', { routine: 'nightly' }, { ...NOTHING, execute });
        await runMachineAction('routine.run', { routine: { id: 'nightly' } }, { ...NOTHING, execute });

        expect(asked).toEqual([
            { action: 'launch.start', input: { launch: 'web' } },
            { action: 'launch.start', input: { launch: 'web' } },
            { action: 'routine.run', input: { routineId: 'nightly' } },
            { action: 'routine.run', input: { routineId: 'nightly' } }
        ]);
    });

    test('says of a chat what it runs on and that something waits in it, without a word of what waits or what is queued', async () => {
        const asked: unknown[] = [];
        const execute = (async (action: string, input: unknown) => {
            asked.push({ action, input });

            return {
                chatId: 'chat-1',
                chat: 'Import',
                provider: 'claude',
                model: 'sonnet',
                options: {},
                runtimeMode: 'supervised',
                status: 'needs-you',
                working: true,
                open: true,
                queue: [{ messageId: 'q1', text: 'Then deploy with the token' }],
                questions: [{ requestId: 'r2', itemId: 'i2', optional: false, questions: [{ questionId: 'q', header: 'Which', question: 'Which branch?' }] }],
                approvals: [{ requestId: 'r1', tool: 'Bash', description: 'Deploy the shop' }],
                subagents: [{ toolUseId: 't1', title: 'Scout', status: 'running', stoppable: false }],
                tasks: [{ taskId: 'bg-1', kind: 'shell', description: 'Dev server', command: null }],
                lastTurnId: 'turn-1',
                forkOf: null
            };
        }) as ExecuteAction;
        const state = await runMachineAction('chat.inspect', { chat: { id: 'chat-1' } }, { ...NOTHING, execute });

        expect(state).toEqual({
            id: 'chat-1',
            title: 'Import',
            provider: 'claude',
            model: 'sonnet',
            mode: 'supervised',
            working: true,
            queued: 1,
            // An approval comes first: it is what holds the turn.
            waitsOn: 'approval',
            subagents: 1,
            background: 1
        });
        expect(asked).toEqual([{ action: 'chat.inspect', input: { chatId: 'chat-1' } }]);
        expect(JSON.stringify(state)).not.toMatch(/Deploy|branch|token|r1|r2|Dev server/);
        await expect(runMachineAction('chat.inspect', {}, { ...NOTHING, execute })).rejects.toMatchObject({ code: 'invalid-input' });
    });

    test('adds and changes a launch without saying which file it lives in, and lists each launch with its source', async () => {
        const asked: unknown[] = [];
        const execute = (async (action: string, input: unknown) => {
            asked.push({ action, input });

            return action === 'launch.list'
                ? {
                      launches: [
                          { launchId: 'dev.harbor:compose:web', name: 'web', source: 'Harbor' },
                          { launchId: 'dev', name: 'Dev' }
                      ]
                  }
                : { launchId: 'web', name: 'Web', kind: 'service', shared: false };
        }) as ExecuteAction;
        const added = { name: 'Web', kind: 'service', command: 'bun dev', env: { PORT: '5173' } };

        expect(await runMachineAction('launch.create', added, { ...NOTHING, execute })).toEqual({ id: 'web', name: 'Web' });
        expect(await runMachineAction('launch.edit', { launch: { id: 'web' }, env: { PORT: null } }, { ...NOTHING, execute })).toEqual({
            id: 'web',
            name: 'Web'
        });
        expect(await runMachineAction('launch.list', {}, { ...NOTHING, execute })).toEqual({
            launches: [
                { id: 'dev.harbor:compose:web', name: 'web', source: 'Harbor' },
                { id: 'dev', name: 'Dev', source: null }
            ]
        });
        expect(asked.slice(0, 2)).toEqual([
            { action: 'launch.create', input: added },
            { action: 'launch.edit', input: { launch: 'web', env: { PORT: null } } }
        ]);
        // Which file a launch lives in is for the person to choose.
        await expect(runMachineAction('launch.create', { ...added, shared: true }, { ...NOTHING, execute })).rejects.toMatchObject({
            code: 'invalid-input'
        });
        await expect(runMachineAction('launch.create', { name: 'Web', kind: 'daemon' }, { ...NOTHING, execute })).rejects.toMatchObject({
            code: 'invalid-input'
        });

        // A group names its members by ref, and the action takes their ids.
        await runMachineAction('launch.create', { name: 'All', kind: 'group', members: [{ id: 'web' }, { id: 'api' }] }, { ...NOTHING, execute });

        expect(asked.at(-1)).toEqual({ action: 'launch.create', input: { name: 'All', kind: 'group', members: ['web', 'api'] } });
    });

    test('lists the members of a group by ref, as a group takes them, while the machine sends their ids', () => {
        const sent = {
            launches: [
                { id: 'all', source: 'shared', members: ['web', 'api'] },
                { id: 'web', source: 'shared', members: [] }
            ]
        };
        const read = {
            launches: [
                { id: 'all', source: 'shared', members: [{ id: 'web' }, { id: 'api' }] },
                { id: 'web', source: 'shared', members: [] }
            ]
        };

        expect(extensionActionOutputOf('launch.list', sent)).toEqual(read);
        expect(extensionActionOutputToWire('launch.list', read)).toEqual(sent);
    });

    test('answers a page it drove with the node alone, since where the page stands is for browser.read', async () => {
        const execute = (async () => ({
            nodeId: 'browser-1',
            open: true,
            page: { url: 'https://example.com/private', title: 'Inbox', loading: false, canGoBack: true, canGoForward: false },
            error: null,
            assigned: null
        })) as ExecuteAction;

        for (const action of ['browser.navigate', 'browser.back', 'browser.forward', 'browser.reload']) {
            const input = action === 'browser.navigate' ? { node: { id: 'browser-1' }, url: 'https://example.com' } : { node: { id: 'browser-1' } };

            expect({ action, output: await runMachineAction(action, input, { ...NOTHING, execute }) }).toEqual({
                action,
                output: { node: { id: 'browser-1' } }
            });
        }
    });

    test('reads a version of Output by ref, and by the bare id a client from before the ref still sends', async () => {
        const asked: unknown[] = [];
        const execute = (async (_action: string, input: unknown) => {
            asked.push(input);

            return {
                artifact: { artifactId: 'report', title: 'Report', kind: 'report', createdAt: 1 },
                version: { versionId: 'v2', number: 2 },
                file: { name: 'a.txt', mime: 'text/plain', size: 1 },
                text: 'a',
                truncated: false
            };
        }) as ExecuteAction;

        await runMachineAction('artifact.read', { artifact: { id: 'report' }, version: { id: 'v2' } }, { ...NOTHING, execute });
        await runMachineAction('artifact.read', { artifact: { id: 'report' }, version: 'v2' }, { ...NOTHING, execute });

        expect(asked).toEqual([
            { artifactId: 'report', versionId: 'v2' },
            { artifactId: 'report', versionId: 'v2' }
        ]);
    });

    test('hands an action no file that `files` refuses, whichever field names it', async () => {
        const ran: unknown[] = [];
        const execute = (async (action: string) => {
            ran.push(action);

            return { nodeId: 'phone-1', servers: [], contents: null };
        }) as ExecuteAction;
        const checkFile = async (path: string) => {
            if (path.startsWith('.git/')) {
                throw new ExtensionRefusal('refused', 'Closed');
            }

            return path === 'gone.ts' ? ('missing' as const) : ('file' as const);
        };
        const ports = { ...NOTHING, execute, checkFile };
        const device = { node: { id: 'phone-1' } };
        const at = { line: 1, column: 1 };

        await expect(runMachineAction('device.install', { ...device, path: '.git/App.app' }, ports)).rejects.toMatchObject({ code: 'refused' });
        await expect(runMachineAction('device.media', { ...device, paths: ['a.png', 'gone.ts'] }, ports)).rejects.toMatchObject({ code: 'not-found' });
        await expect(runMachineAction('language.hover', { path: '.git/config', at }, ports)).rejects.toMatchObject({ code: 'refused' });
        expect(ran).toEqual([]);

        await runMachineAction('device.media', { ...device, paths: ['a.png'] }, ports);
        await runMachineAction('language.hover', { path: 'src/a.ts', at }, ports);
        expect(ran).toEqual(['device.media', 'language.hover']);
    });

    test('answers a recording as its bytes and never as where it is, up to what one frame carries', async () => {
        const execute = (async () => ({ nodeId: 'phone-1', device: 'Phone', path: '/tmp/a.mp4' })) as ExecuteAction;
        const input = { node: { id: 'phone-1' }, seconds: 5 };
        const sized = (size: number) => ({ ...NOTHING, execute, readCapture: async () => new Uint8Array(size) });

        expect(await runMachineAction('device.record', input, sized(3))).toEqual({ node: { id: 'phone-1' }, mp4: 'AAAA' });
        await expect(runMachineAction('device.record', input, sized(EXTENSION_FILE_MAX_BYTES + 1))).rejects.toMatchObject({ code: 'limit' });
    });

    test('counts a place outside the project and one `files` keeps closed, and names neither', async () => {
        const span = { line: 1, column: 1, endLine: 1, endColumn: 4 };
        const paths = ['src/a.ts', '/Users/bas/secret.ts', '../other/b.ts', '.git/config'];
        const execute = (async () => ({
            servers: [{ kind: 'typescript', state: 'ready' }],
            locations: paths.map((path) => ({ ...span, path, text: 'const token' }))
        })) as unknown as ExecuteAction;

        expect(
            await runMachineAction(
                'language.definition',
                { path: 'src/a.ts', at: { line: 1, column: 1 } },
                { ...NOTHING, execute, checkFile: async () => 'file' }
            )
        ).toEqual({ servers: [{ kind: 'typescript', state: 'ready', message: null }], locations: [{ ...span, path: 'src/a.ts' }], outside: 3 });
    });

    test('refuses a name outside the list, and an input of the wrong shape as an argument error', async () => {
        const execute = (async () => ({})) as ExecuteAction;

        await expect(runMachineAction('session.write', {}, { ...NOTHING, execute })).rejects.toMatchObject({ code: 'not-found' });
        await expect(runMachineAction('launch.start', { name: 'web' }, { ...NOTHING, execute })).rejects.toMatchObject({ code: 'invalid-input' });
    });
});

describe('an extension publishing to Output', () => {
    const execute = (async () => {
        throw new Error('Not an action of the machine');
    }) as ExecuteAction;

    test('sends its files with the call, as text or base64, and reads back the artifact and its version', async () => {
        const published: ExtensionPublishInput[] = [];
        const publish: PublishFiles = async (input) => {
            published.push(input);

            return {
                artifact: { artifactId: 'artifact-1', title: 'Weekly', kind: 'report', key: 'weekly', createdAt: 1 } as Artifact,
                version: { versionId: 'version-1', number: 1 } as ArtifactVersion,
                result: { existing: false }
            };
        };
        const input = {
            files: [
                { name: 'weekly.md', text: '# Weekly' },
                { name: 'data.bin', base64: Buffer.from([1, 2, 3]).toString('base64') }
            ],
            title: 'Weekly',
            key: 'weekly'
        };

        expect(await runMachineAction('artifact.publish', input, { ...NOTHING, execute, publish })).toEqual({
            artifact: { id: 'artifact-1', title: 'Weekly', kind: 'report', key: 'weekly', createdAt: 1 },
            version: { id: 'version-1', number: 1 },
            existing: false
        });
        expect(published.map(({ files, title, key }) => ({ files: files.map((file) => [file.name, [...file.bytes]]), title, key }))).toEqual([
            {
                files: [
                    ['weekly.md', [...new TextEncoder().encode('# Weekly')]],
                    ['data.bin', [1, 2, 3]]
                ],
                title: 'Weekly',
                key: 'weekly'
            }
        ]);
        expect(published[0]?.requestId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    });

    test('names a file of a worktree that files never reaches, without what is in it', async () => {
        const fileOf = (path: string) => ({ path, diff: '+secret\n', added: 1, deleted: 0 });
        const execute = (async () => ({
            branch: 'topic',
            from: 'main',
            files: [fileOf('notes.md'), fileOf('.ruimte/project.json'), fileOf('packages/lib/.ruimte/project.json'), fileOf('../secret.md')]
        })) as unknown as ExecuteAction;
        const { files } = (await runMachineAction('worktree.diff', { branch: 'topic' }, { ...NOTHING, execute })) as {
            files: { path: string; diff: string; added: number }[];
        };

        expect(files.map(({ path, diff, added }) => [path, diff, added])).toEqual([
            ['notes.md', '+secret\n', 1],
            ['.ruimte/project.json', '', 1],
            ['packages/lib/.ruimte/project.json', '', 1],
            ['../secret.md', '', 1]
        ]);
    });

    test('refuses an upload it cannot send, and more than one frame carries', async () => {
        const upload = { upload: 'u', files: [{ name: 'a.txt', size: 1 }], requestId: 'r' };
        const large = { files: [{ name: 'a.txt', text: 'x'.repeat(2 * 1024 * 1024 + 1) }] };

        await expect(runMachineAction('artifact.publish', upload, { ...NOTHING, execute })).rejects.toMatchObject({ code: 'invalid-input' });
        await expect(runMachineAction('artifact.publish', large, { ...NOTHING, execute })).rejects.toMatchObject({ code: 'limit' });
    });
});

describe('outputOf', () => {
    test('a failed action answers the code an extension reads, and one that waits on a person is refused', () => {
        expect(() => outputOf({ status: 'failed', action: 'launch.start', error: { code: 'no-launch', message: 'No launch web' } })).toThrow(
            expect.objectContaining({ code: 'not-found', message: 'No launch web' })
        );
        expect(() => outputOf({ status: 'needs_confirmation', action: 'launch.start', confirmationToken: 'token', confirmation: {} as never })).toThrow(
            expect.objectContaining({ code: 'refused' })
        );
    });
});
