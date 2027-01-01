import { ToolRefusal, toolInputSchema } from '@adecore/agents/context';
import { z } from 'zod';
import { orNote, requiredField } from '../agent-calls/host.ts';
import { defineActionTool, runAction } from './action-tool.ts';
import { homeToolsOnRequest } from './home-tools.ts';
import { defineToolkit, runTool } from './tool.ts';

const NEEDS_TOOL = 'tool_run needs id, the id tool_list prints';

const NO_TOOLS =
    'No extension on this machine offers a tool. One appears once an installed extension with tools.provide in its manifest calls defineAgentTool in its server part';

function parsedInput(input: string | undefined): unknown {
    try {
        return JSON.parse(input ?? '{}');
    } catch {
        throw new ToolRefusal('tool-input', 'The input is not JSON');
    }
}

const toolList = defineActionTool('tool', {
    name: 'tool_list',
    action: 'tool.list',
    description: 'Lists more tools, such as those of extensions.',
    annotations: { readOnly: true },
    input: z.object({}),
    async run(_input, call) {
        const { tools } = await runAction(call, 'tool.list', {});

        const home = homeToolsOnRequest(call).map((tool) => ({
            id: tool.name,
            description: tool.description,
            parameters: JSON.stringify(toolInputSchema(tool.input))
        }));

        return orNote(
            [...tools, ...home].map((tool) => `tool\t${tool.id}\t${tool.description}\t${tool.parameters}`),
            NO_TOOLS
        );
    }
});

const toolRun = defineActionTool('tool', {
    name: 'tool_run',
    action: 'tool.run',
    description: 'Runs a tool from tool_list.',
    input: z.object({
        id: requiredField(NEEDS_TOOL).optional().describe('The tool, from tool_list'),
        input: z.string({ error: 'input is JSON that fits the schema tool_list prints, as text' }).optional().describe('JSON')
    }),
    async run(input, call) {
        if (input.id === undefined) {
            throw new ToolRefusal('bad-arguments', NEEDS_TOOL);
        }

        const home = homeToolsOnRequest(call).find((tool) => tool.name === input.id);

        if (home !== undefined) {
            return (await runTool(home, parsedInput(input.input), call)).lines;
        }

        const { text } = await runAction(call, 'tool.run', { id: input.id, input: input.input ?? '{}' });

        return text.split('\n');
    }
});

export const toolToolkit = defineToolkit('tool', [toolList, toolRun]);
