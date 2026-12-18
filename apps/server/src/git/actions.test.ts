import { expect, test } from 'bun:test';
import { pushFailure } from './actions.ts';

const FAILED = "error: failed to push some refs to 'origin'";

test('a push that ran out of time names the pre-push hook only when the repository has one', () => {
    const ended = 'git push took longer than 2 minutes, so the machine stopped it.';

    expect(pushFailure(ended, true, true)).toBe(`${ended} The pre-push hook of this repository runs within that time.`);
    expect(pushFailure(ended, true, false)).toBe(ended);
});

test('a ref the remote refused is not put down to the pre-push hook', () => {
    const rejected = ` ! [rejected]        main -> main (fetch first)\n${FAILED}`;

    expect(pushFailure(rejected, false, true)).toBe(rejected);
});

test('without a pre-push hook a failure is what git wrote', () => {
    expect(pushFailure(FAILED, false, false)).toBe(FAILED);
});
