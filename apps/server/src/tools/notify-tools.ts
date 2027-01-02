import { z } from 'zod';
import { requiredField } from '../agent-calls/host.ts';
import { defineActionTool, runAction } from './action-tool.ts';
import { defineToolkit, PROJECT_INPUT } from './tool.ts';

const notify = defineActionTool('notify', {
    name: 'notify',
    action: 'agent.notify',
    description: 'Messages a terminal or chat, or corrects a task its agent is working on.',
    input: z.object({
        id: requiredField('notify needs id, the terminal or chat node to message').describe('A terminal or chat node'),
        project: PROJECT_INPUT,
        text: requiredField('notify needs text, the message to leave')
    }),
    async run(input, call) {
        const delivery = await runAction(call, 'agent.notify', { nodeId: input.id, text: input.text });

        return [['notified', delivery.nodeId, delivery.at, delivery.detail, ...(delivery.title === undefined ? [] : [delivery.title])].join('\t')];
    }
});

export const notifyToolkit = defineToolkit('notify', [notify]);
