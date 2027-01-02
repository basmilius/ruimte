import { afterEach, beforeEach, expect, test } from 'bun:test';
import { outsideAct } from './render-stage';

const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let before: boolean | undefined;

beforeEach(() => {
    before = scope.IS_REACT_ACT_ENVIRONMENT;
    scope.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    scope.IS_REACT_ACT_ENVIRONMENT = before;
});

test('calls outside act that overlap hand the flag of the tests back once the last of them ends', async () => {
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const calls = [outsideAct(() => first.promise), outsideAct(() => second.promise)];

    expect(scope.IS_REACT_ACT_ENVIRONMENT).toBe(false);

    first.resolve();
    await calls[0];

    expect(scope.IS_REACT_ACT_ENVIRONMENT).toBe(false);

    second.resolve();
    await calls[1];

    expect(scope.IS_REACT_ACT_ENVIRONMENT).toBe(true);
});
