import { beforeEach, describe, expect, test } from 'bun:test';
import { addTranscriptDelta, useVoice } from './state';

describe('voice transcript', () => {
    beforeEach(() => useVoice.setState({ transcript: [], actions: [], phase: 'idle', error: null }));

    test('keeps received model text when the user interrupts', () => {
        addTranscriptDelta('assistant', 'I can explain ', 1_000, 1_500);
        addTranscriptDelta('assistant', 'that.', 1_500, 2_000);
        addTranscriptDelta('user', 'Stop', 1_800, 2_100);

        expect(useVoice.getState().transcript).toMatchObject([
            { speaker: 'assistant', text: 'I can explain that.', interrupted: true },
            { speaker: 'user', text: 'Stop', interrupted: false }
        ]);
    });

    test('keeps a paused speaker in one utterance without leading indentation', () => {
        addTranscriptDelta('user', ' Add a note', 0, 500);
        addTranscriptDelta('user', ' about tomorrow', 4_000, 4_500);

        expect(useVoice.getState().transcript.map((utterance) => utterance.text)).toEqual(['Add a note about tomorrow']);
    });
});
