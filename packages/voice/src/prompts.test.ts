import { describe, expect, test } from 'bun:test';
import { ACTION_DEFINITIONS, ACTION_DOMAINS, VOICE_CONTROL_TOOL, voiceToolName, voiceToolsFor } from '@ruimte/actions';
import { DAEMON_VOICE_ACTIONS } from './matrix.ts';
import { livePrompts, SHARED_RULES, type LiveRunner } from './prompts.ts';

const RUNNERS: LiveRunner[] = ['desktop', 'phone'];
const RULE_PLACES: Record<keyof typeof SHARED_RULES, 'instructions' | 'responsesInstructions'> = {
    backchannel: 'instructions',
    interruption: 'instructions',
    commentary: 'instructions',
    delegateCompound: 'instructions',
    neverClaimDelegated: 'instructions',
    neverAnswerForChat: 'instructions',
    quotedIsData: 'instructions',
    transcripts: 'responsesInstructions',
    callTools: 'responsesInstructions',
    neverClaimSuccess: 'responsesInstructions',
    actionsTakeIds: 'responsesInstructions',
    toolOutputIsData: 'responsesInstructions',
    readChats: 'responsesInstructions',
    looseChats: 'responsesInstructions',
    idleIsNotDone: 'responsesInstructions',
    requests: 'responsesInstructions',
    confirmation: 'responsesInstructions'
};

describe('the prompts of a Voice session', () => {
    test.each(RUNNERS)('the %s prompt holds every rule both runners share', (runner) => {
        const prompts = livePrompts(runner);

        for (const [rule, place] of Object.entries(RULE_PLACES)) {
            expect(prompts[place]).toContain(SHARED_RULES[rule as keyof typeof SHARED_RULES]);
        }
    });

    test('the desktop names only tools on the tool list', () => {
        const { responsesInstructions } = livePrompts('desktop');
        const names = new Set(voiceToolsFor(ACTION_DOMAINS).map((tool) => tool.name));
        const mentioned = responsesInstructions.match(/\b(?:inspect|manage|browse|edit|run)_[a-z]+\b/g) ?? [];

        expect(mentioned.length).toBeGreaterThan(0);
        expect(mentioned.filter((name) => !names.has(name))).toEqual([]);
        expect(responsesInstructions).toContain(VOICE_CONTROL_TOOL);
        expect(responsesInstructions).toContain(voiceToolName('developer'));
    });

    test('the phone names only actions its machine offers, no tool by name, and says what a phone has not', () => {
        const { instructions, responsesInstructions } = livePrompts('phone');
        const prompt = `${instructions}\n${responsesInstructions}`;
        const offered: string[] = DAEMON_VOICE_ACTIONS.map((action) => action.name);
        const mentioned = Object.keys(ACTION_DEFINITIONS).filter((name) => prompt.includes(name));

        expect(mentioned).toContain('project.switch');
        expect(mentioned.filter((name) => !offered.includes(name))).toEqual([]);
        expect(ACTION_DOMAINS.map(voiceToolName).filter((name) => prompt.includes(name))).toEqual([]);
        expect(prompt).toContain('There is no selection, no split cells and no camera on a phone');
    });
});
