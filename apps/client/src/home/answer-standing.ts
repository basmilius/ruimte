import { z } from 'zod';
import { create } from 'zustand';
import { storedJson } from '@/state/stored-json';

export const HOME_CLOSED_STORAGE_KEY = 'ruimte.home.closed';

/* By machine, since each keeps a last question of its own. */
const storedClosed = storedJson<Record<string, string>>(HOME_CLOSED_STORAGE_KEY, z.record(z.string(), z.string()));

export type AnswerPut = 'open' | 'folded' | 'closed';

interface Standings {
    /* What the person did with the answer to a question, by the id of that message. */
    put: Record<string, AnswerPut>;
    /* The questions that ran while Home was on screen. */
    followed: Record<string, true>;
}

function kept(): Standings {
    const closed = Object.values(storedClosed.read() ?? {});

    return { put: Object.fromEntries(closed.map((id) => [id, 'closed'])), followed: {} };
}

/* Outside the panel, which goes while a project or the whole conversation is open. */
const useStandings = create<Standings>(kept);

export function useAnswerStanding(id: string | null): { put: AnswerPut | undefined; followed: boolean } {
    const put = useStandings((all) => (id === null ? undefined : all.put[id]));
    const followed = useStandings((all) => id !== null && all.followed[id] === true);

    return { put, followed };
}

export function putAnswer(endpointId: string, id: string, put: AnswerPut): void {
    // Only the last question of a machine has an answer here, so one id for each is all a restart has to know.
    if (put === 'closed') {
        storedClosed.write({ ...storedClosed.read(), [endpointId]: id });
    }

    useStandings.setState((all) => ({ put: { ...all.put, [id]: put } }));
}

export function followAnswer(id: string): void {
    useStandings.setState((all) => (all.followed[id] === true ? all : { followed: { ...all.followed, [id]: true } }));
}

/* For a test, which shares this process with others. */
export function reloadAnswerStandings(): void {
    useStandings.setState(kept(), true);
}
