import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { BrowserSignIn, BrowserSignInAnswer } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { browserRegistry, useBrowser } from '@/clients/browser/registry';
import { BrowserToolbar } from '@/nodes/BrowserBody';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { mount, until, type Mounted } from '../../testing/dom';

const ID = 'page';
const GUEST = 7;
const windowWithBridge = window as unknown as { ruimteDesktop?: unknown };
const before = windowWithBridge.ruimteDesktop;

let page: Mounted;
let parking: HTMLElement;
let key: string;
/* The registry listens to the shell once, from the first test on. */
let signIn: (event: BrowserSignIn) => void;
let answers: BrowserSignInAnswer[];
let accepts: boolean;
let asked: number[];
let reloads: number;

beforeEach(async () => {
    answers = [];
    asked = [];
    accepts = true;
    reloads = 0;
    windowWithBridge.ruimteDesktop = {
        platform: 'darwin',
        onBrowserSignIn: (listener: typeof signIn) => {
            signIn = listener;

            return () => undefined;
        },
        answerBrowserSignIn: (answer: BrowserSignInAnswer) => answers.push(answer),
        acceptBrowserCertificate: async (id: number) => {
            asked.push(id);

            return accepts;
        }
    };
    key = endpointKey(useEndpoints.getState().activeId, ID);
    const element = browserRegistry.ensure(key, 'https://localhost:5173/')!;
    Object.assign(element, { getWebContentsId: () => GUEST, reloadIgnoringCache: () => void (reloads += 1) });
    parking = document.createElement('div');
    parking.append(element);
    document.body.append(parking);
    page = mount();
    await page.render(<BrowserToolbar id={ID} focused />);
});

afterEach(async () => {
    await page.unmount();
    browserRegistry.destroy(key);
    parking.remove();
    windowWithBridge.ruimteDesktop = before;
});

function button(label: string): HTMLButtonElement | undefined {
    return [...parking.querySelectorAll('button')].find((entry) => entry.textContent === label);
}

function field(label: string): HTMLInputElement {
    const id = [...parking.querySelectorAll('label')].find((entry) => entry.textContent === label)!.htmlFor;

    return document.getElementById(id) as HTMLInputElement;
}

async function fill(label: string, value: string): Promise<void> {
    await act(async () => {
        const input = field(label);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

async function ask(request: BrowserSignIn['request']): Promise<void> {
    await act(async () => signIn({ webContentsId: GUEST, request }));
}

test('a page behind a password asks for it and hands over what the person filled in', async () => {
    await ask({ id: 3, origin: 'http://staging.example.com', again: false });
    expect(parking.textContent).toContain('Sign in to');
    expect(parking.textContent).toContain('staging.example.com');
    expect(parking.textContent).toContain('The connection is not encrypted.');
    expect(field('Password').type).toBe('password');

    await fill('User name', 'bas');
    await fill('Password', 'secret');
    await act(async () => button('Sign in')!.click());
    expect(answers).toEqual([{ webContentsId: GUEST, id: 3, credentials: { username: 'bas', password: 'secret' } }]);

    await ask(null);
    expect(parking.querySelector('form')).toBeNull();
    expect(JSON.stringify(useBrowser.getState().byKey[key])).not.toContain('secret');
});

test('a refused password asks again with empty fields, and Cancel goes without', async () => {
    await ask({ id: 3, origin: 'https://staging.example.com', again: false });
    expect(parking.textContent).not.toContain('incorrect');
    expect(parking.textContent).not.toContain('not encrypted');
    await fill('Password', 'typo');

    await ask({ id: 4, origin: 'https://staging.example.com', again: true });
    expect(parking.textContent).toContain('The user name or password is incorrect.');
    expect(field('Password').value).toBe('');

    await act(async () => button('Cancel')!.click());
    expect(answers).toEqual([{ webContentsId: GUEST, id: 4, credentials: null }]);
});

async function fail(url: string, code: number): Promise<void> {
    await act(async () => useBrowser.getState().patch(key, { loading: false, error: { url, code, description: 'ERR' } }));
}

test('a local server with its own certificate loads again once the person accepted it', async () => {
    await fail('https://localhost:5173/', -202);
    accepts = false;
    await act(async () => button('Open anyway…')!.click());
    expect(asked).toEqual([GUEST]);
    expect(reloads).toBe(0);

    accepts = true;
    await act(async () => button('Open anyway…')!.click());
    await until(() => reloads === 1);
    expect(useBrowser.getState().byKey[key]?.error).toBeNull();
});

test('a public site and a failure without a certificate offer no way around it', async () => {
    await fail('https://example.com/', -202);
    expect(button('Try again')).toBeDefined();
    expect(button('Open anyway…')).toBeUndefined();

    await fail('https://localhost:5173/', -107);
    expect(button('Open anyway…')).toBeUndefined();
});
