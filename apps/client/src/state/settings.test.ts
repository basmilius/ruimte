import { describe, expect, test } from 'bun:test';
import { DEFAULT_STUN_SERVER } from '@ruimte/pulsar';
import { bundledThemesInfo } from 'shiki/themes';
import { codeLineHeight, codeThemesOf, iceServersFrom, SETTINGS_STORAGE_KEY, settingsFrom, terminalFontOf, useSettings, type Settings } from './settings';

/*
 * A switch whose default is a decision: nothing changes color, moves a person's eyes, keeps a laptop
 * awake on battery or skips a confirmation unless that person said so, and an install from before the
 * onboarding still sees it. Only a stored boolean flips one.
 */
test.each([
    ['accentFollowsProject', false],
    ['agentsShowViews', false],
    ['sidebarSubagents', false],
    ['chatMapTiles', true],
    ['voiceConfirmDestructiveActions', true],
    ['keepAwakeOnBattery', false],
    ['onboardingSeen', false],
    ['onboardingIntroSeen', false],
    ['captureCopyAfter', true]
] as const)('%s is %p until a person flips it, and nothing but a boolean flips it', (key, fallback) => {
    expect(settingsFrom({ accent: 'blue' })[key]).toBe(fallback);
    expect(settingsFrom({ [key]: !fallback })[key]).toBe(!fallback);
    expect(settingsFrom({ [key]: fallback ? 0 : 'yes' } as Partial<Settings>)[key]).toBe(fallback);
});

test('a recording runs at 60 frames a second until a person picks 24 or 30, and any other rate reads as 60', () => {
    expect(settingsFrom({}).captureFps).toBe(60);
    expect(settingsFrom({ captureFps: 24 }).captureFps).toBe(24);
    expect(settingsFrom({ captureFps: 30 }).captureFps).toBe(30);
    expect(settingsFrom({ captureFps: 120 } as unknown as Partial<Settings>).captureFps).toBe(60);
    expect(settingsFrom({ captureFps: '30' } as unknown as Partial<Settings>).captureFps).toBe(60);
});

/* A value a newer or an older client stored falls back, never reaches the surface that reads it. */
test.each([
    ['projectNavigation', 'switcher', 'tabs', 'native'],
    ['panelLayout', 'standard', 'roomy', 'wide'],
    ['terminalLinkDestination', 'external', 'ruimte', 'browser'],
    ['worktreeMergeStrategy', 'squash', 'rebase', 'octopus'],
    ['codeFoldOutline', 'hover', 'always', 'sometimes'],
    ['aiAgentChanges', 'gutter', 'review', 'loud'],
    ['canvasRenderDistance', 'standard', 'unlimited', 'near'],
    ['sidebarNodeSort', 'canvas', 'status', 'size'],
    ['sidebarNodeSortThen', 'recent', 'name', 'size'],
    ['sidebarScope', 'current', 'all-open', 'all'],
    ['terminalFont', 'editor', 'fira', 'comic'],
    ['captureScale', 'screen', 'standard', 'retina'],
    ['captureOpensOn', 'last', 'screenshot', 'both'],
    ['captureLastKind', 'video', 'screenshot', 'both']
] as const)('%s starts on %p, keeps %p and reads %p as the start', (key, fallback, valid, unknown) => {
    expect(settingsFrom({})[key]).toBe(fallback);
    expect(settingsFrom({ [key]: valid } as Partial<Settings>)[key]).toBe(valid);
    expect(settingsFrom({ [key]: unknown } as Partial<Settings>)[key]).toBe(fallback);
});

test('the terminal resolves to the editor font while it follows and to its own font otherwise', () => {
    expect(terminalFontOf({ font: 'jetbrains', terminalFont: 'editor' })).toBe('jetbrains');
    expect(terminalFontOf({ font: 'jetbrains', terminalFont: 'menlo' })).toBe('menlo');
});

