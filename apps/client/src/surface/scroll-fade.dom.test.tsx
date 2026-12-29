import { afterEach, beforeEach, expect, test } from 'bun:test';
import { markScrollFade } from '@/surface/scroll-fade';

let scroller: HTMLElement;
let height: number;
let stop: (() => void) | undefined;

function fades(): string[] {
    return ['data-fade-start', 'data-fade-end'].filter((name) => scroller.hasAttribute(name));
}

function scrollTo(top: number): void {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event('scroll'));
}

beforeEach(() => {
    height = 500;
    scroller = document.createElement('div');
    // Nothing has a layout here.
    Object.defineProperties(scroller, { clientHeight: { get: () => 200 }, scrollHeight: { get: () => height } });
    document.body.append(scroller);
    stop = markScrollFade(scroller);
});

afterEach(() => {
    stop?.();
    scroller.remove();
});

test('a column fades only at an end that hides something', () => {
    expect(fades()).toEqual(['data-fade-end']);
    scrollTo(1);
    expect(fades()).toEqual(['data-fade-start', 'data-fade-end']);
    scrollTo(300);
    expect(fades()).toEqual(['data-fade-start']);
    scrollTo(0);
    expect(fades()).toEqual(['data-fade-end']);
});

test('a row that goes until the rest fits takes the fade with it', async () => {
    const row = scroller.appendChild(document.createElement('div'));
    await Promise.resolve();
    expect(fades()).toEqual(['data-fade-end']);

    height = 200;
    row.remove();
    await Promise.resolve();
    expect(fades()).toEqual([]);
});
