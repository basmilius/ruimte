import { MAX_ALERT_LENGTH } from '@ruimte/actions';
import { z } from 'zod';
import { defineActionTool, runAction } from './action-tool.ts';
import { defineToolkit, textInput } from './tool.ts';

const alert = defineActionTool('alert', {
    name: 'alert',
    action: 'agent.alert',
    description: 'Notifies the person, only when they asked for it.',
    input: z.object({ text: textInput('alert', 'text', MAX_ALERT_LENGTH, 'what the notification says') }),
    async run(input, call) {
        const result = await runAction(call, 'agent.alert', { text: input.text });

        return [`alerted\t${result.nodeId}`];
    }
});

export const alertToolkit = defineToolkit('alert', [alert]);
