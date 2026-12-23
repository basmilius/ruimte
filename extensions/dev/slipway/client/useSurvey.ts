import { getServer, useEvent } from '@ruimte/extension/client';
import { useEffect, useState } from 'react';
import type { Api, Outcome, Place, Survey } from '../server';

export type SurveyState = { state: 'loading' } | { state: 'failed'; message: string } | { state: 'answered'; answer: Outcome<Survey> };

/**
 * The commits of the release, read again when git moves. It holds the last answer while it asks again, where `.use()` would take
 * the notes a person is typing off the screen.
 */
export function useSurvey(place: Place, folder: string, pins: Record<string, string | null>): { survey: SurveyState; busy: boolean; refresh(): void } {
    const [asked, setAsked] = useState(0);
    const [last, setLast] = useState<{ question: string; folder: string; survey: SurveyState } | null>(null);
    const pinned = JSON.stringify(pins);
    const question = JSON.stringify([folder, pinned, asked]);

    useEffect(() => {
        let isStale = false;

        void getServer<Api>()
            .survey({ id: place.id, folder: place.folder }, folder, JSON.parse(pinned))
            .then((answer) => {
                if (!isStale) {
                    setLast({
                        question,
                        folder,
                        survey: answer.ok ? { state: 'answered', answer: answer.value } : { state: 'failed', message: answer.error.message }
                    });
                }
            });

        return () => {
            isStale = true;
        };
    }, [place.id, place.folder, folder, pinned, question]);

    const refresh = () => setAsked((count) => count + 1);

    // Paths alone are a change in the working tree, which moves no commit.
    useEvent('git.changed', ({ paths }) => {
        if (paths === null) {
            refresh();
        }
    });

    return {
        survey: last === null || last.folder !== folder ? { state: 'loading' } : last.survey,
        busy: last?.question !== question,
        refresh
    };
}
