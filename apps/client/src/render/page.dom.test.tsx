import { afterEach, expect, test } from 'bun:test';
import { fitTables } from './page';

afterEach(() => {
    document.body.replaceChildren();
});

/* A table as wide as `width` in a box with `room`, since happy-dom lays nothing out. */
function tableOf(room: number, width: number, around = ''): { container: HTMLElement; table: HTMLElement } {
    const container = document.createElement('div');

    container.innerHTML = `<div ${around}><div class="box"><table><tbody><tr><td>Cell</td></tr></tbody></table></div></div>`;
    document.body.append(container);

    const table = container.querySelector('table')!;

    Object.defineProperty(container.querySelector('.box'), 'clientWidth', { value: room });
    Object.defineProperty(table, 'scrollWidth', { value: width });

    return { container, table };
}

test('draws a table wider than its text smaller, so its last column stays on the page', () => {
    const wide = tableOf(700, 1000);
    const widest = tableOf(700, 7000);
    const fits = tableOf(700, 700);
    const onCanvas = tableOf(300, 1000, 'data-scene=""');

    for (const { container } of [wide, widest, fits, onCanvas]) {
        fitTables(container);
    }

    expect(wide.table.style.getPropertyValue('zoom')).toBe('0.7');
    expect(wide.table.style.overflowWrap).toBe('');
    expect(widest.table.style.getPropertyValue('zoom')).toBe('0.5');
    expect(widest.table.style.overflowWrap).toBe('anywhere');
    expect(fits.table.getAttribute('style')).toBeNull();
    expect(onCanvas.table.getAttribute('style')).toBeNull();
});