describe('an update', () => {
    test('keeps every choice through unrelated updates and reloads it for another window', () => {
        const previousStorage = globalThis.localStorage;
        const previous = useSettings.getState();
        const items = new Map<string, string>();
        globalThis.localStorage = {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => items.set(key, value)
        } as unknown as Storage;
        try {
            useSettings.getState().update({ panelLayout: 'roomy', chatSteerByDefault: true });
            useSettings.getState().update({ terminalLinkDestination: 'ruimte' });
            useSettings.getState().update({ dockAutoHide: true, chatStreaming: 'blocks', browserSwipe: false, canvasRenderDistance: 'far' });
            useSettings.setState({ panelLayout: 'standard', chatSteerByDefault: false, terminalLinkDestination: 'external', canvasRenderDistance: 'standard' });
            useSettings.getState().reload();
            expect(useSettings.getState()).toMatchObject({
                panelLayout: 'roomy',
                chatSteerByDefault: true,
                terminalLinkDestination: 'ruimte',
                dockAutoHide: true,
                chatStreaming: 'blocks',
                browserSwipe: false,
                canvasRenderDistance: 'far'
            });
        } finally {
            globalThis.localStorage = previousStorage;
            useSettings.setState(previous);
        }
    });

    test('leaves a stored key the settings no longer know, for whoever still reads it from here', () => {
        const previousStorage = globalThis.localStorage;
        const previous = useSettings.getState();
        const items = new Map<string, string>([[SETTINGS_STORAGE_KEY, JSON.stringify({ pets: true, petsSets: ['animals'] })]]);
        globalThis.localStorage = {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => items.set(key, value)
        } as unknown as Storage;
        try {
            useSettings.getState().update({ dockAutoHide: true });
            expect(JSON.parse(items.get(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({ pets: true, petsSets: ['animals'], dockAutoHide: true });
        } finally {
            globalThis.localStorage = previousStorage;
            useSettings.setState(previous);
        }
    });
});

describe('help from the editor model', () => {
    const legacy = (value: unknown): Partial<Settings> => ({ aiOnDeviceHelp: value }) as Partial<Settings>;

    test('is off without an explicit choice, whatever the on-device switch of an older client said', () => {
        expect(settingsFrom({}).aiCodeHelp).toBe(false);
        expect(settingsFrom(legacy(true)).aiCodeHelp).toBe(false);
        expect(settingsFrom({ aiCodeHelp: 'yes' as unknown as boolean, accent: 'blue' }).aiCodeHelp).toBe(false);
    });

    test('keeps a switch written since, over the one left beside it', () => {
        expect(settingsFrom({ ...legacy(false), aiCodeHelp: true }).aiCodeHelp).toBe(true);
        expect(settingsFrom({ ...legacy(true), aiCodeHelp: false }).aiCodeHelp).toBe(false);
    });

    test.each([
        ['missing', null],
        ['empty', '{}'],
        ['invalid', '{']
    ])('keeps editor help off with %s settings until an explicit choice survives a reload', (_kind, blob) => {
        const previousStorage = globalThis.localStorage;
        const previous = useSettings.getState();
        const items = new Map<string, string>();

        if (blob !== null) {
            items.set(SETTINGS_STORAGE_KEY, blob);
        }

        globalThis.localStorage = {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => items.set(key, value)
        } as unknown as Storage;

        try {
            useSettings.getState().reload();
            expect(useSettings.getState().aiCodeHelp).toBe(false);

            useSettings.getState().update({ aiCodeHelp: true });
            useSettings.getState().reload();
            expect(useSettings.getState().aiCodeHelp).toBe(true);
        } finally {
            globalThis.localStorage = previousStorage;
            useSettings.setState(previous);
        }
    });

    test('is decided once for an older blob, written back, and a person turning it on keeps it on', () => {
        const previousStorage = globalThis.localStorage;
        const previous = useSettings.getState();
        const items = new Map<string, string>([
            [SETTINGS_STORAGE_KEY, JSON.stringify({ aiOnDeviceHelp: true, accent: 'blue', pets: true, petsSets: ['animals'] })]
        ]);
        const stored = (): Record<string, unknown> => JSON.parse(items.get(SETTINGS_STORAGE_KEY)!);
        globalThis.localStorage = {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => items.set(key, value)
        } as unknown as Storage;
        try {
            useSettings.getState().reload();
            expect(useSettings.getState().aiCodeHelp).toBe(false);
            // The pets read their choices from this blob after it, so what this store no longer knows stays.
            expect(stored()).toMatchObject({ aiCodeHelp: false, accent: 'blue', pets: true, petsSets: ['animals'] });

            useSettings.getState().update({ aiCodeHelp: true });
            useSettings.getState().reload();
            expect(useSettings.getState().aiCodeHelp).toBe(true);
            expect(stored().aiCodeHelp).toBe(true);
        } finally {
            globalThis.localStorage = previousStorage;
            useSettings.setState(previous);
        }
    });

    test('leaves the blob of a client with an answer alone as it reads it', () => {
        const previousStorage = globalThis.localStorage;
        const previous = useSettings.getState();
        const writes: string[] = [];
        const blob = JSON.stringify({ aiCodeHelp: false, accent: 'blue' });
        globalThis.localStorage = {
            getItem: () => blob,
            setItem: (key: string) => writes.push(key)
        } as unknown as Storage;
        try {
            useSettings.getState().reload();
            expect(useSettings.getState().aiCodeHelp).toBe(false);
            expect(writes).toEqual([]);
        } finally {
            globalThis.localStorage = previousStorage;
            useSettings.setState(previous);
        }
    });
});

describe('keeping the machine awake', () => {
    const legacy = (value: unknown): Partial<Settings> => ({ agentsKeepAwake: value }) as Partial<Settings>;

    test('is off until a person picks a mode, since a laptop that never sleeps is a decision', () => {
        expect(settingsFrom({}).keepAwake).toBe('off');
        expect(settingsFrom({ keepAwake: 'working' }).keepAwake).toBe('working');
        expect(settingsFrom({ keepAwake: 'sometimes' as unknown as Settings['keepAwake'] }).keepAwake).toBe('off');
    });

    test('reads the switch it used to be as while an agent works, and a mode written since wins over it', () => {
        expect(settingsFrom(legacy(true)).keepAwake).toBe('working');
        expect(settingsFrom(legacy(1)).keepAwake).toBe('off');
        expect(settingsFrom({ ...legacy(true), keepAwake: 'off' }).keepAwake).toBe('off');
    });
});

test('a sound pack of a person’s own stays the pack of the settings', () => {
    const own = { id: 'custom-1', name: 'Mine', files: { question: 'ping.wav' } };
    const events = { question: true, alert: true, limit: false, error: false, finished: false };

    expect(settingsFrom({ notifyEvents: events, soundPack: 'custom-1', customSoundPacks: [own] }).soundPack).toBe('custom-1');
});

test('quiet hours and the break reminder keep what is stored and repair what is not', () => {
    expect(settingsFrom({ quietHoursOn: true, quietHoursDays: [7, 5, 5], quietHoursStart: '23:30', quietHoursEnd: '06:15' })).toMatchObject({
        quietHoursOn: true,
        quietHoursDays: [5, 7],
        quietHoursStart: '23:30',
        quietHoursEnd: '06:15'
    });
    const broken = settingsFrom({
        quietHoursDays: [9, 'x'] as unknown as number[],
        quietHoursStart: '25:00',
        quietHoursEnd: 7 as unknown as string,
        breakReminderMinutes: 44
    });
    expect(broken).toMatchObject({ quietHoursDays: [1, 2, 3, 4, 5, 6, 7], quietHoursStart: '22:00', quietHoursEnd: '07:00', breakReminderMinutes: 50 });
    expect(settingsFrom({ breakReminderMinutes: 90 }).breakReminderMinutes).toBe(90);
});

test('streaming replies keep a stored mode, and the switch it used to be reads as the mode it meant', () => {
    const stored = (value: unknown) => settingsFrom({ chatStreaming: value as 'words' }).chatStreaming;
    expect(stored(undefined)).toBe('words');
    expect(stored('blocks')).toBe('blocks');
    expect(stored(true)).toBe('words');
    expect(stored(false)).toBe('whole');
    expect(stored('paragraphs')).toBe('words');
});

describe('GPT-Live speech', () => {
    test('keeps supported choices and passes no unknown stored value to a Live session', () => {
        expect(settingsFrom({ voiceLanguage: 'ja', liveVoice: 'cedar', voiceInputDeviceId: 'iphone' })).toMatchObject({
            voiceLanguage: 'ja',
            liveVoice: 'cedar',
            voiceInputDeviceId: 'iphone'
        });
        expect(settingsFrom({ voiceLanguage: 'klingon' as 'nl', liveVoice: 'willow' as 'marin', voiceInputDeviceId: '' })).toMatchObject({
            voiceLanguage: 'nl',
            liveVoice: 'marin',
            voiceInputDeviceId: 'default'
        });
        expect(settingsFrom({ voiceInputDeviceId: 42 as unknown as string }).voiceInputDeviceId).toBe('default');
        expect(settingsFrom({ voiceSpeechEagerness: 'low' }).voiceSpeechEagerness).toBe('low');
        expect(settingsFrom({ voiceSpeechEagerness: 'auto' as 'low' }).voiceSpeechEagerness).toBe('medium');
        expect(settingsFrom({}).voiceSpeechEagerness).toBe('medium');
    });

    test('moves the earlier male and female choices to their named voices', () => {
        expect(settingsFrom({ voiceGender: 'male' } as never).liveVoice).toBe('cedar');
        expect(settingsFrom({ voiceGender: 'female' } as never).liveVoice).toBe('marin');
    });
});

test('the rest of a stored blob is kept, and a size out of range is pulled back into it', () => {
    const settings = settingsFrom({ fontSize: 99, filesShowHidden: true, browseStartFolder: '/Users/bas' });
    expect(settings.fontSize).toBe(20);
    expect(settings.filesShowHidden).toBe(true);
    expect(settings.browseStartFolder).toBe('/Users/bas');
});

describe('the code font size', () => {
    test('starts at 13 and is held to the range of the terminal, in whole pixels', () => {
        expect(settingsFrom({}).codeFontSize).toBe(13);
        expect(settingsFrom({ codeFontSize: 99 }).codeFontSize).toBe(20);
        expect(settingsFrom({ codeFontSize: 4 }).codeFontSize).toBe(10);
        expect(settingsFrom({ codeFontSize: 14.5 }).codeFontSize).toBe(15);
        expect(settingsFrom({ codeFontSize: '16' as unknown as number }).codeFontSize).toBe(13);
    });

    test('draws the default line as 20px at the default size, and every line in whole pixels for any multiplier', () => {
        expect(codeLineHeight(13, settingsFrom({}).codeLineHeight)).toBe(20);
        expect(codeLineHeight(13, 2.5)).toBe(33);
        expect(codeLineHeight(15, 1.3)).toBe(20);
        for (let size = 10; size <= 20; size += 1) {
            for (let step = 10; step <= 25; step += 1) {
                expect(Number.isInteger(codeLineHeight(size, step / 10))).toBe(true);
            }
        }
    });

    test('holds the code line height to 1 through 2.5 and the terminal one to 1 through 2, in steps of a tenth', () => {
        expect(settingsFrom({ codeLineHeight: 0.5 }).codeLineHeight).toBe(1);
        expect(settingsFrom({ codeLineHeight: 9 }).codeLineHeight).toBe(2.5);
        expect(settingsFrom({ codeLineHeight: 1.2000000000000002 }).codeLineHeight).toBe(1.2);
        expect(settingsFrom({ codeLineHeight: 1.54 }).codeLineHeight).toBe(1.5);
        expect(settingsFrom({ codeLineHeight: Number.NaN }).codeLineHeight).toBe(1.5);
        expect(settingsFrom({ terminalLineHeight: 3 }).terminalLineHeight).toBe(2);
        expect(settingsFrom({ terminalLineHeight: 1.14 }).terminalLineHeight).toBe(1.1);
        expect(settingsFrom({ terminalLineHeight: Number.POSITIVE_INFINITY }).terminalLineHeight).toBe(1);
    });

    test('clamps a line height written through update', () => {
        useSettings.getState().update({ codeLineHeight: 7, terminalLineHeight: 7 });
        expect(useSettings.getState().codeLineHeight).toBe(2.5);
        expect(useSettings.getState().terminalLineHeight).toBe(2);
        useSettings.getState().update({ codeLineHeight: 1.5, terminalLineHeight: 1 });
    });
});

describe('the STUN servers of a direct connection', () => {
    test('start on the coturn Ruimte runs, and leave the value under the old key behind', () => {
        expect(iceServersFrom(DEFAULT_STUN_SERVER)).toEqual([{ urls: ['stun:turn.ruimte.app:3478'] }]);
        const stored = { directStunServer: 'stun:stun.example.com:19302' } as Partial<Parameters<typeof settingsFrom>[0]>;
        expect(settingsFrom(stored).directStunServers).toBe(DEFAULT_STUN_SERVER);
    });

    test('keep what is stored under the new key, an empty field for this network only included', () => {
        expect(settingsFrom({ directStunServers: 'stun:a.example.com stun:b.example.com' }).directStunServers).toBe('stun:a.example.com stun:b.example.com');
        expect(settingsFrom({ directStunServers: '' }).directStunServers).toBe('');
        expect(settingsFrom({ directStunServers: 3 as unknown as string }).directStunServers).toBe(DEFAULT_STUN_SERVER);
    });
});

describe('the colors of code', () => {
    test('keep a theme for its own side, ours or one Shiki bundles, and drop one that is gone or made for the other side', () => {
        expect(settingsFrom({})).toMatchObject({ codeThemeLight: 'ruimte-light', codeThemeDark: 'ruimte-dark' });
        expect(settingsFrom({ codeThemeLight: 'github-light', codeThemeDark: 'github-dark' })).toMatchObject({
            codeThemeLight: 'github-light',
            codeThemeDark: 'github-dark'
        });
        expect(settingsFrom({ codeThemeLight: 'ruimte-dark', codeThemeDark: 'ruimte-light' })).toMatchObject({
            codeThemeLight: 'ruimte-light',
            codeThemeDark: 'ruimte-dark'
        });
        expect(settingsFrom({ codeThemeLight: 'retired-theme', codeThemeDark: 42 as unknown as string })).toMatchObject({
            codeThemeLight: 'ruimte-light',
            codeThemeDark: 'ruimte-dark'
        });
        expect(settingsFrom({ codeThemeLight: 'github-dark', codeThemeDark: 'github-light' })).toMatchObject({
            codeThemeLight: 'ruimte-light',
            codeThemeDark: 'ruimte-dark'
        });
    });

    test('offer our own theme first, then every bundled theme of that side', () => {
        for (const mode of ['light', 'dark'] as const) {
            const offered = codeThemesOf(mode).map((info) => info.id);
            expect(offered[0]).toBe(`ruimte-${mode}`);
            expect(offered.slice(1)).toEqual(bundledThemesInfo.filter((info) => info.type === mode).map((info) => info.id));
        }
    });
});

test('a setting another window changed is read again, and every surface that reads the version sees it moved', () => {
    const items = new Map<string, string>([['ruimte.settings', JSON.stringify({ keepAwake: 'always', agentsShowViews: true })]]);
    const before = globalThis.localStorage;
    const previous = useSettings.getState();
    globalThis.localStorage = { getItem: (key: string) => items.get(key) ?? null } as Storage;
    try {
        useSettings.getState().reload();
        expect(useSettings.getState().keepAwake).toBe('always');
        expect(useSettings.getState().agentsShowViews).toBe(true);
        expect(useSettings.getState().version).toBe(previous.version + 1);
    } finally {
        globalThis.localStorage = before;
        useSettings.setState(previous);
    }
});

test('smart keys keep what is stored and take the default for what is not, or is not a switch', () => {
    const stored = { autoPairQuotes: false, camelHumps: true, smartSemicolon: 'no' as unknown as boolean };
    expect(settingsFrom({ smartKeys: stored as never }).smartKeys).toMatchObject({
        autoPairQuotes: false,
        camelHumps: true,
        smartSemicolon: true,
        autoPairBrackets: true
    });
    expect(settingsFrom({ smartKeys: null as never }).smartKeys.camelHumps).toBe(false);
});
