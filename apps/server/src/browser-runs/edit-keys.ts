import { editCommand } from '../browser/key-event.ts';
import type { PageInput } from './page-driver.ts';

type KeyInput = Extract<PageInput, { kind: 'key' }>;

/*
 * The edit a chord asks for where the browser does not make it of the keys, such as Control+A on a Mac, so a chord
 * does the same in every browser on every machine. `own` is the modifier the browser does listen to.
 */
export function missingEdit({ key, phase, modifiers = 0 }: KeyInput, own: number): string | null {
    return phase === 'up' || (modifiers & own) !== 0 ? null : editCommand(key, modifiers);
}

/* Has the page make that edit once the key arrives, unless the page took the key for itself. */
export function editOnKeyScript(command: string): string {
    return `addEventListener('keydown', (event) => { if (!event.defaultPrevented) { event.preventDefault(); document.execCommand(${JSON.stringify(command)}); } }, { once: true, signal: AbortSignal.timeout(1000) })`;
}
