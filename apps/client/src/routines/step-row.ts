import type { KeyboardEvent } from 'react';

const STEPS: Readonly<Record<string, (index: number, last: number) => number>> = {
    ArrowUp: (index) => Math.max(0, index - 1),
    ArrowDown: (index, last) => Math.min(last, index + 1),
    Home: () => 0,
    End: (_index, last) => last
};

/* The arrows walk the rows. Resolves the key of the row that has the focus now, or null for any other key. */
export function stepRow(event: KeyboardEvent<HTMLElement>): string | null {
    const step = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ? undefined : STEPS[event.key];

    if (step === undefined || !(event.target instanceof HTMLElement) || event.target.dataset['routineRow'] === undefined) {
        return null;
    }

    event.preventDefault();
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-routine-row]')];
    const next = rows[step(rows.indexOf(event.target), rows.length - 1)];
    next?.focus();

    return next?.dataset['routineRow'] ?? null;
}
