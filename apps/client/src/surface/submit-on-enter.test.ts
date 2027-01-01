import { expect, test } from 'bun:test';
import type { KeyboardEvent } from 'react';
import { submitOnEnter } from './submit-on-enter';

test('Enter submits, except while an input method composes', () => {
    let submitted = 0;
    const onKeyDown = submitOnEnter(() => (submitted += 1));
    const enter = (isComposing: boolean) => ({ key: 'Enter', nativeEvent: { isComposing }, stopPropagation: () => undefined }) as unknown as KeyboardEvent;

    onKeyDown(enter(true));
    expect(submitted).toBe(0);

    onKeyDown(enter(false));
    expect(submitted).toBe(1);
});
