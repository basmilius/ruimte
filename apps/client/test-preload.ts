import { afterEach } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS_LOCALES } from '@adecore/agents-react/locales';
import { CHARTS_NAMESPACE, CHARTS_RESOURCES } from '@adecore/charts';
import editorWords from '@adecore/editor-react/locales/en';
import { UI_NAMESPACE, UI_RESOURCES } from '@adecore/ui';
import i18next from 'i18next';
import { connectPlatform } from './src/desktop/bridge';
import { connectFormat } from './src/format/source';
import { defaultCanvases, focusedCanvas } from './src/state/canvas';
import './src/extensions/built-in';
import { defaultDiagrams } from './src/state/diagram';
import { useDocument } from './src/state/document';
import { defaultDrawings } from './src/state/drawing';
import { useEndpoints } from './src/state/endpoints';
import { useHomePanel } from './src/state/home-panel';
import { FALLBACK_LANGUAGE } from './src/state/languages';
import { useRoutineFailures } from './src/state/routine-failures';
import { useRoutinesPanel } from './src/state/routines-panel';
import { useServers } from './src/state/server';
import { useToasts } from './src/state/toasts';
import { useUi } from './src/state/ui';
import { usePromptFront } from './src/surface/canvas/prompt-stack';
import { installClientHooks } from './src/wiring/client-hooks';

/*
 * The English words, in memory, before the first test runs, so a pure function that builds a label
 * reads real words off i18next. Bun loads this through the `preload` in `bunfig.toml`.
 *
 * Off disk, since `import.meta.glob` is Vite's. It sits beside `src` rather than in it, because the
 * client never imports Node.
 */
const folder = fileURLToPath(new URL(`./src/i18n/locales/${FALLBACK_LANGUAGE}/`, import.meta.url));

const resources = Object.fromEntries(
    readdirSync(folder)
        .filter((name) => name.endsWith('.json'))
        .map((name) => [name.slice(0, -'.json'.length), JSON.parse(readFileSync(join(folder, name), 'utf8')) as Record<string, unknown>])
);

const agentsWords = await AGENTS_LOCALES[FALLBACK_LANGUAGE]!();

await i18next.init({
    lng: FALLBACK_LANGUAGE,
    fallbackLng: FALLBACK_LANGUAGE,
    defaultNS: 'common',
    interpolation: { escapeValue: false },
    resources: {
        [FALLBACK_LANGUAGE]: {
            ...resources,
            ...agentsWords,
            [UI_NAMESPACE]: UI_RESOURCES.en,
            [CHARTS_NAMESPACE]: CHARTS_RESOURCES.en,
            editor: editorWords
        }
    }
});

// The window's wiring, as `main.tsx` installs it; a workspace's comes only with a test that opens one.
installClientHooks();

// The formatters of @adecore/ui read the client's settings, which the tests set.
connectFormat();
connectPlatform();

/*
 * Files share a process in both runs, and a preload's `afterAll` only runs when it ends, so the stores
 * nearly every client test writes go back to their first state after each test. Among them `useUi`: a
 * settings dialog one file left open sits over the next file's window, which then finds no dialog of its own.
 */
const focusedCanvasStore = focusedCanvas();
const sharedStores: { getState(): object; setState(state: object, replace: true): void }[] = [
    useDocument,
    useEndpoints,
    usePromptFront,
    useHomePanel,
    useRoutineFailures,
    useRoutinesPanel,
    useServers,
    useToasts,
    useUi,
    focusedCanvasStore
];
const firstStates = sharedStores.map((store) => store.getState());

afterEach(() => {
    for (const editors of [defaultCanvases, defaultDrawings, defaultDiagrams]) {
        editors.focus(null);
        editors.keep([]);
    }
    sharedStores.forEach((store, index) => store.setState(firstStates[index]!, true));
});
