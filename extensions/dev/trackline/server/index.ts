/// <reference types="bun" />
import {
    defineAgentTool,
    defineNodeContext,
    defineReference,
    defineServer,
    defineSlashCommand,
    defineUiSource,
    emit,
    log,
    onEvent,
    schedule,
    secrets,
    storage,
    unwrap
} from '@ruimte/extension/server';
import { issueText, openService, type TracklineIssue, type TracklineService } from './service';

const KEY = 'key';
const CHATS = 'chats';
const NOT_CONNECTED = 'Connect your Trackline account first';

/* An issue as a list shows it, with the chat a person started on it. */
export interface IssueRow extends TracklineIssue {
    chat: string | null;
    working: boolean;
}

/* What `server/` says to every client, which the client reads with the same names and payloads. */
export interface TracklineEvents {
    // The issues, their chats or the account changed; `open` only from the sync, which counted them.
    'issues.changed': { open: number } | undefined;
}

// The chats that work now, by their id. Kept in memory: a restart hears each chat's state again.
const working = new Set<string>();

/* The key a person connected with, or undefined while none is kept. */
async function keptKey(): Promise<string | undefined> {
    return unwrap(await secrets.get(KEY));
}

async function service(): Promise<TracklineService> {
    const key = await keptKey();

    if (key === undefined) {
        throw new Error(NOT_CONNECTED);
    }

    return openService(key);
}

async function chatsByIssue(): Promise<Record<string, string>> {
    return unwrap(await storage.machine.get<Record<string, string>>(CHATS)) ?? {};
}

async function textOf(key: string): Promise<string> {
    const account = await service();
    const issue = account.issue(key);

    if (issue === null) {
        throw new Error(`Trackline has no issue ${key}`);
    }

    return issueText(account, issue);
}

defineNodeContext<{ key: string }>('issue', async (node) => {
    try {
        return [{ text: await textOf(node.data.key) }];
    } catch (e) {
        return [{ text: e instanceof Error ? e.message : String(e) }];
    }
});

defineAgentTool<{ key: string }>({
    id: 'issue',
    description: 'Reads an issue of the Trackline account by its key, such as TRK-101, with its changes and their checks',
    parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
    run: ({ key }) => textOf(key)
});

/* A text for the prompt in place of a failure: the person reads it there, before anything is sent. */
async function readable(what: string, read: () => Promise<string>): Promise<string> {
    try {
        return await read();
    } catch (e) {
        return `(${what} could not be read: ${e instanceof Error ? e.message : String(e)})`;
    }
}

// From the machine, so `#`, `/issue` and `/triage` also work on a phone and in a window that did not load `client/`.
defineReference({
    id: 'issues',
    title: 'Trackline issues',
    async list() {
        const key = await keptKey();

        return key === undefined
            ? []
            : openService(key)
                  .issues()
                  .map((issue) => ({ id: issue.key, name: `${issue.key} ${issue.title}` }));
    },
    read: (issue) => readable(issue.name, () => textOf(issue.id))
});

defineSlashCommand({
    name: 'issue',
    description: 'Puts a Trackline issue in the prompt, by its key',
    async run(args) {
        const key = args.trim();

        if (key === '') {
            return 'Name an issue after /issue, such as TRK-101.';
        }

        return readable(key, async () => `Work on this issue.\n\n${await textOf(key)}`);
    }
});

defineSlashCommand({
    name: 'triage',
    description: 'Asks for a Trackline issue written from what you describe',
    run: (args) => `Write this up as a Trackline issue with a title, steps to reproduce and a severity: ${args.trim() || 'what we just found'}`
});

// The rows a block in a chat draws, read again by every client that shows it. Without a key it says so, which the block shows.
defineUiSource({
    id: 'issues',
    description: 'The issues of the Trackline account: key, title, state, assignee and labels',
    parameters: { type: 'object', properties: { state: { enum: ['open', 'closed'] } } },
    async read({ state }) {
        const issues = (await service()).issues();

        return issues
            .filter((issue) => state === undefined || issue.state === state)
            .map(({ key, title, state: is, assignee, labels }) => ({ key, title, state: is, assignee, labels: labels.join(', ') }));
    }
});

schedule({
    id: 'sync',
    every: '5m',
    run: async () => {
        const key = await keptKey();

        if (key === undefined) {
            return;
        }

        const open = openService(key)
            .issues()
            .filter((issue) => issue.state === 'open').length;

        log.info(`Trackline has ${open} open issues`);
        emit<TracklineEvents>('issues.changed', { open });
    }
});

onEvent('agent.status', ({ node, status }) => {
    const before = working.has(node.id);

    if (status === 'running') {
        working.add(node.id);
    } else {
        working.delete(node.id);
    }

    if (before !== working.has(node.id)) {
        emit<TracklineEvents>('issues.changed');
    }
});

const api = defineServer({
    /* Keeps the key once the service knows it, and answers whose account it is. */
    async connect(key: string) {
        const { account } = openService(key.trim());

        unwrap(await secrets.set(KEY, key.trim()));
        emit<TracklineEvents>('issues.changed');

        return account;
    },
    async disconnect() {
        unwrap(await secrets.delete(KEY));
        emit<TracklineEvents>('issues.changed');
    },
    /* Null while no key is kept. */
    async account() {
        const key = await keptKey();

        return key === undefined ? null : openService(key).account;
    },
    async issues(): Promise<IssueRow[]> {
        const account = await service();
        const chats = await chatsByIssue();

        return account.issues().map((issue) => {
            const chat = chats[issue.key] ?? null;

            return { ...issue, chat, working: chat !== null && working.has(chat) };
        });
    },
    async text(key: string) {
        return textOf(key);
    },
    /* Remembers the chat a person started on an issue. */
    async assign(key: string, chat: string) {
        unwrap(await storage.machine.set(CHATS, { ...(await chatsByIssue()), [key]: chat }));
        emit<TracklineEvents>('issues.changed');
    }
});

export type TracklineServer = typeof api;
export default api;
