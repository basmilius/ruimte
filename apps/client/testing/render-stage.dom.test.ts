import { expect, test } from 'bun:test';
import { outsideAct } from './render-stage';

const flag = (): unknown => (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

test('calls outside act that overlap hand the flag of the tests back once the last of them ends', async () => {
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const calls = [outsideAct(() => first.promise), outsideAct(() => second.promise)];

    expect(flag()).toBe(false);

    first.resolve();
    await calls[0];

    expect(flag()).toBe(false);

    second.resolve();
    await calls[1];

    expect(flag()).toBe(true);
});
