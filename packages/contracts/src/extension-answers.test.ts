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

    void answers.read('week', ask);
    asked[0]!.resolve('first');
    await answers.read('week', ask);

    const slow = answers.reload('week', ask);
    const fast = answers.reload('week', ask);

    asked[2]!.resolve('newest');
    await fast;
    asked[1]!.resolve('older');
    await slow;

    expect(await answers.read('week', ask)).toBe('newest');
    expect(asked).toHaveLength(3);
});

test('asks again only for what a surface reads after everything is dropped', async () => {
    const { asked, ask } = asks();
    let drawn = 0;
    const answers = new KeptAnswers<string>(() => {
        drawn += 1;
    });

    void answers.read('shown', ask);
    void answers.read('left', ask);
    asked[0]!.resolve('a');
    asked[1]!.resolve('b');
    await answers.read('shown', ask);
    answers.drop();

    expect(drawn).toBe(1);
    expect(asked).toHaveLength(2);

    expect(await answers.read('shown', ask)).toBe('a');
    expect(asked).toHaveLength(3);
});

test('asks nothing for an answer nobody read', async () => {
    const { asked, ask } = asks();

    await new KeptAnswers<string>(() => undefined).reload('week', ask);

    expect(asked).toEqual([]);
});
