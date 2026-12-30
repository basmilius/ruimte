import { describe, expect, test } from 'bun:test';
import type { ToolRunStep } from '@adecore/agents-react';
import type { BrowserRunSession } from '@ruimte/contracts';
import { readBrowserRun, shortAddress } from './run';

let ids = 0;

function call(input: Record<string, unknown>, output: string | null, state: 'running' | 'done' | 'error' = 'done'): ToolRunStep {
    ids += 1;
    return { kind: 'call', id: `c${ids}`, tool: 'browser_run', input, output, state, createdAt: ids };
}

const SESSION: BrowserRunSession = {
    sessionId: 's1',
    nodeId: 'chat',
    address: 'localhost/a',
    paused: false,
    busy: true,
    startedAt: 1e6,
    pages: [{ id: 'chrome', browser: 'chrome', width: 1280, height: 800, state: 'working', done: 1, total: 2 }]
};

describe('a run of browser_run calls', () => {
    test('a call that ran out of time is one with the call that waits for it', () => {
        const steps = [
            { do: 'click', text: 'Build' },
            { do: 'wait', text: 'Built' }
        ];
        const first = call({ url: 'http://localhost/a', steps }, 'session\ts1\thttp://localhost/a\npage\tchrome\twaiting\t2/2\tworking\tstill at that step');
        const waited = readBrowserRun([first], [SESSION]);
        expect(waited.now).toMatchObject({ verb: 'wait', object: 'Built' });
        expect(waited.lines.get(first.id)!.map((line) => line.verb)).toEqual(['open', 'click']);

        const second = call({ session: 's1' }, 'session\ts1\thttp://localhost/a\npage\tchrome\tdone\t2/2\tDone');
        const done = readBrowserRun([first, second], []);
        expect(done.now).toBeNull();
        expect([...done.lines.keys()]).toEqual([first.id]);
        expect(done.lines.get(first.id)!.map((line) => [line.verb, line.state])).toEqual([
            ['open', 'done'],
            ['click', 'done'],
            ['wait', 'done']
        ]);
    });

    test('a browser is of this run once a call named it or a call without an answer opened it', () => {
        const other = { ...SESSION, sessionId: 's2', startedAt: 0 };
        const opening = call({ url: 'http://localhost/a' }, null, 'running');
        expect(readBrowserRun([opening], [SESSION, other]).open.map((session) => session.sessionId)).toEqual(['s1']);
        expect(readBrowserRun([call({ session: 's2', steps: [] }, 'session\ts2\thttp://localhost/a')], [SESSION, other]).open.map((s) => s.sessionId)).toEqual([
            's2'
        ]);
    });

    test('a call the machine refused while the last one still ran stands nowhere in the progress', () => {
        const steps = [
            { do: 'click', text: 'Build' },
            { do: 'wait', text: 'Built' }
        ];
        const first = call({ url: 'http://localhost/a', steps }, 'session\ts1\thttp://localhost/a\npage\tchrome\twaiting\t2/2\tworking\tstill at that step');
        const refused = call(
            {
                session: 's1',
                steps: [
                    { do: 'click', text: 'Deploy' },
                    { do: 'click', text: 'Confirm' }
                ]
            },
            'refused busy: chrome still runs the steps of the last call',
            'error'
        );
        expect(readBrowserRun([first, refused], [SESSION]).now).toMatchObject({ verb: 'wait', object: 'Built' });

        const poll = call({ session: 's1' }, 'session\ts1\thttp://localhost/a\npage\tchrome\tdone\t2/2\tDone');
        const done = readBrowserRun([first, refused, poll], []);
        expect(done.lines.get(first.id)!.map((line) => line.verb)).toEqual(['open', 'click', 'wait']);
    });

    test('a page that a later call left alone keeps how far it got', () => {
        const steps = [{ do: 'click', text: 'Build' }];
        const both = call(
            { url: 'http://localhost/a', steps, browsers: ['chrome', 'chrome@390x844'] },
            ['session\ts1\thttp://localhost/a', 'page\tchrome\tdone\t1/1\tA', 'page\tchrome@390x844\tfailed\t1/1\tcovered\tbutton'].join('\n')
        );
        const one = call({ session: 's1', browsers: ['chrome'], steps: [...steps, ...steps] }, 'session\ts1\thttp://localhost/a\npage\tchrome\tdone\t2/2\tA');
        expect(readBrowserRun([both, one], []).pages).toMatchObject([
            { id: 'chrome', done: 2, total: 2, state: 'idle' },
            { id: 'chrome@390x844', done: 0, total: 1, state: 'failed' }
        ]);
    });

    test('says it closed the browser only once every page of the call got there', () => {
        const steps = [{ do: 'click', text: 'Build' }, { do: 'close' }];
        const input = { url: 'http://localhost/a', steps, browsers: ['chrome', 'chrome@390x844'] };
        const verbs = (...rows: string[]) => {
            const made = call(input, ['session\ts1\thttp://localhost/a', ...rows].join('\n'));
            return readBrowserRun([made], [])
                .lines.get(made.id)!
                .map((line) => `${line.verb} ${line.state}`);
        };
        const done = 'page\tchrome\tdone\t2/2\tA';
        expect(verbs(done, 'page\tchrome@390x844\tfailed\t1/2\tcovered\tbutton')).toEqual(['open done', 'click done', 'click failed', 'kept done']);
        expect(verbs(done, 'page\tchrome@390x844\tfailed\t1/2\tcrashed\tgone')).toEqual(['open done', 'click done', 'click failed']);
        expect(verbs(done, 'page\tchrome@390x844\twaiting\t1/2\tworking\tstill')).toEqual(['open done', 'click done']);
        expect(verbs(done, 'page\tchrome@390x844\tdone\t2/2\tA')).toEqual(['open done', 'click done', 'close done']);
        expect(verbs(done, 'page\tchrome@390x844\tmissing\tNo browser')).toEqual(['open done', 'click done', 'close done']);
    });

    test('a page that was no part of the call that closes does not hold its line back', () => {
        const both = call(
            { url: 'http://localhost/a', browsers: ['chrome', 'chrome@390x844'] },
            'session\ts1\thttp://localhost/a\npage\tchrome\tdone\t0/0\tA\npage\tchrome@390x844\tdone\t0/0\tA'
        );
        const closing = call(
            { session: 's1', browsers: ['chrome'], steps: [{ do: 'close' }] },
            'session\ts1\thttp://localhost/a\npage\tchrome\twaiting\t1/1\tworking\t-'
        );
        const poll = call({ session: 's1' }, 'session\ts1\thttp://localhost/a\tended\npage\tchrome\tdone\t1/1\tA\npage\tchrome@390x844\tdone\t0/0\tA');
        expect(readBrowserRun([both, closing, poll], []).lines.get(closing.id)).toMatchObject([{ verb: 'close', state: 'done' }]);
    });

    test('follows the pages that run beside one this version has not', () => {
        const steps = [
            { do: 'click', text: 'Build' },
            { do: 'wait', text: 'Built' }
        ];
        const running = call({ url: 'http://localhost/a', browsers: ['chrome', 'firefox'], steps }, null, 'running');
        const firefox = { id: 'firefox', browser: 'firefox', width: 1280, height: 800, state: 'unsupported', done: 0, total: 0 } as const;
        const read = readBrowserRun([running], [{ ...SESSION, pages: [...SESSION.pages, firefox] }]);
        expect(read.now).toMatchObject({ verb: 'wait', object: 'Built' });
        expect(read.lines.get(running.id)!.map((line) => line.verb)).toEqual(['open', 'click']);
    });

    test('the address is where the pages ended up, not where they began', () => {
        const steps = [{ do: 'click', text: 'Sign in' }];
        const first = call({ url: 'http://localhost/login', steps }, 'session\ts1\thttp://localhost/carts?id=1\npage\tchrome\tdone\t1/1\tCarts');
        expect(readBrowserRun([first], []).address).toBe('localhost/carts');
        const later = call({ session: 's1', steps: [{ do: 'close' }] }, 'session\ts1\thttp://localhost/carts\tended\npage\tchrome\tdone\t1/1\tCarts');
        expect(readBrowserRun([later], []).address).toBe('localhost/carts');
    });

    test('a call the agent wrote wrong counts only when it did not write it again', () => {
        const wrong = call({ url: 'http://localhost/a', steps: [{ do: 'wait' }] }, 'refused bad-step: step 1, wait: needs one of role', 'error');
        expect(readBrowserRun([wrong], []).failed).toBe(1);
        const again = call({ url: 'http://localhost/a' }, 'session\ts1\thttp://localhost/a\npage\tchrome\tdone\t0/0\tA');
        expect(readBrowserRun([wrong, again], []).failed).toBe(0);
    });

    test('a stop by the person is no failure', () => {
        const steps = [{ do: 'click', text: 'Build' }];
        const run = readBrowserRun(
            [call({ url: 'http://localhost/a', steps }, 'session\ts1\thttp://localhost/a\tended\npage\tchrome\tfailed\t1/1\tstopped\tThe person')],
            []
        );
        expect(run).toMatchObject({ failed: 0, stopped: true, pages: [{ state: 'idle' }] });
    });

    test.each([
        ['stopped', { stopped: true, failed: 0 }],
        ['browsers-off', { stopped: true, failed: 0 }],
        ['crashed', { stopped: false, failed: 1 }]
    ])('a call that waits and hears %s ends the steps it waited for', (code, end) => {
        const steps = [{ do: 'click', text: 'Build' }];
        const first = call({ url: 'http://localhost/a', steps }, 'session\ts1\thttp://localhost/a\npage\tchrome\twaiting\t1/1\tworking\tstill at that step');
        expect(readBrowserRun([first, call({ session: 's1' }, `refused\t${code}: it is over`, 'error')], [])).toMatchObject(end);
    });

    test('a call that waits for all pages leaves a failure of another page with the call it was in', () => {
        const session = 'session\ts1\thttp://localhost/a\n';
        const failed = 'page\tchrome@390x844\tfailed\t1/1\tcovered\tbutton';
        const steps = [{ do: 'click', text: 'Build' }];
        const both = call({ url: 'http://localhost/a', browsers: ['chrome', 'chrome@390x844'], steps }, `${session}page\tchrome\tdone\t1/1\tA\n${failed}`);
        const one = call({ session: 's1', browsers: ['chrome'], steps }, `${session}page\tchrome\twaiting\t1/1\tworking\t-`);
        const read = readBrowserRun([both, one, call({ session: 's1' }, `${session}page\tchrome\tdone\t1/1\tA\n${failed}`)], []);
        expect(read.failed).toBe(1);
        expect(read.lines.get(one.id)).toMatchObject([{ verb: 'click', state: 'done' }]);
    });

    test('a refusal that lists the open sessions belongs to none of them', () => {
        const refused = call({ url: 'http://localhost/b' }, 'refused\ttoo-many-sessions: You have 2 open\nsession\ts1\thttp://localhost/a', 'error');
        expect(readBrowserRun([refused], [SESSION]).open).toEqual([]);
    });

    test('a page this version cannot drive is none to look at', () => {
        const firefox = { id: 'opera', browser: 'opera', width: 1280, height: 800, state: 'unsupported', done: 0, total: 0 } as const;
        const running = call({ url: 'http://localhost/a', browsers: ['chrome', 'opera'] }, null, 'running');
        expect(readBrowserRun([running], [{ ...SESSION, pages: [...SESSION.pages, firefox] }]).pages.map((page) => page.live)).toEqual([true, false]);
    });

    test('a word that repeats what was typed is left out', () => {
        const steps = [
            { do: 'fill', label: 'Name', value: 'Ada Lovelace' },
            { do: 'wait', text: 'Hello Ada Lovelace' },
            { do: 'click', role: 'button', name: 'Ada' },
            { do: 'click', text: 'Save' }
        ];
        const run = call({ url: 'http://localhost/', steps }, 'session\ts1\thttp://localhost/\npage\tchrome\tdone\t4/4\t');
        expect(
            readBrowserRun([run], [])
                .lines.get(run.id)!
                .map((line) => line.object)
        ).toEqual(['localhost', 'Name', null, null, 'Save']);
    });

    test('an address loses its query', () => {
        expect(shortAddress('https://example.com/a?token=1#x')).toBe('example.com/a');
        expect(shortAddress('https://example.com/')).toBe('example.com');
        expect(shortAddress('about:blank')).toBeNull();
    });
});
