import type { z } from 'zod';
import type * as Client from '../../extension/client';
import type * as Server from '../../extension/server';

/*
 * What an extension may name in the options of a call, and what it is told of any other key: a misspelled one that went unread
 * looked like a call that did what it was asked. Held the same in the client, in `server/` and by both test hosts.
 */

type KeysOf<Value> = Value extends unknown ? keyof Value : never;
/* Each key of some options: `true` for a value that is held elsewhere or is free, else the options in it, or a list of those. */
type Nested = true | KnownOptions | readonly [KnownOptions];
type OptionsOf<Value> = Readonly<Record<KeysOf<NonNullable<Value>>, Nested>>;

export interface KnownOptions {
    readonly [key: string]: Nested;
}

/* Held to the keys of a public type, so an option that joins one or leaves it breaks the check here. */
function optionsOf<Value>(keys: OptionsOf<Value>): KnownOptions {
    return keys as KnownOptions;
}

/* An object written out as options. One of a class of its own may keep fields of its own, and bytes, lists and functions are no options. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) {
        return false;
    }

    const proto: unknown = Object.getPrototypeOf(value);

    // By its depth, since an object of another realm has an `Object.prototype` of its own.
    return proto === null || Object.getPrototypeOf(proto) === null;
}

/* How many letters differ, where two that changed places count once. */
function distance(one: string, other: string): number {
    const rows: number[][] = [Array.from({ length: other.length + 1 }, (_, index) => index)];

    for (let x = 1; x <= one.length; x += 1) {
        const row = [x];

        for (let y = 1; y <= other.length; y += 1) {
            const same = one[x - 1] === other[y - 1];
            const swapped = x > 1 && y > 1 && one[x - 1] === other[y - 2] && one[x - 2] === other[y - 1];

            row.push(
                Math.min(
                    rows[x - 1]![y]! + 1,
                    row[y - 1]! + 1,
                    rows[x - 1]![y - 1]! + (same ? 0 : 1),
                    swapped ? rows[x - 2]![y - 2]! + 1 : Number.POSITIVE_INFINITY
                )
            );
        }

        rows.push(row);
    }

    return rows[one.length]![other.length]!;
}

/* The option somebody most likely meant, or null when none comes close. */
function closestOption(key: string, known: readonly string[]): string | null {
    const sought = key.toLowerCase();
    const near = known
        .map((option) => ({ option, off: distance(sought, option.toLowerCase()) }))
        .filter(({ option, off }) => off <= Math.max(1, Math.floor(Math.min(key.length, option.length) / 3)))
        .sort((a, b) => a.off - b.off);

    return near[0]?.option ?? null;
}

/* `at` is where in the options the key stands, empty at their top. */
export function unknownOptionMessage(what: string, at: readonly string[], key: string, known: readonly string[]): string {
    const meant = closestOption(key, known);
    const named = (option: string): string => `"${[...at, option].join('.')}"`;

    return `${what} has no option ${named(key)}${meant === null ? '' : `, did you mean ${named(meant)}?`}`;
}

/* What is wrong with the keys of some options, at any depth `known` names, or null. */
export function optionProblem(what: string, given: unknown, known: KnownOptions, at: readonly string[] = []): string | null {
    if (!isPlainObject(given)) {
        return null;
    }

    for (const [key, value] of Object.entries(given)) {
        // Left out, as JSON leaves it out.
        if (value === undefined) {
            continue;
        }

        const nested = Object.hasOwn(known, key) ? known[key] : undefined;

        if (nested === undefined) {
            return unknownOptionMessage(what, at, key, Object.keys(known));
        }

        if (nested === true) {
            continue;
        }

        const problem = isListOf(nested)
            ? (Array.isArray(value) ? value : [])
                  .map((each, index) => optionProblem(what, each, nested[0], [...at, key, String(index)]))
                  .find((found) => found !== null)
            : optionProblem(what, value, nested, [...at, key]);

        if (problem !== null && problem !== undefined) {
            return problem;
        }
    }

    return null;
}

function isListOf(nested: KnownOptions | readonly [KnownOptions]): nested is readonly [KnownOptions] {
    return Array.isArray(nested);
}

