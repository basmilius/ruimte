import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TOPICS = ['Checkout flow', 'Search index', 'Invoice export', 'Login screen', 'Weather widget', 'Route planner', 'Image pipeline', 'Price table'];
const VERBS = ['Refactor', 'Review', 'Design', 'Test', 'Measure', 'Plan'];
const LINES = [
    'The list is loaded once and kept until the project changes.',
    'Two callers still pass the old shape, so both are updated.',
    'The slow part is the second query, which runs once per row.',
    'The empty state now says what to do next.'
];
const CODE = '```ts\nexport function total(rows: readonly Row[]): number {\n    return rows.reduce((sum, row) => sum + row.amount, 0);\n}\n```';
const TABLE = '| Step | Before | After |\n| --- | --- | --- |\n| Load | 412 ms | 96 ms |\n| Draw | 88 ms | 31 ms |';

const COLUMNS = 14;
const ROWS = 9;
const DAY_MS = 86_400_000;

/* Fixed, so every run draws the same canvas and two runs compare. */
const SEEDED_AT = 1_780_000_000_000;

interface Random {
    next(): number;
    between(from: number, to: number): number;
    pick<T>(list: readonly T[]): T;
}

function randomOf(seed: number): Random {
    let state = seed >>> 0;

    const next = (): number => {
        state = (state * 1_664_525 + 1_013_904_223) >>> 0;

        return state / 4_294_967_296;
    };

    return {
        next,
        between: (from, to) => from + Math.floor(next() * (to - from + 1)),
        pick: (list) => list[Math.floor(next() * list.length)]!
    };
}

function chatRecord(random: Random, chatId: string, title: string, cwd: string): unknown {
    const items: unknown[] = [];
    const turns = random.between(3, 9);
    let at = SEEDED_AT - random.between(1, 8) * DAY_MS;

    const later = (): number => (at += random.between(800, 9000));

    for (let turn = 0; turn < turns; turn++) {
        const turnId = `turn-${chatId}-${turn}`;

        items.push(
            { id: turnId, kind: 'turn', createdAt: later(), turnId, state: 'done', origin: 'user', costUsd: 0, endedAt: at + 60_000 },
            { id: `user-${turnId}`, kind: 'user', createdAt: later(), turnId, text: `${random.pick(VERBS)} the ${random.pick(TOPICS).toLowerCase()}.` }
        );

        for (let call = 0; call < random.between(1, 4); call++) {
            items.push({
                id: `tool-${turnId}-${call}`,
                kind: 'tool',
                createdAt: later(),
                turnId,
                toolUseId: `toolu_${turnId}_${call}`,
                name: 'Bash',
                input: { command: 'bun test src' },
                output: '12 pass\n0 fail',
                state: 'done',
                parentToolUseId: null
            });
        }

        const text = [`## ${random.pick(TOPICS)}`, random.pick(LINES), random.next() > 0.5 ? CODE : TABLE, `- ${random.pick(LINES)}`].join('\n\n');
        items.push({ id: `assistant-${turnId}`, kind: 'assistant', createdAt: later(), turnId, text, streaming: false });
    }

    return {
        info: {
            chatId,
            provider: 'claude',
            cwd,
            agentSessionId: null,
            model: null,
            selection: { model: 'claude-opus-5-6', options: {} },
            usage: { contextTokens: 90_000, contextWindow: 1_000_000, costUsd: 0, turns },
            runtimeMode: 'supervised',
            status: 'idle',
            running: false,
            activeTurnId: null,
            slashCommands: [],
            suggestedTitle: title,
            createdAt: SEEDED_AT
        },
        items,
        seq: items.length + 1,
        resetSeq: 0
    };
}

function htmlPage(random: Random, title: string): string {
    const hue = random.between(0, 359);
    const cards = Array.from({ length: random.between(6, 18) }, () => `<article><h3>${random.pick(TOPICS)}</h3><p>${random.pick(LINES)}</p></article>`);

    return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{margin:0;font:15px system-ui;background:hsl(${hue} 40% 97%);color:#222}
header{padding:48px 32px;color:#fff;background:linear-gradient(120deg,hsl(${hue} 70% 45%),hsl(${hue + 60} 70% 35%))}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px;padding:24px}
article{background:#fff;border-radius:12px;padding:16px;box-shadow:0 4px 18px #0002}
</style></head><body><header><h1>${title}</h1></header><main>${cards.join('')}</main></body></html>`;
}

interface SeededNode {
    readonly id: string;
    readonly kind: string;
    readonly x: number;
    readonly y: number;
    readonly [field: string]: unknown;
}

/*
 * Writes a project whose one canvas holds about 115 nodes: two in five a chat, a third an HTML page, the rest notes
 * and code files, with lines between them. The chats go into the machine's home, where it finds them by id.
 */
export function seedProject(options: { folder: string; home: string; tag: string; name: string; color: string; seed: number }): void {
    const { folder, home, tag, name, color, seed } = options;
    const random = randomOf(seed);

    for (const path of [join(folder, '.ruimte', 'private'), join(folder, 'pages'), join(folder, 'src'), join(home, 'chats')]) {
        mkdirSync(path, { recursive: true });
    }

    const nodes: SeededNode[] = [];

    for (let row = 0; row < ROWS; row++) {
        for (let column = 0; column < COLUMNS; column++) {
            const roll = random.next();

            if (roll > 0.93) {
                continue;
            }

            const id = `${tag}-${row}-${column}`;
            const place = { x: column * 860 + random.between(-60, 60), y: row * 900 + random.between(-60, 60) };
            const topic = random.pick(TOPICS);

            if (roll < 0.4) {
                const chatId = `chat-${id}`;
                const title = `${random.pick(VERBS)} ${topic.toLowerCase()}`;
                writeFileSync(join(home, 'chats', `${chatId}.json`), JSON.stringify(chatRecord(random, chatId, title, folder)), { mode: 0o600 });
                nodes.push({ id: chatId, kind: 'chat', title, titleSource: 'user', provider: 'claude', ...place, w: 640, h: 720 });
            } else if (roll < 0.7) {
                writeFileSync(join(folder, 'pages', `${id}.html`), htmlPage(random, topic));
                nodes.push({ id: `page-${id}`, kind: 'file', title: `${id}.html`, path: `pages/${id}.html`, ...place, w: 680, h: 620 });
            } else if (roll < 0.86) {
                nodes.push({ id: `note-${id}`, kind: 'note', title: 'Note', body: `### ${topic}\n\n${random.pick(LINES)}`, ...place, w: 340, h: 280 });
            } else {
                const lines = Array.from({ length: 160 }, (_, i) => `export const step${i} = (value: number): number => value * ${i} + 1;`);
                writeFileSync(join(folder, 'src', `${id}.ts`), lines.join('\n'));
                nodes.push({ id: `code-${id}`, kind: 'file', title: `${id}.ts`, path: `src/${id}.ts`, ...place, w: 640, h: 560 });
            }
        }
    }

    const edges = nodes.flatMap((node, i) => {
        const from = nodes[i + 1];

        return node.kind === 'chat' && from !== undefined ? [{ id: `edge-${tag}-${i}`, from: from.id, to: node.id, role: 'context' }] : [];
    });

    const view = { id: `view-${tag}`, kind: 'canvas', name: 'Everything', nodes, texts: [], edges, layouts: [] };
    writeFileSync(join(folder, '.ruimte', 'project.json'), JSON.stringify({ version: 3, name, color, views: [view] }));
}
