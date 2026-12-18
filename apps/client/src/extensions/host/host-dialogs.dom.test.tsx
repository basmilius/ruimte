import { afterEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { askHost, useHostDialog } from '@/extensions/host/host-dialog-state';
import { HostDialogs } from '@/extensions/host/host-dialogs';
import { clickOn, mount, pressKey, until, type Mounted } from '../../../testing/dom';

let mounted: Mounted | null = null;

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    useHostDialog.setState({ request: null });
});

function field(): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>('[role="dialog"] input');
}

async function type(text: string): Promise<void> {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field(), text);
        field()?.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

/*
 * Asks as an extension does, inside `act`, since the question lands in the store a turn later. The answer comes back in
 * an object, which an async function hands over without waiting for it.
 */
async function ask(request: Parameters<typeof askHost>[0]): Promise<{ answer: Promise<string | null> }> {
    let answer: Promise<string | null> = Promise.resolve(null);

    await act(async () => {
        answer = askHost(request);
    });

    return { answer };
}

async function dismiss(): Promise<void> {
    await act(async () => {
        useHostDialog.getState().request?.answer(null);
    });
}

function okButton(): HTMLButtonElement | null {
    return [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((button) => button.textContent === 'OK') ?? null;
}

describe('the prompt an extension asks', () => {
    test('hides what a person types into a masked field, and answers it on OK', async () => {
        mounted = mount();
        await mounted.render(<HostDialogs />);

        const { answer } = await ask({ title: 'Your key', field: { placeholder: 'trk_', masked: true } });

        await until(() => field() !== null);

        expect(field()?.type).toBe('password');
        expect(field()?.placeholder).toBe('trk_');
        expect(okButton()?.disabled).toBe(true);

        await type(' trk_secret ');
        await clickOn(okButton());

        expect(await answer).toBe('trk_secret');
    });

    test('answers a masked field on Enter, and starts the next question empty', async () => {
        mounted = mount();
        await mounted.render(<HostDialogs />);

        const { answer: first } = await ask({ title: 'Your key', field: { masked: true } });

        await until(() => field() !== null);
        await type('first');
        await pressKey(field() as HTMLInputElement, 'Enter');

        expect(await first).toBe('first');

        const { answer: second } = await ask({ title: 'Another key', field: { masked: true } });

        await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Another key') === true);

        expect(field()?.value).toBe('');

        await dismiss();

        expect(await second).toBeNull();
    });

    test('shows what a person types into a field that is not masked', async () => {
        mounted = mount();
        await mounted.render(<HostDialogs />);

        const { answer } = await ask({ title: 'Its name', field: {} });

        await until(() => field() !== null);

        expect(field()?.type).not.toBe('password');

        await dismiss();

        expect(await answer).toBeNull();
    });
});
