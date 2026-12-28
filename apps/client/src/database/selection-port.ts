import type { DatabaseSelection } from '@adecore/database';

type SelectionTaker = (selection: DatabaseSelection, anchor: Element) => Promise<void>;

let taker: SelectionTaker | null = null;

/* What Add to chat does with a selection. The chats are above the databases, so `wiring` hands it in. */
export function provideDatabaseSelection(take: SelectionTaker): void {
    taker = take;
}

export function takeDatabaseSelection(selection: DatabaseSelection, anchor: Element): void {
    void taker?.(selection, anchor);
}
