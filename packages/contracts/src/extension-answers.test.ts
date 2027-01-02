import { expect, test } from 'bun:test';
import { KeptAnswers } from './extension-answers.ts';

function asks() {
    const asked: ReturnType<typeof Promise.withResolvers<string>>[] = [];

    return {
        asked,
        ask: () => {
            const answer = Promise.withResolvers<string>();

            asked.push(answer);

            return answer.promise;
        }
    };
}

test('takes the answer asked last, whichever comes in last', async () => {
    const { asked, ask } = asks();
    const answers = new KeptAnswers<string>(() => undefined);
    const reader = answers.reader();

    void reader.read('week', ask);
    asked[0]!.resolve('first');
    await reader.read('week', ask);

    const slow = answers.reload('week', ask);
    const fast = answers.reload('week', ask);

    asked[2]!.resolve('newest');
    await fast;
    asked[1]!.resolve('older');
    await slow;

    expect(await reader.read('week', ask)).toBe('newest');
    expect(asked).toHaveLength(3);
});

test('asks again only for what a surface reads after everything is dropped', async () => {
    const { asked, ask } = asks();
    let drawn = 0;
    const answers = new KeptAnswers<string>(() => {
        drawn += 1;
    });
    const reader = answers.reader();

    void reader.read('shown', ask);
    void reader.read('left', ask);
    asked[0]!.resolve('a');
    asked[1]!.resolve('b');
    await reader.read('shown', ask);
    answers.drop();

    expect(drawn).toBe(1);
    expect(asked).toHaveLength(2);

    expect(await reader.read('shown', ask)).toBe('a');
    expect(asked).toHaveLength(3);
});

/* Answers over a clock the test moves, and `show`, a component that reads `key` and comes on screen. */
function onScreen() {
    const clock = { now: 0 };
    const answers = new KeptAnswers<string>(
        () => undefined,
        () => clock.now
    );
    const asked: string[] = [];
    const ask = (key: string) => async (): Promise<string> => {
        asked.push(key);

        return `${key} ${asked.length}`;
    };

    return {
        clock,
        asked,
        answers,
        ask,
        async show(key: string) {
            const reader = answers.reader();
            const answer = await reader.read(key, ask(key));

            return { answer, leave: reader.hold() };
        }
    };
}

test('shows what it kept and asks again once nobody had it on screen for a while, and asks nothing beside one that has', async () => {
    const { clock, asked, show } = onScreen();
    const first = await show('week');

    clock.now += 3_600_000;

    const second = await show('week');

    expect(asked).toHaveLength(1);

    first.leave();
    second.leave();
    clock.now += 500;

    const back = await show('week');

    expect(asked).toHaveLength(1);

    back.leave();
    clock.now += 5_000;

    expect((await show('week')).answer).toBe('week 1');
    expect(asked).toHaveLength(2);
    await Promise.resolve();
    expect((await show('week')).answer).toBe('week 2');
    expect(asked).toHaveLength(2);
});

test('holds what a component on screen reads later, as a child of it does that draws by itself', async () => {
    const { clock, asked, answers, ask } = onScreen();
    const reader = answers.reader();

    reader.hold();
    await reader.read('late', ask('late'));
    clock.now += 3_600_000;
    await reader.read('late', ask('late'));

    expect(asked).toEqual(['late']);
});

test('waits with asking again for a component that reads a second answer before it is on screen', async () => {
    const { clock, asked, answers, ask } = onScreen();

    await answers.reader().read('a', ask('a'));
    clock.now += 30_000;
    await answers.reader().read('a', ask('a'));

    expect(asked).toEqual(['a']);
});

test('keeps the fifty answers read last of those nobody reads, and every one on screen', async () => {
    const { clock, asked, show } = onScreen();

    await show('shown');

    for (let i = 0; i < 80; i += 1) {
        (await show(`word ${i}`)).leave();
        clock.now += 2_000;
    }

    await show('shown');
    await show('word 79');
    await show('word 0');

    // Kept and asked again beside it, and gone so asked for the first time again.
    expect(asked.slice(81)).toEqual(['word 79', 'word 0']);
    expect((await show('word 79')).answer).toBe('word 79 82');
});

test('asks nothing for an answer nobody read', async () => {
    const { asked, ask } = asks();

    await new KeptAnswers<string>(() => undefined).reload('week', ask);

    expect(asked).toEqual([]);
});
