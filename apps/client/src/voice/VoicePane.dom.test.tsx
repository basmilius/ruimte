import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type RequestType, type VoicePreferences } from '@ruimte/contracts';
import type { OpenAiCredentialStatus } from '@ruimte/desktop-bridge';
import { act } from 'react';
import { desktop } from '@/desktop/bridge';
import { useSettings } from '@/state/settings';
import { TransportError } from '@/transport-api/transport';
import { useVoice } from '@/voice/state';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText, everything, installDesktop, removeDesktop, typeInto } from '../../testing/dom-helpers';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { machineBridge } from '../../testing/machine-bridge';
import { voicePreferencesForStart } from './machine-preferences';
import { VoicePane } from './VoicePane';

let page: Mounted;
let machine: FakeMachine;
let release: () => void;
let stored: VoicePreferences | null;
let credential: OpenAiCredentialStatus;
let removals: number;

function trigger(label: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
}

async function choose(label: string, option: string): Promise<void> {
    await clickOn(trigger(label));
    await until(() => document.querySelector('[role="option"]') !== null);
    await clickOn([...document.querySelectorAll('[role="option"]')].find((element) => element.textContent?.startsWith(option)) ?? null);
}

async function open(
    answers: readonly RequestType[] | null = null,
    readStored: () => { preferences: VoicePreferences | null } = () => ({ preferences: stored })
): Promise<void> {
    machine = new FakeMachine();
    if (answers !== null) {
        machine.answersOnly(answers);
    }
    machine.answer('voice.preferences', readStored);
    machine.answer('voice.setPreferences', (payload) => {
        stored = payload;
        return { preferences: payload };
    });
    release = connectFakeMachine(machine);
    installDesktop({
        machine: machineBridge('local'),
        openAi: {
            credentialStatus: async () => credential,
            saveApiKey: async () => ({ configured: true, persistent: true }),
            clearApiKey: async () => {
                removals += 1;

                return credential;
            },
            createLiveSession: async () => ({ session: { id: 'session' }, transport: { type: 'webrtc', sdp: 'v=0' } })
        }
    });
    page = mount();
    await page.render(<VoicePane />);
    await until(() => trigger('Conversation voice') !== null);
}

beforeEach(() => {
    stored = null;
    credential = { configured: true, persistent: true };
    removals = 0;
    useSettings.getState().update({ voiceLanguage: 'nl', liveVoice: 'marin', voiceSpeechEagerness: 'medium' });
});

afterEach(async () => {
    await page.unmount();
    release();
    removeDesktop();
});

