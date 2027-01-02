/*
 * The project's own React, for the hooks and the page of a test host. Loaded only when a test draws, so a project of
 * `server/` alone needs none, and resolved from the project, so it is the copy the extension's code imports too.
 */
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { extensionUiOf, lucideIconOf } from '@ruimte/contracts/extension-ui';

export interface ReactModule {
    createElement(type: unknown, props?: object | null, ...children: unknown[]): unknown;
    createContext<Value>(initial: Value): { Provider: unknown };
    useContext<Value>(context: { Provider: unknown }): Value;
    useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
    useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
    useRef<Value>(initial: Value): { current: Value };
    useState<Value>(initial: Value | (() => Value)): [Value, (next: Value) => void];
    useSyncExternalStore<Value>(subscribe: (listener: () => void) => () => void, snapshot: () => Value): Value;
    use<Value>(promise: Promise<Value>): Value;
    Suspense: unknown;
    Component: new (props: object) => { props: object; state: unknown };
    act(callback: () => Promise<void>): Promise<void>;
    version: string;
}

export interface ReactDomClient {
    createRoot(container: Element, options?: { onCaughtError?: (error: unknown) => void }): { render(element: unknown): void; unmount(): void };
}

/* The parts of i18next and react-i18next the components read their own words through. */
interface UiWords {
    use(plugin: unknown): UiWords;
    init(options: object): Promise<unknown>;
    changeLanguage(language: string): Promise<unknown>;
    addResourceBundle(language: string, namespace: string, words: object): unknown;
}

interface I18next {
    createInstance(): UiWords;
}

interface ReactI18n {
    getI18n(): UiWords | undefined;
    initReactI18next: unknown;
}

let nodeContext: { Provider: unknown } | null = null;

export function fromProject<Module>(name: string): Module {
    try {
        return createRequire(join(process.cwd(), 'package.json'))(name) as Module;
    } catch {
        throw new Error(
            `This test needs ${name}, which this project does not have: bun add -d ${name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]}`
        );
    }
}

/*
 * A module of `@adecore/ui`, which `@ruimte/extension` depends on: from beside that package, since an isolated install
 * keeps it out of the project's own `node_modules`, or from the project.
 */
function besideExtension<Module>(name: string): Module {
    try {
        return createRequire(extensionPackage())(name) as Module;
    } catch {
        return fromProject<Module>(name);
    }
}

function extensionPackage(): string {
    return realpathSync(join(process.cwd(), 'node_modules', '@ruimte', 'extension', 'package.json'));
}

/* What `@adecore/ui` depends on, from beside that package: an isolated install shows it to nothing else. */
function besideComponents<Module>(name: string): Module {
    let components: string;

    try {
        components = createRequire(extensionPackage()).resolve('@adecore/ui');
    } catch {
        return fromProject<Module>(name);
    }

    // Resolved as an import, which is how the components load it: a `require` finds the CommonJS build, a second copy with words of its own.
    return createRequire(components)(Bun.resolveSync(name, dirname(realpathSync(components)))) as Module;
}

let uiLanguage = 'en';
let uiWords: UiWords | null = null;

type Words = Readonly<Record<string, Record<string, unknown>>>;

/*
 * The words the components say of themselves, such as Cancel, in the language of the last test host, as Ruimte hands them
 * its own. Left alone where the test set up words of its own.
 */
function speakComponents(namespace: string, resources: Words): void {
    const { getI18n, initReactI18next } = besideComponents<ReactI18n>('react-i18next');

    if (uiWords === null) {
        if (getI18n() !== undefined) {
            return;
        }

        // CommonJS hands over the instance itself, a module its default.
        const i18next = besideComponents<I18next & { default?: I18next }>('i18next');

        uiWords = (i18next.default ?? i18next).createInstance();
        void uiWords.use(initReactI18next).init({ lng: uiLanguage, fallbackLng: 'en', initAsync: false, interpolation: { escapeValue: false }, resources: {} });
    }

    for (const [language, words] of Object.entries(resources)) {
        uiWords.addResourceBundle(language, namespace, words);
    }
}

export function setComponentLanguage(language: string): void {
    uiLanguage = language;
    void uiWords?.changeLanguage(language);
}

export function formatModule<Module>(): Module {
    return besideExtension<Module>('@adecore/ui/format');
}

/* `@ruimte/extension/ui`, which Ruimte answers with the components of `@adecore/ui` it promises, as the client does. */
export function uiModule(): Record<string, unknown> {
    const { createElement } = react();
    const components = besideExtension<Record<string, unknown> & { UI_RESOURCES: Words }>('@adecore/ui');
    const lucide = besideComponents<{ icons: Record<string, unknown> }>('lucide-react');

    speakComponents('ui', components.UI_RESOURCES);

    return extensionUiOf({
        createElement,
        components: { ...components, ...besideExtension<Record<string, unknown>>('@adecore/ui/settings') },
        iconOf(name) {
            const icon = lucideIconOf(lucide, name);

            // Ruimte draws a box for it, which a test would not see.
            if (icon === null) {
                throw new Error(`Lucide has no icon named ${name}. Its names are at https://lucide.dev/icons`);
            }

            return icon;
        }
    });
}

/* `@ruimte/extension/charts` and `/agents-ui`, which Ruimte answers with those of ADE CORE. */
export function chartsModule(): Record<string, unknown> {
    const charts = besideExtension<Record<string, unknown> & { CHARTS_NAMESPACE: string; CHARTS_RESOURCES: Words }>('@adecore/charts');

    speakComponents(charts.CHARTS_NAMESPACE, charts.CHARTS_RESOURCES);

    return charts;
}

export function agentsUiModule(): Record<string, unknown> {
    // Its own words are Ruimte's, so a test reads their keys, and the components in it say theirs.
    speakComponents('ui', besideExtension<{ UI_RESOURCES: Words }>('@adecore/ui').UI_RESOURCES);

    return besideExtension<Record<string, unknown>>('@adecore/agents-react/chat/ui');
}

export function react(): ReactModule {
    return fromProject<ReactModule>('react');
}

/* The node a surface draws, for `useNodeData`. */
export function nodeContextOf(module: ReactModule): { Provider: unknown } {
    nodeContext ??= module.createContext<string | null>(null);

    return nodeContext;
}
