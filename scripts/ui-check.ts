import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEV_PORT, devRuimteHome } from '../packages/service/src/runtime.ts';
import { staleChecks, type CheckProject } from './ui-check-stale.ts';

/*
 * Readies a check of UI work in Ruimte Dev: says whether ADE CORE is linked, checks that the dev machine of this
 * checkout answers, opens a throwaway project there for the agent to work in, and removes those of earlier checks.
 * It starts nothing itself; the `ui-check` skill restarts the dev launch first, so the window runs the code just written.
 * Usage: bun run ui-check
 */

const REQUEST_TIMEOUT_MS = 10_000;

const home = devRuimteHome();

interface Reply {
    id: string;
    ok: boolean;
    result?: { summary?: { projectId?: string; name?: string }; projects?: CheckProject[] };
    error?: { code: string; message: string };
}

function stamp(): string {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
}

async function adecoreLine(): Promise<string> {
    const child = Bun.spawn(['bun', 'scripts/adecore.ts', 'status', '--brief'], { stdout: 'pipe', stderr: 'ignore' });
    const text = (await new Response(child.stdout).text()).trim();

    return text === '' ? 'ADE CORE: unknown' : text;
}

/* One request over the dev machine's socket, authenticated as a process of this Mac with its local secret. */
function request(secret: string, type: string, payload: unknown): Promise<Reply> {
    return new Promise((resolve, reject) => {
        // Bun's WebSocket takes headers, the DOM's type does not.
        const options = { headers: { authorization: `Bearer ${secret}` } };
        const socket = new WebSocket(`ws://127.0.0.1:${DEV_PORT}/ws`, options as unknown as string[]);
        const timer = setTimeout(() => {
            socket.close();
            reject(new Error(`the dev machine did not answer ${type} within ${REQUEST_TIMEOUT_MS / 1000} s`));
        }, REQUEST_TIMEOUT_MS);

        socket.onopen = () => socket.send(JSON.stringify({ id: '1', type, payload }));
        socket.onerror = () => {
            clearTimeout(timer);
            reject(new Error(`no dev machine on port ${DEV_PORT}; restart the dev launch first`));
        };
        socket.onmessage = (message) => {
            const frame = JSON.parse(String(message.data)) as Reply;

            if (frame.id !== '1') {
                return;
            }

            clearTimeout(timer);
            socket.close();
            resolve(frame);
        };
    });
}

/* Removes the projects and folders of earlier checks, and answers how many. */
async function cleanUp(secret: string, root: string): Promise<number> {
    const listed = await request(secret, 'project.list', {});

    if (!listed.ok) {
        throw new Error(`${listed.error?.code} ${listed.error?.message}`);
    }

    const folders = await Promise.all(
        (await readdir(root)).map(async (entry) => {
            const folder = join(root, entry);

            return { folder, modifiedAt: (await stat(folder)).mtimeMs };
        })
    );

    const stale = staleChecks(root, listed.result?.projects ?? [], folders, Date.now());

    for (const { folder, projectId } of stale) {
        if (projectId !== null) {
            const deleted = await request(secret, 'project.delete', { projectId, removeFiles: false });

            if (!deleted.ok) {
                throw new Error(`${deleted.error?.code} ${deleted.error?.message}`);
            }
        }

        await rm(folder, { recursive: true, force: true });
    }

    return stale.length;
}

const secret = (await readFile(join(home, 'local.key'), 'utf8').catch(() => '')).trim();

if (secret === '') {
    console.error(`No local secret in ${home}; the dev machine has not run yet. Restart the dev launch first.`);
    process.exit(1);
}

const name = stamp();
const root = join(tmpdir(), 'ruimte-ui-check');
const folder = join(root, name);

await mkdir(folder, { recursive: true });

const opened = await request(secret, 'project.open', { folder, name: `UI check ${name}` }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
});

if (!opened.ok) {
    console.error(`The dev machine refused the project: ${opened.error?.code} ${opened.error?.message}`);
    process.exit(1);
}

// The new project is open by now, so a clean-up that fails is only worth a line.
await cleanUp(secret, root).then(
    (count) => console.log(`cleaned\t${count} earlier checks`),
    (error: unknown) => console.warn(`Cleaning up earlier checks failed: ${error instanceof Error ? error.message : String(error)}`)
);

console.log(await adecoreLine());
console.log(`project\t${opened.result?.summary?.name ?? '-'}\t${opened.result?.summary?.projectId ?? '-'}\t${folder}`);
console.log('app\tRuimte Dev (app.ruimte.desktop.dev); open this project from its project menu, and operate nothing else');
