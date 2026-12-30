import { describe, expect, test } from 'bun:test';
import type { ToolRunStep } from '@adecore/agents-react';
import { appsOf, computerActions } from './actions';
import { takesComputerTool } from './tools';

let ids = 0;

function call(tool: string, input: Record<string, unknown>, output: string | string[] | null, state: 'running' | 'done' | 'error' = 'done'): ToolRunStep {
    return { kind: 'call', id: `call-${++ids}`, tool, input, state, output: Array.isArray(output) ? output.join('\n') : output, createdAt: ids };
}

const MAIL_STATE = [
    'app\tMail\tcom.apple.mail\t812',
    'tree\t[0] Window:StandardWindow "Inbox" (0,0 900x600)',
    'tree\t  [4] Button "New Message" (10,10 20x20)',
    'tree\t  [9] TextField "Subject" value="" (10,40 200x20)'
];

function told(steps: ToolRunStep[]) {
    return computerActions(steps).map(({ verb, object, app, state }) => [verb, object, app?.name ?? null, state]);
}

describe('what an agent did in the apps of a Mac', () => {
    test('is told with the app and the element, also where a call names them by number', () => {
        const steps = [
            call('computer_state', { app: 'com.apple.mail' }, MAIL_STATE),
            call('computer_act', { action: 'click', app: 812, element: 4 }, ['done\tclick\tMail', 'target\tButton\tNew Message\t-\tInbox']),
            call('computer_menu', { app: 'Mail', item: ['File > Save'] }, ['done\tmenu\tMail']),
            call('computer_act', { action: 'type', app: '812', element: 9, text: 'Final headcount' }, null, 'running')
        ];
        expect(told(steps)).toEqual([
            ['look', null, 'Mail', 'done'],
            ['click', 'New Message', 'Mail', 'done'],
            ['menu', 'File > Save', 'Mail', 'done'],
            ['type', 'Subject', 'Mail', 'running']
        ]);
        expect(appsOf(computerActions(steps))).toEqual([{ name: 'Mail', bundleId: 'com.apple.mail' }]);
    });

    test('names a menu item chosen by its number, by its title until the Mac says its path', () => {
        const choose = (output: string[] | string | null, state: 'running' | 'done' | 'error' = 'done') =>
            call('computer_menu', { app: 'Mail', item: ['7'] }, output, state);
        const list = call('computer_menu', { app: 'Mail' }, ['done\tmenu\tMail', 'menu\t[6] Window >', 'menu\t  [7] Inbox (cmd+1) checked']);
        const chosen = ['done\tmenu\tMail', 'target\tMenuItem\tInbox\t-\t-', 'detail\tmethod\tAXPress', 'detail\tmenu\tWindow > Inbox'];

        expect(told([list, choose(null, 'running'), choose('refused app-refused: gone', 'error'), choose(chosen)]).map(([, object]) => object)).toEqual([
            null,
            'Inbox',
            'Inbox',
            'Window > Inbox'
        ]);
        expect(told([choose(null, 'running')])[0]![1]).toBeNull();
    });

    test('never names a menu item after what was typed, while it runs and after', () => {
        const title = 'Budget for the garden';
        const choose = (output: string[] | null, state: 'running' | 'done') => call('computer_menu', { app: 'Mail', item: ['7'] }, output, state);

        for (const typing of [
            call('computer_act', { action: 'type', app: 'Mail', element: 1, text: `${title} and the shed` }, 'done\ttype\tMail'),
            call('computer_sequence', { app: 'Mail', steps: [{ element: 1, value: title }] }, 'done\tsequence\tMail')
        ]) {
            const list = call('computer_menu', { app: 'Mail' }, ['done\tmenu\tMail', `menu\t  [7] ${title}`]);
            const steps = [typing, list, choose(null, 'running'), choose(['done\tmenu\tMail', `detail\tmenu\tWindow > ${title}`], 'done')];

            expect(computerActions(steps).map(({ object }) => object)).toEqual([null, null, null, null]);
        }
    });

    test('keeps one name for an app the agent calls by another, also while a call runs', () => {
        const steps = [
            call('computer_open', { app: 'Rekenmachine' }, 'done\topen\tRekenmachine'),
            call('computer_state', { app: 'Calculator' }, 'app\tRekenmachine\tcom.apple.calculator\t91'),
            call('computer_act', { action: 'click', app: 'Calculator', element: 1 }, null, 'running')
        ];
        expect(appsOf(computerActions(steps))).toEqual([{ name: 'Rekenmachine', bundleId: 'com.apple.calculator' }]);
    });

    test('names an app asked for by its bundle id before the Mac answers', () => {
        const steps = [call('computer_open', { app: 'com.apple.Chess' }, 'refused helper-failed: no socket', 'error')];
        expect(told(steps)).toEqual([['open', 'Chess', 'Chess', 'failed']]);
        expect(appsOf(computerActions(steps))).toEqual([{ name: 'Chess', bundleId: 'com.apple.Chess' }]);
    });

    test('never holds what was typed, whether the app names a field after it, the call failed or the keys spell it', () => {
        const secret = 'hunter2 is the word';
        const steps = [
            call('computer_act', { action: 'type', app: 'Mail', element: 1, text: secret }, ['done\ttype\tMail', `target\tTextField\t${secret}\t-\t-`]),
            call('computer_act', { action: 'type', app: 'Mail', element: 1, text: secret }, ['done\ttype\tMail', 'target\tTextField\thunter2\t-\t-']),
            call('computer_act', { action: 'set-value', app: 'Mail', element: 1, value: secret }, `refused app-refused: could not set "${secret}"`, 'error'),
            call('computer_act', { action: 'key', app: 'Mail', combo: [...'hunter'] }, ['done\tkey\tMail']),
            call('computer_act', { action: 'click', app: 'Mail', element: 1 }, ['done\tclick\tMail', `target\tTextField\t${secret}\t-\t-`]),
            call('computer_sequence', { app: 'Mail', steps: [{ element: 1, value: secret }] }, ['confirmed\t1'])
        ];
        expect(JSON.stringify(computerActions(steps))).not.toContain('hunter');
        expect(told([call('computer_act', { action: 'key', app: 'Mail', combo: ['cmd+s'] }, 'done\tkey\tMail')])).toEqual([['key', 'cmd+s', 'Mail', 'done']]);
    });

    test('tells a call that went wrong from one the agent makes again', () => {
        const act = { action: 'click', app: 'Mail', element: 4 };
        const outcomes = [
            call('computer_act', act, 'refused awaiting-approval: A card is up', 'error'),
            call('computer_act', act, 'refused app-refused: the button is disabled', 'error'),
            call('computer_act', act, 'The connection closed', 'error'),
            call('computer_wait', { app: 'Mail', text: 'Sent' }, 'refused timeout: Waited 20 s', 'error')
        ];
        expect(computerActions(outcomes).map(({ state, code }) => [state, code])).toEqual([
            ['held', 'awaiting-approval'],
            ['failed', 'app-refused'],
            ['failed', null],
            ['held', 'timeout']
        ]);
    });

    test('takes the computer tools and leaves the others to their own lines', () => {
        expect(['computer_act', 'computer_state', 'browser_go', 'computer_new_one'].map(takesComputerTool)).toEqual([true, true, false, false]);
    });
});
