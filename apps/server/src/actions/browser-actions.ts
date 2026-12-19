import type { ActionHandlers, ActionOutput } from '@ruimte/actions';
import type { BrowserDriveAction } from '@ruimte/contracts';
import { browserAccessRefusal } from '../agent-calls/browser-access.ts';
import type { DriveOutcome } from '../browser/drive.ts';
import type { ServerActionCall, ServerActionContext } from './context.ts';

function accessOf({ actor, context }: ServerActionCall) {
    if (actor.kind !== 'agent' || context.extension || context.voice || context.external || context.origin || !context.host.browsers) {
        throw browserAccessRefusal();
    }
    const { projectId } = context.place;
    const { browsers } = context.host;
    return {
        drive: (id: string, action: BrowserDriveAction) => browsers.drive(actor.id, projectId, id, action),
        shot: (id: string) => browsers.shot(actor.id, projectId, id)
    };
}

function outcomeOf(nodeId: string, { state, error }: DriveOutcome): ActionOutput<'browser.inspect'> {
    const page =
        state === null
            ? null
            : {
                  url: state.url,
                  title: state.title,
                  loading: state.loading,
                  canGoBack: state.canGoBack,
                  canGoForward: state.canGoForward
              };
    return { nodeId, open: true, page, error: error ?? state?.error ?? null };
}

async function drive(call: ServerActionCall, id: string, action: BrowserDriveAction) {
    return { output: outcomeOf(id, await accessOf(call).drive(id, action)) };
}

export const browserActions: ActionHandlers<ServerActionContext> = {
    'browser.inspect': ({ nodeId }, call) => drive(call, nodeId, { kind: 'state' }),
    'browser.back': ({ nodeId }, call) => drive(call, nodeId, { kind: 'back' }),
    'browser.forward': ({ nodeId }, call) => drive(call, nodeId, { kind: 'forward' }),
    'browser.stop': ({ nodeId }, call) => drive(call, nodeId, { kind: 'stop' }),
    'browser.reload': ({ nodeId, hard }, call) => drive(call, nodeId, { kind: 'reload', ignoreCache: hard }),
    'browser.navigate': async ({ nodeId, url }, call) => {
        const outcome = await accessOf(call).drive(nodeId, { kind: 'go', url });
        return { output: { ...outcomeOf(nodeId, outcome), assigned: null } };
    },
    'browser.screenshot': async ({ nodeId }, call) => {
        const { outcome, path } = await accessOf(call).shot(nodeId);
        return { output: { ...outcomeOf(nodeId, outcome), path } };
    }
};
