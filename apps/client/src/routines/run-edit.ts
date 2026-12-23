import type { AgentRoutine, RoutineEntry } from '@ruimte/contracts';
import { useRef, useState } from 'react';
import { refreshRoutines } from '@/routines/routine-list';
import { saveFailureWords, saveRoutineAt } from '@/routines/routine-save';
import { changedRun, type RoutineRunChoice, type RunChange } from '@/routines/run-choice';

interface Edit {
    run: RoutineRunChoice;

    /* The rev the machine wrote it at; null while it is on its way. */
    rev: number | null;
}

/*
 * How a routine runs, changed in place: each pick is a person's save at once. Picks made while a save is on its
 * way go together in the next one, against the rev that save wrote. A failure drops what did not land, so the
 * stored value shows again. `rev` is the one `entry` was read at.
 */
export function useRunEdit(endpointId: string, entry: RoutineEntry, routine: AgentRoutine, rev: number) {
    const [edit, setEdit] = useState<Edit | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const wanted = useRef<RoutineRunChoice | null>(null);
    const saving = useRef(false);

    // What was picked stands until the list caught up with it.
    const ahead = edit !== null && (edit.rev === null || edit.rev > rev) ? edit : null;
    const run = ahead?.run ?? { routine, account: entry.local.account };

    const save = async (from: number): Promise<void> => {
        let landed: Edit | null = null;
        let baseRev = from;
        saving.current = true;

        try {
            while (wanted.current !== null) {
                const next: RoutineRunChoice = wanted.current;
                wanted.current = null;
                baseRev = await saveRoutineAt(endpointId, baseRev, { projectId: entry.projectId, shared: entry.shared, ...next });
                landed = { run: next, rev: baseRev };
            }
        } catch (e) {
            wanted.current = null;
            setFailure(saveFailureWords(e));
        }

        saving.current = false;
        setEdit(landed);
        refreshRoutines(endpointId);
    };

    const change = (picked: RunChange): void => {
        const next = changedRun(wanted.current ?? run, picked);
        wanted.current = next;
        setFailure(null);
        setEdit({ run: next, rev: null });

        if (!saving.current) {
            void save(ahead?.rev ?? rev);
        }
    };

    return { run, failure, change };
}
