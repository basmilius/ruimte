import { expect, test } from 'bun:test';
import { join } from 'node:path';
import type { AgentHost } from '../agent-calls/host.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { catalog, toolShape } from './catalog-test-helpers.ts';
import type { InputSchema, Tool } from './catalog.ts';
import { visibleTools } from './mcp-route.ts';
import FIXTURE from './tool-list.fixture.json';

/*
 * The tool list as a model sees it, held against a fixture so a change to a toolkit cannot rename a
 * tool or a field, change a type, a required flag or an annotation, or show a tool to another caller. Descriptions may change; the budget test keeps them from growing.
 * `RUIMTE_WRITE_TOOL_FIXTURE=1 bun test apps/server/src/mcp/tool-list.test.ts` writes the fixture anew.
 */

const FIXTURE_PATH = join(import.meta.dir, 'tool-list.fixture.json');

interface ListedTool {
    name: string;
    description: string;
    inputSchema: InputSchema;
    annotations: Tool['annotations'];
    audience: Tool['audience'];
}

interface ToolList {
    callers: { homeAlone: string[]; chat: string[]; terminal: string[] };
    tools: ListedTool[];
}

const CONTENT = canvasContent([
    { id: 'home-1', kind: 'chat', title: 'Home', x: 600, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'chat-1', kind: 'chat', title: 'Lead', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: 'term-1', kind: 'terminal', title: 'Shell', x: 0, y: 700, w: 560, h: 360 }
]);

/*
 * The Home chat sees everything there is: computer use and agent browsers are on, the project has a connection and a repository on a code
 * host. Another chat sees all of that but the tools of Home, and a terminal has none of it.
 */
function host(everything: boolean): AgentHost {
    return {
        projects: {
            locate: () => ({ projectId: 'p1', folder: '/nowhere/repo', standing: 'node', canvasId: 'main' }),
            read: async () => CONTENT
        },
        browserRuns: { enabled: everything },
        computer: { enabled: everything, supportsSequence: () => everything },
        databases: { list: async () => (everything ? [{ id: 'db0' }] : []) },
        hosts: { registry: { present: async () => everything } },
        home: { roleOf: (caller: string) => (caller === 'home-1' ? 'chat' : null) }
    } as unknown as AgentHost;
}

async function current(): Promise<ToolList> {
    const home = await visibleTools('home-1', host(true), catalog());
    const chat = await visibleTools('chat-1', host(true), catalog());
    const terminal = await visibleTools('term-1', host(false), catalog());
    const names = (tools: readonly Tool[]): string[] => tools.map((tool) => tool.name).sort();

    return {
        callers: { homeAlone: names(home.filter((tool) => !chat.includes(tool))), chat: names(chat), terminal: names(terminal) },
        tools: [...home]
            .sort((left, right) => left.name.localeCompare(right.name))
            .map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
                annotations: tool.annotations,
                audience: tool.audience
            }))
    };
}

function shape(tool: ListedTool) {
    return { ...toolShape(tool), audience: tool.audience };
}

test('the tool list keeps the names, fields, annotations and callers of the fixture', async () => {
    const now = await current();

    if (process.env.RUIMTE_WRITE_TOOL_FIXTURE === '1') {
        await Bun.write(FIXTURE_PATH, `${JSON.stringify(now, null, 4)}\n`);
    }

    const fixture = FIXTURE as ToolList;

    expect(now.callers).toEqual(fixture.callers);
    expect(now.tools.map(shape)).toEqual(fixture.tools.map(shape));
});
