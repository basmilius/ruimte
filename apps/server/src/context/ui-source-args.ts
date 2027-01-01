import { RoutineRunStateSchema } from '@ruimte/contracts';
import { z } from 'zod';

const repositoryArgs = z.object({ repo: z.string().min(1).max(4096).default('.') }).strict();

/* The arguments of every live data source a UI block reads, which the sources parse and the agent note lists. */
export const UI_SOURCE_ARGS = {
    'git.status': repositoryArgs,
    'git.log': repositoryArgs.extend({ limit: z.number().int().min(1).max(60).default(30) }),
    'launch.status': z.object({ name: z.string().min(1).max(256) }).strict(),
    'chat.tasks': z.object({}).strict(),
    'database.query': z
        .object({
            connection: z.string().min(1).max(256),
            sql: z.string().min(1).max(16384),
            schema: z.string().min(1).max(256).nullable().default(null),
            limit: z.number().int().min(1).max(100).default(50)
        })
        .strict()
};

/*
 * The arguments of the one source that reads from an extension. Apart from the others, since it is said only where an
 * extension supplies a source, with the names it may take.
 */
export const EXTENSION_UI_SOURCE_ARGS = z
    .object({
        source: z.string().min(1).max(160),
        args: z.record(z.string(), z.unknown()).default({})
    })
    .strict();

// Absent, every open project of the machine but Chats.
const projectArgs = z.object({ project: z.string().min(1).max(128).nullable().default(null) }).strict();

/* The sources only a card on Home reads. They look across the open projects, or at a feed on the web, which no chat's block may. */
const HOME_ONLY_SOURCE_ARGS = {
    projects: z
        .object({
            state: z.enum(['open', 'closed', 'all']).default('open'),
            // Absent, whenever it was last worked in.
            days: z.number().int().min(1).max(90).nullable().default(null)
        })
        .strict(),
    agents: projectArgs.extend({ state: z.enum(['all', 'waiting', 'working', 'failed', 'idle']).default('all') }),
    routines: projectArgs,
    pulls: projectArgs.extend({ mine: z.boolean().default(false) }),
    ci: projectArgs,
    'usage.limits': z.object({}).strict(),
    feed: z
        .object({
            url: z.string().min(1).max(2048),
            limit: z.number().int().min(1).max(30).default(10),
            only: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
            without: z.array(z.string().trim().min(1).max(100)).max(20).default([])
        })
        .strict(),
    'usage.tokens': projectArgs.extend({ days: z.number().int().min(1).max(90).default(1) })
};

/* What a card on Home reads: the sources over every project, and those of the project the card names. */
export const HOME_SOURCE_ARGS = {
    ...HOME_ONLY_SOURCE_ARGS,
    'git.status': UI_SOURCE_ARGS['git.status'],
    'git.log': UI_SOURCE_ARGS['git.log'],
    'launch.status': UI_SOURCE_ARGS['launch.status']
};

export type HomeSourceName = keyof typeof HOME_SOURCE_ARGS;

const projectRow = { projectId: z.string(), project: z.string() };

/* A row of each source that only a card reads, which the sources answer and the agent note lists. */
export const HOME_ROWS = {
    projects: z.object({
        ...projectRow,
        state: z.enum(['open', 'closed']),
        // In words for a person, and as a time a column takes.
        opened: z.string(),
        openedAt: z.string()
    }),
    agents: z.object({
        ...projectRow,
        id: z.string(),
        title: z.string(),
        kind: z.enum(['chat', 'terminal']),
        cli: z.string(),
        state: z.enum(['waiting', 'working', 'failed', 'idle'])
    }),
    routines: z.object({
        ...projectRow,
        id: z.string(),
        title: z.string(),
        schedule: z.string(),
        // What a Run takes: the next time, or the schedule in words where none is planned, and where it stands.
        at: z.string(),
        state: z.enum(['planned', 'running', 'paused']),
        paused: z.boolean(),
        approved: z.boolean(),
        // In words for a person, and as a time an Event takes.
        next: z.string().nullable(),
        nextAt: z.string().nullable(),
        last: z.string().nullable(),
        lastAt: z.string().nullable(),
        lastState: RoutineRunStateSchema.nullable()
    }),
    pulls: z.object({
        ...projectRow,
        ref: z.string(),
        number: z.number(),
        title: z.string(),
        draft: z.boolean(),
        author: z.string(),
        url: z.string(),
        updatedAt: z.string()
    }),
    ci: z.object({
        ...projectRow,
        ref: z.string(),
        number: z.number(),
        title: z.string(),
        url: z.string(),
        state: z.enum(['failed', 'running', 'passed', 'none']),
        failed: z.number(),
        running: z.number(),
        passed: z.number()
    }),
    'usage.limits': z.object({
        cli: z.string(),
        account: z.string().nullable(),
        plan: z.string().nullable(),
        window: z.string(),
        kind: z.string(),
        // A whole percent, as a Meter counts to 100.
        used: z.number(),
        resets: z.string().nullable(),
        resetsAt: z.string().nullable()
    }),
    feed: z.object({
        title: z.string(),
        url: z.string().nullable(),
        at: z.string().nullable(),
        source: z.string(),
        category: z.string().nullable(),
        summary: z.string().nullable()
    }),
    'usage.tokens': z.object({ ...projectRow, tokens: z.number(), costUsd: z.number(), sessions: z.number() })
} satisfies Record<keyof typeof HOME_ONLY_SOURCE_ARGS, z.ZodObject>;

/* The sources that need a card with a project. */
export const HOME_PROJECT_SOURCES = ['git.status', 'git.log', 'launch.status'] as const satisfies readonly HomeSourceName[];

/* A row is drawn at a glance, and a reading stops at 64 KB. */
export const HOME_MAX_ROWS = 100;

/* The open pull requests one code host is asked for. */
export const HOME_MAX_PULLS = 50;

// Every folder costs two calls of git before the host is asked.
export const HOME_MAX_CHECKOUTS = 60;

type UiSourceName = keyof typeof UI_SOURCE_ARGS;

/* A source's arguments as a block writes them: each default as it is, and a placeholder where the agent fills one in. */
function exampleArgs(schema: z.ZodObject): string {
    const fields = Object.entries(schema.shape).map(([key, field]) => {
        const fallback = (field as z.ZodType).safeParse(undefined);
        return `${key}: ${fallback.success ? JSON.stringify(fallback.data) : JSON.stringify(`<${key}>`)}`;
    });
    return `{${fields.join(', ')}}`;
}

/* Every source a block in this chat may read, with its arguments; database.query only in a project with connections. */
export function uiSourceExamples(databases: boolean): { name: UiSourceName; args: string }[] {
    return (Object.entries(UI_SOURCE_ARGS) as [UiSourceName, z.ZodObject][])
        .filter(([name]) => databases || name !== 'database.query')
        .map(([name, schema]) => ({ name, args: exampleArgs(schema) }));
}

/* Every source a card on Home may read, with its arguments and what a row of it has; the sources of a chat's block are known already. */
export function homeSourceExamples(): { name: HomeSourceName; args: string; fields: readonly string[] | null }[] {
    return (Object.entries(HOME_SOURCE_ARGS) as [HomeSourceName, z.ZodObject][]).map(([name, schema]) => ({
        name,
        args: exampleArgs(schema),
        fields: Object.hasOwn(HOME_ROWS, name) ? Object.keys(HOME_ROWS[name as keyof typeof HOME_ROWS].shape) : null
    }));
}
