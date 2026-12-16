import { afterEach, describe, expect, jest, test } from 'bun:test';
import { act } from 'react';
import type { DesktopBridge } from '@/desktop/bridge';
import { HostPrint } from '@/extensions/host/HostPrint';
import { RenderHolds, useRenderReady } from '@/extensions/host/print-job';
import { printWidth, renderPdf, scopedCss } from '@/extensions/host/print-render';
import { mount } from '../../../testing/dom';

const HERE = { current: () => true };

afterEach(() => {
    jest.useRealTimers();
    delete window.ruimteDesktop;
    Reflect.deleteProperty(document, 'fonts');
});

/* Lets React draw and the render look again, `ms` on the fake clock. */
async function turn(ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += 100) {
        await act(async () => {
            jest.advanceTimersByTime(100);
            await Promise.resolve();
        });
    }
}

describe('a render', () => {
    test('draws as wide as the page it prints on leaves, by size, orientation and margins', () => {
        expect(printWidth(undefined)).toBe(717);
        expect(printWidth({ size: 'A4', landscape: true })).toBe(1045);
        expect(printWidth({ size: 'Letter', margins: 'none' })).toBe(816);
    });

    test("holds an extension's styles to what it draws, and a stray brace cannot close that", () => {
        const css = scopedCss('h1 { color: red; } } body { display: none; }');

        expect(css).toStartWith('@scope (#ruimte-print-root) {');
        expect(css).toContain('h1 { color: red; }');
        expect(css.trimEnd()).toEndWith('}');
        expect(css.match(/}/g)?.length).toBe(css.match(/{/g)?.length);
    });

    // The page of a test parses no `@page`, so only the font rule is held here.
    test('keeps the font rules of an extension outside the scope, where a browser reads them', () => {
        const css = scopedCss('h1 { color: red; } @font-face { font-family: Brand; src: url(brand.woff2); }');

        expect(css).toStartWith('@font-face');
        expect(css.indexOf('h1')).toBeGreaterThan(css.indexOf('@scope'));
    });

    test('waits for every component that holds it, also one that said it was ready before it held', () => {
        const holds = new RenderHolds();
        const early = {};
        const late = {};

        holds.release(early);
        holds.hold(early);
        holds.hold(late);

        expect(holds.done).toBe(false);

        holds.release(late);

        expect(holds.done).toBe(true);
    });

    test('prints only once every component that holds it is ready, and answers a failure inside as an error, never a PDF of it', async () => {
        const printed: unknown[] = [];
        const page = mount();
        let ready: () => void = () => undefined;
        const Holding = () => {
            ready = useRenderReady();

            return <p>Plan</p>;
        };
        const Failing = (): never => {
            throw new Error('No data');
        };

        window.ruimteDesktop = {
            printToPdf: async (options: unknown) => {
                printed.push(options);

                return new Uint8Array([37, 80, 68, 70]);
            }
        } as unknown as DesktopBridge;
        // The page of the tests loads no fonts, so it has no `document.fonts` to say they loaded.
        Object.defineProperty(document, 'fonts', { value: { status: 'loaded' }, configurable: true });
        jest.useFakeTimers();
        await page.render(<HostPrint />);

        const held = renderPdf(<Holding />, { format: 'pdf', page: { landscape: true } }, HERE);

        await turn(1_000);

        expect(printed).toEqual([]);

        ready();
        await turn(1_000);

        expect(await held).toEqual({ bytes: new Uint8Array([37, 80, 68, 70]), mime: 'application/pdf' });
        expect(printed).toEqual([{ pageSize: 'A4', landscape: true, margins: 'default' }]);

        const failed = renderPdf(<Failing />, { format: 'pdf' }, HERE);

        failed.catch(() => undefined);
        await turn(1_000);

        await expect(failed).rejects.toMatchObject({ code: 'failed', message: 'What it draws failed: No data' });
        expect(printed).toHaveLength(1);
    });

    test('answers unsupported in a window without the app, cancelled once stopped, and unavailable once the window moved', async () => {
        const stopped = new AbortController();

        stopped.abort();

        await expect(renderPdf(null, { format: 'pdf' }, HERE)).rejects.toMatchObject({ code: 'unsupported' });
        await expect(renderPdf(null, { format: 'pdf', signal: stopped.signal }, HERE)).rejects.toMatchObject({ code: 'cancelled' });
        await expect(renderPdf(null, { format: 'pdf' }, { current: () => false })).rejects.toMatchObject({ code: 'unavailable' });
    });
});
