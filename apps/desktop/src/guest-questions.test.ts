import { describe, expect, test } from 'bun:test';
import { GuestQuestions, isAppLink, leaveQuestion, openAppQuestion } from './guest-questions';

const MAIL = { url: 'mailto:bas@example.com', from: 'https://example.com/contact' };

class FakeGuest {
    private input: (event: unknown, input: { type: string }) => void = () => undefined;
    private unload: (event: { preventDefault(): void }) => void = () => undefined;

    on(event: 'input-event' | 'will-prevent-unload', listener: (event: never, input: never) => void): void {
        if (event === 'input-event') {
            this.input = listener as typeof this.input;
        } else {
            this.unload = listener as unknown as typeof this.unload;
        }
    }

    send(type: string): void {
        this.input({}, { type });
    }

    /* Whether the page went away although it asked to stay. */
    leaves(): boolean {
        let left = false;
        this.unload({ preventDefault: () => void (left = true) });

        return left;
    }
}

function setup(answer: { leave?: boolean | null; leaveTakesMs?: number; open?: () => Promise<boolean>; isAgentControlled?: () => boolean } = {}) {
    const guest = new FakeGuest();
    const clock = { now: 1_000 };
    const asked: string[] = [];

    const questions = new GuestQuestions<FakeGuest>(
        {
            isAgentControlled: answer.isAgentControlled,
            askLeave: () => {
                asked.push('leave');
                clock.now += answer.leaveTakesMs ?? 0;

                return answer.leave === undefined ? false : answer.leave;
            },
            askOpenApp: async (_guest, link) => {
                asked.push(link.url);

                return answer.open === undefined ? true : answer.open();
            }
        },
        () => clock.now
    );
    questions.watch(guest);

    return { guest, clock, asked, questions };
}

describe('a page that asks to stay', () => {
    test('keeps shell questions out of agent control and discards synthetic gestures after detachment', async () => {
        let controlled = true;
        const { guest, asked, questions } = setup({ leave: true, isAgentControlled: () => controlled });

        guest.send('mouseDown');
        expect(guest.leaves()).toBe(false);
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);
        expect(asked).toEqual([]);

        controlled = false;
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);
        guest.send('mouseDown');
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(true);
        expect(guest.leaves()).toBe(true);
    });

    test('goes only when the person lets it', () => {
        const staying = setup({ leave: false });
        expect(staying.guest.leaves()).toBe(false);
        expect(staying.asked).toEqual(['leave']);

        expect(setup({ leave: true }).guest.leaves()).toBe(true);
    });

    test('asks once per press, and what the person said holds until the next', () => {
        for (const leave of [false, true]) {
            const { guest, asked } = setup({ leave });
            guest.send('mouseDown');
            const left = [guest.leaves(), guest.leaves(), guest.leaves()];
            guest.send('mouseUp');
            guest.send('mouseMove');
            left.push(guest.leaves());

            expect(left).toEqual([leave, leave, leave, leave]);
            expect(asked).toEqual(['leave']);

            guest.send('rawKeyDown');
            guest.leaves();
            expect(asked).toEqual(['leave', 'leave']);
        }
    });

    test('asks again when the person drives the page from outside it', () => {
        const { guest, asked, questions } = setup({ leave: false });
        guest.leaves();
        questions.driven(guest);
        guest.leaves();
        guest.leaves();

        expect(asked).toEqual(['leave', 'leave']);
    });

    test('stays with nobody there, and still asks once somebody is', () => {
        const { guest, asked } = setup({ leave: null });

        expect(guest.leaves()).toBe(false);
        expect(guest.leaves()).toBe(false);
        expect(asked).toEqual(['leave', 'leave']);
    });
});

describe('a link to another app', () => {
    test('opens after a click and a yes', async () => {
        const { guest, asked, questions } = setup();
        guest.send('mouseDown');

        expect(await questions.mayOpenApp(guest, MAIL)).toBe(true);
        expect(asked).toEqual([MAIL.url]);
    });

    test('stays closed when the person says no', async () => {
        const { guest, questions } = setup({ open: async () => false });
        guest.send('mouseDown');

        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);
    });

    test('asks nothing when a script opens it, or a move or an old click came before it', async () => {
        const { guest, clock, asked, questions } = setup();
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);

        guest.send('mouseMove');
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);

        guest.send('mouseDown');
        clock.now += 5_000;
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);
        expect(asked).toEqual([]);
    });

    test('asks once per click, and never a second question over an open one', async () => {
        const answers: ((open: boolean) => void)[] = [];
        const { guest, asked, questions } = setup({ open: () => new Promise((resolve) => answers.push(resolve)) });
        guest.send('mouseDown');
        const first = questions.mayOpenApp(guest, MAIL);
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);

        guest.send('mouseDown');
        expect(await questions.mayOpenApp(guest, MAIL)).toBe(false);

        answers[0]!(true);
        expect(await first).toBe(true);
        expect(asked).toHaveLength(1);
    });

    test('still counts the click when the page first asked to stay, but a yes to leave is no click by itself', async () => {
        const clicked = setup({ leave: true, leaveTakesMs: 5_000 });
        clicked.guest.send('mouseDown');
        clicked.guest.leaves();
        expect(await clicked.questions.mayOpenApp(clicked.guest, MAIL)).toBe(true);

        const scripted = setup({ leave: true, leaveTakesMs: 5_000 });
        scripted.guest.leaves();
        expect(await scripted.questions.mayOpenApp(scripted.guest, MAIL)).toBe(false);
    });

    test('never opens a page, a local file or a script', async () => {
        expect(isAppLink('mailto:bas@example.com')).toBe(true);
        expect(isAppLink('tel:112')).toBe(true);
        expect(isAppLink('vscode://file/a')).toBe(true);

        for (const url of ['', 'not an address', 'https://example.com/', 'FILE:///etc/hosts', 'javascript:alert(1)', 'data:text/html,hi']) {
            expect(isAppLink(url)).toBe(false);
        }

        const { guest, asked, questions } = setup();
        guest.send('mouseDown');
        expect(await questions.mayOpenApp(guest, { ...MAIL, url: 'file:///Applications/Calculator.app' })).toBe(false);
        expect(asked).toEqual([]);
    });
});

describe('the questions', () => {
    test('name the app, the site and the address, and Enter opens nothing', () => {
        expect(openAppQuestion('en-US', 'Mail.app', MAIL)).toEqual({
            type: 'question',
            buttons: ['Open', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
            message: 'Open this link in Mail?',
            detail: 'example.com wants to open this:\nmailto:bas@example.com'
        });
    });

    test('do without a name for the app or the site', () => {
        const question = openAppQuestion('nl', '', { url: 'probe:hello', from: '' });
        expect(question.message).toBe('Deze link openen in een andere app?');
        expect(question.detail).toBe('Deze pagina wil dit openen:\nprobe:hello');
    });

    test('mark an address that is cut', () => {
        const address = (length: number) => openAppQuestion('en', 'Mail', { ...MAIL, url: 'probe:'.padEnd(length, 'a') }).detail.split('\n')[1]!;

        expect(address(300)).toBe('probe:'.padEnd(300, 'a'));
        expect(address(301)).toBe(`${'probe:'.padEnd(300, 'a')}…`);
    });

    test('keep the page when the person presses Enter or Escape', () => {
        expect(leaveQuestion('en')).toMatchObject({ buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1 });
    });
});