export function assertOptions(what: string, given: unknown, known: KnownOptions): void {
    const problem = optionProblem(what, given, known);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

type First<Define> = Define extends (given: infer Given, ...rest: never[]) => unknown ? Given : never;
type Second<Call> = Call extends (first: never, second: infer Given, ...rest: never[]) => unknown ? Given : never;

const settingOption = optionsOf<Extract<Client.SettingField, { type: 'select' }>['options'][number]>({ value: true, label: true });
const settingField = {
    key: true,
    label: true,
    description: true,
    type: true,
    default: true,
    options: [settingOption],
    min: true,
    max: true,
    step: true
} as const;
const projectField = optionsOf<Client.SettingField>(settingField);
const extensionField = optionsOf<Client.ExtensionSettingField>({ ...settingField, scope: true });
const settingGroup = { title: true, description: true } as const;
const projectGroup = optionsOf<Client.SettingGroup>({ ...settingGroup, fields: [projectField] });
const extensionGroup = optionsOf<Client.SettingGroup>({ ...settingGroup, fields: [extensionField] });
const printOptions = {
    theme: true,
    page: optionsOf<Client.RenderPage>({ size: true, orientation: true, margins: true }),
    css: true,
    title: true
} as const;
const renderTarget = optionsOf<Client.RenderTarget>({ file: true, component: true, props: true, html: true, node: true, nodes: true, view: true });
const title = { id: true, title: true } as const;

/* The options of each call by its path, one entry for each argument, null for one that takes none. A call of `ProjectApi` is held by its schema. */
const CLIENT_OPTIONS: Readonly<Record<string, readonly (KnownOptions | null)[]>> = {
    definePanel: [optionsOf<First<typeof Client.definePanel>>({ ...title, icon: true, minWidth: true, component: true, frame: true })],
    defineSidebarCard: [optionsOf<First<typeof Client.defineSidebarCard>>({ ...title, component: true })],
    defineView: [optionsOf<First<typeof Client.defineView>>({ ...title, icon: true, component: true, frame: true })],
    defineNode: [
        optionsOf<First<typeof Client.defineNode>>({
            ...title,
            icon: true,
            size: { width: true, height: true },
            initialData: true,
            dataVersion: true,
            migrate: true,
            addFrom: true,
            component: true,
            frame: true
        })
    ],
    defineCanvasOverlay: [optionsOf<First<typeof Client.defineCanvasOverlay>>({ id: true, component: true, space: true })],
    defineFileViewer: [optionsOf<First<typeof Client.defineFileViewer>>({ ...title, extensions: true, component: true })],
    defineMarkdownBlock: [optionsOf<First<typeof Client.defineMarkdownBlock>>({ language: true, component: true })],
    defineOverlay: [optionsOf<First<typeof Client.defineOverlay>>({ ...title, size: true, component: true })],
    defineToolResult: [optionsOf<First<typeof Client.defineToolResult>>({ id: true, tools: true, component: true })],
    definePaletteSource: [optionsOf<First<typeof Client.definePaletteSource>>({ ...title, search: true })],
    defineDiffViewer: [optionsOf<First<typeof Client.defineDiffViewer>>({ ...title, extensions: true, component: true })],
    defineLanguage: [optionsOf<First<typeof Client.defineLanguage>>({ id: true, name: true, extensions: true, filenames: true, grammar: true })],
    defineEditorDecoration: [optionsOf<First<typeof Client.defineEditorDecoration>>({ id: true, provide: true })],
    defineFileIcon: [optionsOf<First<typeof Client.defineFileIcon>>({ extensions: true, path: true })],
    defineVoiceAction: [optionsOf<First<typeof Client.defineVoiceAction>>({ id: true, description: true, parameters: true, run: true })],
    defineTemplate: [optionsOf<First<typeof Client.defineTemplate>>({ ...title, icon: true, create: true })],
    defineCommand: [optionsOf<First<typeof Client.defineCommand>>({ ...title, run: true })],
    defineExtensionSettings: [
        optionsOf<First<typeof Client.defineExtensionSettings>>({
            component: true,
            keywords: true,
            section: optionsOf<Client.SettingsSection>({
                group: true,
                after: true,
                icon: true,
                label: true,
                description: true,
                search: [{ id: true, label: true, description: true }]
            }),
            fields: [extensionField],
            groups: [extensionGroup],
            tabs: [optionsOf<Client.SettingsTab>({ id: true, label: true, fields: [extensionField], groups: [extensionGroup], component: true })]
        })
    ],
    defineProjectSettings: [
        optionsOf<First<typeof Client.defineProjectSettings>>({ ...title, description: true, icon: true, fields: [projectField], groups: [projectGroup] })
    ],
    defineAction: [optionsOf<First<typeof Client.defineAction> & { slots: unknown }>({ ...title, icon: true, shortcut: true, slots: true, run: true })],
    defineMenu: [optionsOf<First<typeof Client.defineMenu>>({ ...title, icon: true, slots: true, items: true })],
    defineWidget: [optionsOf<First<typeof Client.defineWidget>>({ id: true, slots: true, component: true })],
    useServer: [optionsOf<First<typeof Client.useServer>>({ reloadOn: true })],
    'host.busy': [optionsOf<First<typeof Client.host.busy>>({ title: true, nodes: true, toast: true })],
    'host.notify': [null, optionsOf<Second<typeof Client.host.notify>>({ tone: true, action: { title: true, run: true } })],
    'host.saveFile': [optionsOf<First<typeof Client.host.saveFile>>({ name: true, bytes: true, mime: true, announce: true })],
    'host.pickFile': [optionsOf<First<typeof Client.host.pickFile>>({ extensions: true })],
    'host.render': [renderTarget, optionsOf<Client.RenderOptions>({ ...printOptions, format: true, width: true, scale: true, signal: true })],
    'host.print': [renderTarget, optionsOf<Client.PrintOptions>(printOptions)],
    'host.confirm': [optionsOf<First<typeof Client.host.confirm>>({ title: true, body: true, danger: true })],
    'host.prompt': [optionsOf<First<typeof Client.host.prompt>>({ title: true, placeholder: true, initial: true, masked: true })],
    'host.pick': [optionsOf<First<typeof Client.host.pick>>({ title: true, items: true, label: true })]
};

const SERVER_OPTIONS: Readonly<Record<string, readonly (KnownOptions | null)[]>> = {
    onEvent: [null, null, { project: true }],
    defineAgentTool: [optionsOf<First<typeof Server.defineAgentTool>>({ id: true, description: true, parameters: true, run: true })],
    schedule: [optionsOf<First<typeof Server.schedule>>({ id: true, every: true, run: true })],
    defineTerminalProfile: [optionsOf<First<typeof Server.defineTerminalProfile>>({ ...title, icon: true, available: true, spawn: true })],
    defineLaunchSource: [optionsOf<First<typeof Server.defineLaunchSource>>({ ...title, list: true, watch: true })],
    defineMachineSource: [optionsOf<First<typeof Server.defineMachineSource>>({ ...title, list: true, start: true })],
    defineNotificationChannel: [optionsOf<First<typeof Server.defineNotificationChannel>>({ ...title, deliver: true })],
    defineUiSource: [optionsOf<First<typeof Server.defineUiSource>>({ id: true, description: true, parameters: true, read: true })],
    defineAgentProvider: [optionsOf<First<typeof Server.defineAgentProvider>>({ id: true, name: true, protocol: true, spawn: true, models: true })],
    defineReference: [optionsOf<First<typeof Server.defineReference>>({ ...title, list: true, read: true })],
    defineSlashCommand: [optionsOf<First<typeof Server.defineSlashCommand>>({ name: true, description: true, run: true })],
    defineProblemSource: [optionsOf<First<typeof Server.defineProblemSource>>({ ...title })],
    'machine.linuxRuntime': [optionsOf<First<typeof Server.machine.linuxRuntime>>({ arch: true })],
    'languageServers.add': [
        optionsOf<First<typeof Server.languageServers.add>>({ name: true, command: true, args: true, env: true, languages: true, patterns: true })
    ]
};

/* What only a window has in the areas of a project, where each host checks it by itself. */
export const OPEN_ARTIFACT_OPTIONS = optionsOf<Second<Client.ClientArtifacts['open']>>({ version: true });
export const STREAM_OPTIONS = optionsOf<Second<Client.ClientAgents['stream']>>({ context: true, provider: true, signal: true });

/* Said for a define as the rest of its refusals: with the id it was given. */
function namedCall(path: string, [given]: readonly unknown[]): string {
    const { id } = (path.startsWith('define') && isPlainObject(given) ? given : {}) as { id?: unknown };

    return typeof id === 'string' ? `${path} ${id}` : path;
}

/* The API of one side with each call that takes options throwing for one it does not have, before it does anything. */
export function withKnownOptions<Api extends object>(side: 'client' | 'server', api: Api): Api {
    const held = { ...api } as Record<string, unknown>;

    for (const [path, options] of Object.entries(side === 'client' ? CLIENT_OPTIONS : SERVER_OPTIONS)) {
        const [area, name] = path.includes('.') ? (path.split('.') as [string, string]) : [null, path];
        const owner = area === null ? held : (held[area] = { ...(held[area] as object) });
        const run = (owner as Record<string, unknown>)[name] as (...args: unknown[]) => unknown;

        (owner as Record<string, unknown>)[name] = (...args: unknown[]) => {
            options.forEach((known, index) => {
                if (known !== null) {
                    assertOptions(namedCall(path, args), args[index], known);
                }
            });

            return run(...args);
        };
    }

    return held as Api;
}

interface SchemaDef {
    type: string;
    shape?: Record<string, z.core.$ZodType>;
    items?: readonly z.core.$ZodType[];
    element?: z.core.$ZodType;
    innerType?: z.core.$ZodType;
    options?: readonly z.core.$ZodType[];
}

/* The options a schema takes at a place in it, over every shape one there may have. */
export function optionsAt(schema: z.core.$ZodType, path: readonly PropertyKey[]): string[] {
    const { type, shape, items, element, innerType, options } = schema._zod.def as unknown as SchemaDef;
    const [step, ...rest] = path;

    if (type === 'optional' || type === 'nullable') {
        return optionsAt(innerType!, path);
    }

    if (type === 'union') {
        return [...new Set(options!.flatMap((each) => optionsAt(each, path)))];
    }

    if (step === undefined) {
        return Object.keys(shape ?? {});
    }

    const inner = type === 'array' ? element : type === 'tuple' ? items?.[Number(step)] : shape?.[String(step)];

    return inner === undefined ? [] : optionsAt(inner, rest);
}

/* A value as JSON carries it: an option that is undefined is one left out, on both sides alike. */
export function withoutUndefined(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(withoutUndefined);
    }

    if (!isPlainObject(value)) {
        return value;
    }

    return Object.fromEntries(Object.entries(value).flatMap(([key, each]) => (each === undefined ? [] : [[key, withoutUndefined(each)]])));
}
