import { z } from 'zod';
import { create } from 'zustand';
import { storedJson } from '@/state/stored-json';

export const HOME_CLOSED_STORAGE_KEY = 'ruimte.home.closed';

const storedClosed = storedJson<string>(HOME_CLOSED_STORAGE_KEY, z.string().min(1));

export type AnswerPut = 'open' | 'folded' | 'closed';

interface Standings {
    /* What the person did with the answer to a question, by the id of that message. */
    put: Record<string, AnswerPut>;
    /* The questions that ran while Home was on screen. */
    followed: Record<string, true>;
}

function kept(): Standings {
    const closed = storedClosed.read();

    return { put: closed === null ? {} : { [closed]: 'closed' }, followed: {} };
}

/* Outside the panel, which goes while a project or the whole conversation is open. */
const useStandings = create<Standings>(kept);

export function useAnswerStanding(id: string | null): { put: AnswerPut | undefined; followed: boolean } {
    const put = useStandings((all) => (id === null ? undefined : all.put[id]));
    const followed = useStandings((all) => id !== null && all.followed[id] === true);

    return { put, followed };
}

export function putAnswer(id: string, put: AnswerPut): void {
    // Only the last question has an answer here, so one id is all a restart has to know.
    if (put === 'closed') {
        storedClosed.write(id);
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
