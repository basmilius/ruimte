import { ToolRefusal } from '@adecore/agents/context';
import type { ActionHandlers } from '@ruimte/actions';
import { hostService, requireChatCaller, type ServerActionContext } from './context.ts';

export const browserRunActions: ActionHandlers<ServerActionContext> = {
    'browser.run': async ({ url, session, browsers, steps }, { actor, context }) => {
        const runs = hostService(context, 'browserRuns', 'unavailable', 'This machine runs no agent browsers');
        // The person watches and stops the pages on the card of the chat, which a terminal does not have.
        await requireChatCaller(context, actor.id, (you) => new ToolRefusal('no-chat', `browser_run works in an AI chat, and you are ${you}`));
        const node = [session, url].find((given) => typeof given === 'string' && context.host.projects.locate(given) !== null);
        if (node !== undefined) {
            throw new ToolRefusal('not-a-session', `${node} is a node or a view, and these are your own headless browsers`, [
                `see\tbrowser_go id ${node}\tsends a browser node to an address`
            ]);
        }

        return { output: await runs.run(actor.id, { url: url ?? null, session: session ?? null, browsers: browsers ?? null, steps }) };
    }
};
