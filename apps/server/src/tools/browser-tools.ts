import { CodedError } from '@adecore/agents';
import { ToolRefusal } from '@adecore/agents/context';
import type { ActionOutput } from '@ruimte/actions';
import type { PageErrorCounts } from '@ruimte/contracts';
import { z } from 'zod';
import { browserAccessRefusal } from '../agent-calls/browser-access.ts';
import { field, requiredField, yesNo } from '../agent-calls/host.ts';
import { defineActionTool, runAction } from './action-tool.ts';
import { defineTool, defineToolkit, VIEW_INPUT, type ToolCall } from './tool.ts';

const ID_INPUT = requiredField('id needs the id of a browser node or view');

const HISTORY_ACTIONS = ['back', 'forward', 'reload', 'stop'] as const;

/* How many errors the page has since it loaded, and none when whoever draws the page does not count them. */
function consoleLines(nodeId: string, counts: PageErrorCounts | undefined): string[] {
    if (counts === undefined) {
        return [];
    }

    const { errors, warnings } = counts;
    const line = `console\terrors ${errors}\twarnings ${warnings}`;

    return [errors + warnings === 0 ? line : `${line}\tcontext_read ${nodeId} lists them`];
}

/* What a tool answers with: where the page stands, or the one line saying nobody has it open. */
function pageLines({ nodeId, open, page, error }: ActionOutput<'browser.inspect'>): string[] {
    if (!open) {
        return ['open\tno\tNobody has this page open right now, so nothing was driving it'];
    }

    return [
        'open\tyes\tThe page answered',
        ...(page === null
            ? []
            : [
                  `page\t${nodeId}\t${field(page.url)}\t${field(page.title)}`,
                  `loading\t${yesNo(page.loading)}`,
                  `back\t${yesNo(page.canGoBack)}`,
                  `forward\t${yesNo(page.canGoForward)}`,
                  ...consoleLines(nodeId, page.pageErrors)
              ]),
        ...(error === null ? [] : [`error\t${field(error)}`])
    ];
}

const browserState = defineActionTool('browser', {
    name: 'browser_state',
    action: 'browser.inspect',
    description: 'Reads the address, title and history of an approved browser in your project.',
    annotations: { readOnly: true },
    input: z.object({ id: ID_INPUT, view: VIEW_INPUT }),
    async run(input, call) {
        return pageLines(await runAction(call, 'browser.inspect', { nodeId: input.id, viewId: input.view ?? null }));
    }
});

const browserGo = defineActionTool('browser', {
    name: 'browser_go',
    action: 'browser.navigate',
    description: 'Sends an approved browser in your project to an address.',
    input: z.object({
        id: ID_INPUT,
        url: z.string({ error: 'browser_go needs url, an http or https address' }).min(1, 'url needs an http or https address'),
        view: VIEW_INPUT
    }),
    async run(input, call) {
        return pageLines(await runAction(call, 'browser.navigate', { nodeId: input.id, viewId: input.view ?? null, url: input.url }));
    }
});

const browserHistory = defineTool('browser', {
    name: 'browser_history',
    description: 'Moves an approved browser back or forward, reloads it or stops loading.',
    input: z.object({
        action: z.enum(HISTORY_ACTIONS, { error: `browser_history needs action, one of ${HISTORY_ACTIONS.join(', ')}` }),
        id: ID_INPUT,
        view: VIEW_INPUT,
        hard: z.boolean({ error: 'hard is true or false' }).optional().describe('With reload, past the cache')
    }),
    async run(input, call) {
        const target = { nodeId: input.id, viewId: input.view ?? null };

        if (input.hard !== undefined && input.action !== 'reload') {
            throw new ToolRefusal('bad-arguments', `hard goes only with reload, and browser_history ${input.action} takes none`);
        }

        switch (input.action) {
            case 'back':
                return pageLines(await runAction(call, 'browser.back', target));
            case 'forward':
                return pageLines(await runAction(call, 'browser.forward', target));
            case 'reload':
                return pageLines(await runAction(call, 'browser.reload', { ...target, hard: input.hard === true }));
            case 'stop':
                return pageLines(await runAction(call, 'browser.stop', target));
        }
    }
});

const browserShot = defineTool('browser', {
    name: 'browser_shot',
    description: 'Returns a private screenshot of an approved browser to this live request.',
    annotations: { readOnly: true },
    input: z.object({ id: ID_INPUT, view: VIEW_INPUT }),
    async run(input, call) {
        if (call.external !== undefined || !call.localSessionCurrent || !call.host.browsers) {
            throw browserAccessRefusal();
        }
        try {
            call.browserShot(await call.host.browsers.shot(localSession(call), input.id));
            return ['Screenshot of the approved browser page'];
        } catch (error) {
            if (error instanceof CodedError && !(error instanceof ToolRefusal)) {
                throw new ToolRefusal(error.code, error.message);
            }
            throw error;
        }
    }
});

function localSession(call: ToolCall): { caller: string; current(): boolean } {
    if (call.external !== undefined || !call.localSessionCurrent) {
        throw new ToolRefusal('browser-local-required', 'Use a live project agent with local file and loopback access on this machine');
    }
    return { caller: call.caller, current: call.localSessionCurrent };
}

const browserList = defineTool('browser', {
    name: 'browser_list',
    description: 'Lists approved browser nodes and views in your project with their control status.',
    annotations: { readOnly: true },
    input: z.strictObject({}),
    async run(_input, call) {
        const session = localSession(call);
        const rows = await call.host.browsers?.list?.(session);
        if (!rows?.length) {
            return ['No approved browser pages in this project'];
        }
        return rows.map(({ target, status }) => `browser\t${field(target.id)}\t${target.kind}\t${status}`);
    }
});

const browserConnect = defineTool('browser', {
    name: 'browser_connect',
    description:
        'Reserves one approved live page. Returns a private Playwright configuration path for one local connection within 60 seconds. Keep its header private.',
    input: z.strictObject({ id: ID_INPUT }),
    async run(input, call) {
        const session = localSession(call);
        const access = call.host.browsers;
        if (!access?.connect) {
            throw new ToolRefusal('browser-control-unavailable', 'Browser control is unavailable');
        }
        try {
            return [await access.connect(session, input.id)];
        } catch (error) {
            if (error instanceof CodedError) {
                throw new ToolRefusal(error.code, error.message);
            }
            throw error;
        }
    }
});

export const browserToolkit = defineToolkit('browser', [browserList, browserConnect, browserState, browserGo, browserHistory, browserShot]);
