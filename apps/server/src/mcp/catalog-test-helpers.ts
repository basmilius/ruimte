import { serverActions } from '../actions/server-actions-test-helpers.ts';
import type { ExternalCaller } from '../agent-calls/external-caller.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import { AGENT_TOOLKITS } from '../agent-features/list.ts';
import type { Tool as KitTool } from '../tools/tool.ts';
import { buildCatalog, type Tool } from './catalog.ts';
import { visibleExternalTools } from './external-catalog.ts';
import { callExternalTool } from './external-route.ts';

let built: readonly Tool[] | null = null;

/* The catalog of every feature the daemon has, built once per test run. */
export function catalog(): readonly Tool[] {
    built ??= buildCatalog(AGENT_TOOLKITS);

    return built;
}

/* One call of a client elsewhere over the external route: the text it reads, and whether the tool refused. */
export async function callTool(
    who: ExternalCaller,
    host: AgentHost,
    name: string,
    input: Record<string, unknown>,
    extraTools?: readonly KitTool[]
): Promise<{ text: string; refused: boolean }> {
    const result = await callExternalTool(visibleExternalTools(who, host, catalog(), extraTools), who, name, input, {
        host,
        actions: serverActions,
        tools: catalog(),
        extraTools
    });

    return { text: result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), refused: result.isError === true };
}

/* What a fixture holds a tool to: everything but the words. */
export function toolShape(tool: Pick<Tool, 'name' | 'annotations' | 'inputSchema'>) {
    const required = new Set(tool.inputSchema.required ?? []);

    return {
        name: tool.name,
        annotations: { readOnlyHint: tool.annotations.readOnlyHint === true, destructiveHint: tool.annotations.destructiveHint === true },
        fields: Object.entries(tool.inputSchema.properties)
            .map(([key, field]) => ({
                key,
                type: field.type,
                items: field.items?.type ?? null,
                enum: field.enum === undefined ? null : [...field.enum].sort(),
                required: required.has(key)
            }))
            .sort((left, right) => left.key.localeCompare(right.key))
    };
}
