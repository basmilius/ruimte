import { MAX_RESULT_LENGTH } from '../agent-calls/tasks.ts';

/* The words of a refusal that are kept, since the machine that refused chose them. */
export const MAX_REFUSAL_LENGTH = 500;

// Said where a result is cut to the length every task result has.
const CLIPPED = '\n[The rest of the result was left out.]';

/* A result within the length every task result has. The note on its work stays whole, so the text before it gives the room. */
export function resultText(text: string, note: string | null): string {
    const room = MAX_RESULT_LENGTH - (note === null ? 0 : note.length + 2);
    const shown = text.length > room ? `${text.slice(0, Math.max(0, room - CLIPPED.length))}${CLIPPED}` : text;

    return note === null ? shown : `${shown}\n\n${note}`;
}
