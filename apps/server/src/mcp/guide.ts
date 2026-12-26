import { z } from 'zod';
import { defineTool, guideLines, type Tool, type Toolkit } from '../tools/tool.ts';

/* `guide`, which prints the format of a text field on demand from the topics the toolkits keep beside their tools, so no schema has to carry it. */
export function guideTool(toolkits: readonly Toolkit[]): Tool {
    const topics = new Map(toolkits.flatMap((toolkit) => toolkit.guides.map((guide) => [guide.name, guide] as const)));
    const names = [...topics.keys()];
    const needs = `guide needs topic, one of ${names.join(', ')}`;

    return defineTool('guide', {
        name: 'guide',
        description: 'Prints the format of an input whose field names a topic.',
        annotations: { readOnly: true },
        counter: 'help',
        input: z.object({ topic: z.enum(names as [string, ...string[]], { error: needs }) }),
        // The enum above refused any topic that is not a key.
        run: async ({ topic }, call) => [...guideLines(topics.get(topic)!, call.host)]
    });
}