describe('Settings > Voice, language and voice of the machine', () => {
    test('a machine that stores none shows what this app used, and a pick stores all of it there', async () => {
        await open();
        await until(() => trigger('Conversation language')?.textContent?.includes('Nederlands') === true);
        await choose('Conversation language', 'Deutsch');
        await until(() => machine.requests('voice.setPreferences').length === 1);
        expect(machine.requests('voice.setPreferences')).toEqual([{ language: 'de', voice: 'marin', speechEagerness: 'medium' }]);
        expect(trigger('Conversation language')?.textContent).toContain('Deutsch');
        // Speech to Text keeps its own language on this computer.
        expect(useSettings.getState().voiceLanguage).toBe('nl');
    });

    test('follows what another client of the machine sets', async () => {
        stored = { language: 'ja', voice: 'cedar' };
        await open();
        await until(() => trigger('Conversation language')?.textContent?.includes('日本語') === true);
        expect(trigger('Conversation voice')?.textContent).toContain('Cedar');
        await act(async () => machine.emit('voice.preferences', { preferences: { language: 'fr', voice: 'marin' } }));
        await until(() => trigger('Conversation language')?.textContent?.includes('Français') === true);
        expect(trigger('Conversation voice')?.textContent).toContain('Marin');
    });

    test('the reply speed is stored on the machine, and the next conversation starts with it', async () => {
        stored = { language: 'ja', voice: 'cedar', speechEagerness: 'high' };
        await open();
        await until(() => trigger('Reply speed')?.textContent?.includes('Quick') === true);
        await choose('Reply speed', 'Patient');
        await until(() => machine.requests('voice.setPreferences').length === 1);
        expect(machine.requests('voice.setPreferences')).toEqual([{ language: 'ja', voice: 'cedar', speechEagerness: 'low' }]);
        expect(trigger('Reply speed')?.textContent).toContain('Patient');
        expect(useSettings.getState().voiceSpeechEagerness).toBe('medium');
        expect(await voicePreferencesForStart()).toEqual({ language: 'ja', voice: 'cedar', speechEagerness: 'low' });
    });

    test('nothing can be picked before the machine said what it stores, and a failed read is asked again', async () => {
        stored = { language: 'ja', voice: 'cedar' };
        let reachable = false;
        await open(null, () => {
            if (!reachable) {
                throw new TransportError('timeout', 'The machine did not answer.');
            }

            return { preferences: stored };
        });
        await until(() => everything().includes('The machine did not answer.'));
        expect(trigger('Conversation voice')!.hasAttribute('disabled')).toBe(true);
        expect(trigger('Reply speed')!.hasAttribute('disabled')).toBe(true);

        reachable = true;
        await clickOn(buttonWithText('Try again'));
        await until(() => trigger('Conversation language')?.textContent?.includes('日本語') === true);
        await choose('Reply speed', 'Patient');
        await until(() => machine.requests('voice.setPreferences').length === 1);
        expect(machine.requests('voice.setPreferences')).toEqual([{ language: 'ja', voice: 'cedar', speechEagerness: 'low' }]);
    });

    test('a machine from before the reply speed leaves only that to this app', async () => {
        stored = { language: 'ja', voice: 'cedar' };
        await open();
        machine.answer('voice.setPreferences', ({ language, voice }) => ({ preferences: { language, voice } }));
        await until(() => trigger('Conversation language')?.textContent?.includes('日本語') === true);
        expect(trigger('Reply speed')?.textContent).toContain('Balanced');
        await choose('Reply speed', 'Quick');
        await until(() => useSettings.getState().voiceSpeechEagerness === 'high');
        expect(trigger('Reply speed')?.textContent).toContain('Quick');
        expect(await voicePreferencesForStart()).toEqual({ language: 'ja', voice: 'cedar', speechEagerness: 'high' });
    });

    test('a machine that keeps none of its own leaves all of it to this app', async () => {
        const older = (Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'voice.preferences' && type !== 'voice.setPreferences');
        await open(older);
        expect(trigger('Conversation language')).toBeNull();
        await choose('Conversation voice', 'Cedar');
        await choose('Reply speed', 'Patient');
        expect(useSettings.getState().liveVoice).toBe('cedar');
        expect(useSettings.getState().voiceSpeechEagerness).toBe('low');
        expect(machine.requests('voice.preferences')).toEqual([]);
        expect(machine.requests('voice.setPreferences')).toEqual([]);
    });
});

describe('Settings > Voice, the API key', () => {
    test('a key the machine kept after a removal is said, and can be removed again', async () => {
        credential = { configured: false, persistent: false, machineKeyLeft: true };
        await open();
        await until(() => document.body.textContent?.includes('This machine still holds the key for Voice.') === true);

        await clickOn(trigger('Remove API key'));

        expect(removals).toBe(1);
    });

    test('a saved key replaces the failure to read the one before it', async () => {
        await open();
        await page.unmount();
        installDesktop({
            machine: machineBridge('local'),
            openAi: {
                ...desktop()!.openAi!,
                credentialStatus: async () => {
                    throw new Error('The key could not be read.');
                }
            }
        });
        useVoice.setState({ credential: null });
        page = mount();
        await page.render(<VoicePane />);
        await until(() => everything().includes('The key could not be read.'));

        await typeInto(document.querySelector<HTMLInputElement>('#openai-api-key')!, 'sk-test');
        await clickOn(buttonWithText('Save'));

        await until(() => everything().includes('Configured'));
        expect(everything()).not.toContain('The key could not be read.');
    });
});
