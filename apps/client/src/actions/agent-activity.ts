import type { ChatThreadItem } from '@adecore/agents-react/state';
import { isRecord } from '@adecore/utils/record';
import type { ActionOutput } from '@ruimte/actions';
import type { ChatToolItem } from '@ruimte/contracts';

export function agentActivity(
    items: readonly ChatThreadItem[],
    limit: number,
    toolId: string | null
): Pick<ActionOutput<'agent.activity'>, 'tools' | 'truncated'> {
    const all = items.filter((item): item is ChatToolItem => item.kind === 'tool');
    const selected = toolId ? all.filter((item) => item.id === toolId || item.toolUseId === toolId) : all.slice(-limit);
    const tools = selected.map((item) => {
        const args = isRecord(item.input) ? item.input : {};
        const input = ['description', 'command', 'file_path', 'path', 'pattern', 'query']
            .flatMap((key) => (typeof args[key] === 'string' ? [`${key}: ${args[key]}`] : []))
            .join('\n');
        const output = toolId ? (item.output ?? item.progress?.output ?? null) : null;
        return {
            id: item.toolUseId,
            name: item.name,
            state: item.state,
            createdAt: item.createdAt,
            input: input.slice(0, 600),
            output: output?.slice(0, 6000) ?? null,
            parentToolUseId: item.parentToolUseId,
            paths: (item.changes ?? []).slice(0, 10).map((change) => change.path.slice(0, 300)),
            truncated:
                input.length > 600 || (output?.length ?? 0) > 6000 || (toolId !== null && item.outputRef !== undefined) || (item.changes?.length ?? 0) > 10
        };
    });
    return { tools, truncated: (!toolId && all.length > limit) || tools.some((tool) => tool.truncated) };
}
