/*
 * What an extension supplies to Ruimte, and which of it is still proposed. One table, read where a manifest comes in
 * (`ruimte extension pack`, an install, a dev link), by the hosts and by the test hosts, so none of them decides it
 * apart. Pure, with no import that needs zod, so the runtime of an extension's process carries it too.
 */
import { extensionApiRefusal } from './extension-api.ts';
import { fileExtensionsProblem, isExtensionText } from './extension-client.ts';
import { hasExtensionPermission } from './extension-permissions.ts';

/* Where the define function of a point runs: `client/` in the page, or `server/` on the machine. */
export type ExtensionPointSide = 'client' | 'server';

/* One point: a kind of thing an extension supplies, listed by id under `provides` in its manifest. */
export interface ExtensionPoint {
    /* The function that registers one, of `@ruimte/extension/client` or `/server` by `side`. */
    readonly define: string;
    readonly side: ExtensionPointSide;
    /* The permission a manifest that provides one asks for. */
    readonly permission: string;

    /*
     * Still proposed: the manifest names the kind under `proposed`, it works only where `allowsProposed` says so, and
     * its shape may change in any release. A point that leaves this tier drops the flag.
     */
    readonly proposed: boolean;
}

/*
 * Every point, by the key `provides` lists its ids under, which is also the name `proposed` takes. The same rules hold
 * on both sides: the permission, the ids listed, and a proposed part only where it works. A new point is one row here,
 * with its permission in `EXTENSION_PERMISSIONS`.
 */
export const EXTENSION_POINTS: Readonly<Record<string, ExtensionPoint>> = {
    terminalProfiles: { define: 'defineTerminalProfile', side: 'server', permission: 'terminalProfiles.provide', proposed: false },
    launchSources: { define: 'defineLaunchSource', side: 'server', permission: 'launchSources.provide', proposed: false },
    problemSources: { define: 'defineProblemSource', side: 'server', permission: 'problemSources.provide', proposed: false },
    machineSources: { define: 'defineMachineSource', side: 'server', permission: 'machineSources.provide', proposed: false },
    notificationChannels: { define: 'defineNotificationChannel', side: 'server', permission: 'notificationChannels.provide', proposed: false },
    uiSources: { define: 'defineUiSource', side: 'server', permission: 'uiSources.provide', proposed: true },
    references: { define: 'defineReference', side: 'server', permission: 'references.provide', proposed: false },
    slashCommands: { define: 'defineSlashCommand', side: 'server', permission: 'slashCommands.provide', proposed: false },
    agentProviders: { define: 'defineAgentProvider', side: 'server', permission: 'agentProviders.provide', proposed: true },
    projectSettings: { define: 'defineProjectSettings', side: 'client', permission: 'projectSettings.provide', proposed: false },
    languages: { define: 'defineLanguage', side: 'client', permission: 'languages.provide', proposed: false },
    editorDecorations: { define: 'defineEditorDecoration', side: 'client', permission: 'editorDecorations.provide', proposed: false }
};

// The most models one agent provider of an extension names; an agent reports its own once a chat with it runs.
export const MAX_AGENT_PROVIDER_MODELS = 64;

// What a provider's kind holds at most (`AGENT_KIND_MAX_LENGTH` of the agent contracts), which this file cannot import.
const MAX_AGENT_KIND = 32;

/*
 * The kind an agent of an extension goes by among the machine's providers: `x-`, the extension and its id, in the
 * letters a kind takes, so it never meets a CLI Ruimte knows itself. Null when the two are too long for a kind.
 */
export function extensionAgentKind(extension: string, provider: string): string | null {
    const kind = `x-${`${extension}-${provider}`.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`;

    return kind.length <= MAX_AGENT_KIND ? kind : null;
}

/* Whether a provider's kind is an extension's agent rather than a CLI Ruimte knows itself. */
export function isExtensionAgentKind(kind: string): boolean {
    return kind.startsWith('x-');
}

/* What a mark in the editor's margin may say: a fixed set, each drawn in a color of Ruimte's own. */
export const EDITOR_DECORATION_KINDS = ['info', 'success', 'warning', 'error', 'muted'] as const;
export type EditorDecorationKind = (typeof EDITOR_DECORATION_KINDS)[number];

// The most marks one decoration puts in one file; the rest is cut, so a source cannot fill the margin of a long file twice over.
export const MAX_EDITOR_DECORATIONS = 2000;

/* A mark as the editor draws it: lines counted from 1, the last one included. */
export interface EditorDecorationMark {
    readonly line: number;
    readonly endLine: number;
    readonly kind: EditorDecorationKind;
}

/* The marks of an answer the editor draws: those with a line from 1 and a kind of the set, up to the most one file takes. */
export function editorDecorationsOf(answer: unknown): EditorDecorationMark[] {
    const marks: EditorDecorationMark[] = [];

    for (const each of Array.isArray(answer) ? answer : []) {
        const { line, endLine, kind } = (typeof each === 'object' && each !== null ? each : {}) as { line?: unknown; endLine?: unknown; kind?: unknown };

        if (marks.length >= MAX_EDITOR_DECORATIONS) {
            break;
        }

        if (typeof line === 'number' && Number.isInteger(line) && line >= 1 && (EDITOR_DECORATION_KINDS as readonly unknown[]).includes(kind)) {
            const last = typeof endLine === 'number' && Number.isInteger(endLine) && endLine >= line ? endLine : line;

            marks.push({ line, endLine: last, kind: kind as EditorDecorationKind });
        }
    }

    return marks;
}

/* The marks that start in a text of so many lines: a source that looked at a longer version names lines that are gone. */
export function decorationsWithin(marks: readonly EditorDecorationMark[], text: string): EditorDecorationMark[] {
    const lines = text.split('\n').length;

    return marks.filter((mark) => mark.line <= lines).map((mark) => ({ ...mark, endLine: Math.min(mark.endLine, lines) }));
}

// The most tabs the settings page of an extension has, so the row of them fits beside Ruimte's own header.
export const MAX_SETTINGS_TABS = 8;

/*
 * Why the tabs of `defineExtensionSettings` are none Ruimte draws, or null: one to eight, each with an id of its own and a
 * label, and each holding exactly one of `fields`, `groups` and `component`.
 */
export function settingsTabsProblem(tabs: unknown): string | null {
    if (!Array.isArray(tabs) || tabs.length === 0 || tabs.length > MAX_SETTINGS_TABS) {
        return `tabs holds 1 to ${MAX_SETTINGS_TABS} tabs`;
    }

    const ids = new Set<string>();

    for (const tab of tabs as { id?: unknown; label?: unknown; fields?: unknown; groups?: unknown; component?: unknown }[]) {
        if (typeof tab?.id !== 'string' || tab.id === '' || !isExtensionText(tab.label) || tab.label === '') {
            return 'each tab has an id and a label';
        }

        if (ids.has(tab.id)) {
            return `the tab ${tab.id} is there twice`;
        }

        ids.add(tab.id);

        if ([tab.fields, tab.groups, tab.component].filter((part) => part !== undefined).length !== 1) {
            return `the tab ${tab.id} holds one of fields, groups and component`;
        }
    }

    return null;
}

// The most a grammar of an extension's language holds, as the bytes of its JSON file in the pack.
export const MAX_LANGUAGE_GRAMMAR_BYTES = 512 * 1024;

interface DefinedLanguage {
    readonly id?: unknown;
    readonly name?: unknown;
    readonly extensions?: unknown;
    readonly filenames?: unknown;
    readonly grammar?: unknown;
}

function names(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((each) => typeof each === 'string' && each.length > 0 && each.length <= 64 && !/[\\/]/.test(each));
}

/*
 * Why a language an extension defines is none Ruimte takes, or null: an id the highlighter and a language server can
 * name, files it covers, and a grammar that is a JSON file of its own pack.
 */
export function languageProblem(language: DefinedLanguage): string | null {
    const { id, name, extensions, filenames = [], grammar } = language;

    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) {
        return 'defineLanguage: id is lowercase letters, digits and dashes, starting with a letter';
    }

    if (typeof name !== 'string' || name.length === 0 || name.length > 60) {
        return `defineLanguage ${id}: name is 1 to 60 characters`;
    }

    if (!names(extensions) || !names(filenames) || extensions.length + filenames.length === 0 || extensions.length + filenames.length > 32) {
        return `defineLanguage ${id}: extensions and filenames are 1 to 32 names without a slash, such as lintel or Lintelfile`;
    }

    const unnamed = fileExtensionsProblem(`defineLanguage ${id}`, extensions);

    if (unnamed !== null) {
        return unnamed;
    }

    if (typeof grammar !== 'string' || !/^[^/.:][^:]*\.json$/.test(grammar) || grammar.split('/').includes('..')) {
        return `defineLanguage ${id}: grammar is the path of a JSON file in the pack, such as assets/${id}.tmLanguage.json`;
    }

    return null;
}

/* The language of an extension a file is in, by its name: a whole file name first, then what follows its last dot. */
export function definedLanguageOf<Language extends { readonly extensions: readonly string[]; readonly filenames: readonly string[] }>(
    languages: readonly Language[],
    path: string
): Language | null {
    const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase();
    const dot = name.lastIndexOf('.');
    const extension = dot <= 0 ? null : name.slice(dot + 1);

    return (
        languages.find((language) => language.filenames.some((each) => each.toLowerCase() === name)) ??
        (extension === null ? null : (languages.find((language) => language.extensions.some((each) => each.toLowerCase() === extension)) ?? null))
    );
}

// The most launches one launch source lists in a project; the rest is cut, so a source cannot fill the menu.
export const MAX_SOURCED_LAUNCHES = 64;

// The most places one machine source lists in a project, and the most programs one start runs.
export const MAX_MACHINE_CANDIDATES = 16;
export const MAX_MACHINE_STEPS = 16;

/*
 * The one source of a UI block that reads from an extension: `@Query("extension", { source, args })`. The sources a
 * block may name are fixed when the machine starts, so an extension's own goes in the arguments.
 */
export const EXTENSION_UI_SOURCE = 'extension';

// What a UI source says of itself to the agent that writes a block, and the most its answer holds.
export const MAX_UI_SOURCE_DESCRIPTION = 200;
export const MAX_UI_SOURCE_PARAMETERS_BYTES = 2048;
export const MAX_UI_SOURCE_ANSWER_BYTES = 32_768;

// What the machine takes of a reference and a slash command of `server/`: the things one reference lists, and the text one puts in a prompt.
export const MAX_REFERENCE_ITEMS = 200;
export const MAX_COMPOSER_TEXT = 100_000;

/* The name a UI source of an extension goes by in a block, which no source of Ruimte's own can have: those hold no slash. */
export function uiSourceName(extension: string, source: string): string {
    return `${extension}/${source}`;
}

/* The id a launch of a source goes by among a project's launches, which says the extension and the source it has to come from. */
export function sourcedLaunchId(extension: string, source: string, launch: string): string {
    return `${extension}:${source}:${launch}`;
}

/*
 * Proposed parts that are no point: a contract of the window that one built-in leans on and that may change in any
 * release, by what a refusal calls it. A manifest names one under `proposed` as it does a point. `viewAccessory` is
 * held where a surface asks for the slot; `canvasFloors`, the `data-canvas-floor` marks under a canvas overlay, is read
 * from the page, where nothing can hold it, so naming it only keeps the pack from a store install. `charts` and
 * `agentsUi` are the modules of `EXTENSION_PROPOSED_MODULES`, which follow ADE CORE with no promise between releases;
 * the pack and the test runtime refuse an import of one the manifest does not name.
 */
export const EXTENSION_PROPOSED_CONTRACTS: Readonly<Record<string, string>> = {
    viewAccessory: 'The viewAccessory slot',
    canvasFloors: 'Reading data-canvas-floor',
    charts: 'Importing @ruimte/extension/charts',
    agentsUi: 'Importing @ruimte/extension/agents-ui'
};

/* The modules of `@ruimte/extension` that are a proposed part, each by the name a manifest lists under `proposed`. */
export const EXTENSION_PROPOSED_MODULES: Readonly<Record<string, string>> = {
    '@ruimte/extension/charts': 'charts',
    '@ruimte/extension/agents-ui': 'agentsUi'
};

/* Why an extension may not import this module, or null for one that is no proposed part or that it names under `proposed`. */
export function proposedModuleRefusal(manifest: { readonly proposed?: readonly string[] | undefined }, module: string): string | null {
    const kind = Object.hasOwn(EXTENSION_PROPOSED_MODULES, module) ? EXTENSION_PROPOSED_MODULES[module] : undefined;

    return kind === undefined ? null : proposedPartRefusal(manifest, kind, true);
}

/* The names a manifest may list under `proposed`. */
export const EXTENSION_PROPOSED_PARTS: readonly string[] = [
    ...Object.keys(EXTENSION_POINTS).filter((kind) => EXTENSION_POINTS[kind]?.proposed === true),
    ...Object.keys(EXTENSION_PROPOSED_CONTRACTS)
];

/* The key a project's setting of an extension is kept under in what that extension stores on the machine, which `server/` reads too. */
export function projectSettingKey(projectId: string, key: string): string {
    return `project:${projectId}:setting.${key}`;
}

interface ProvidingManifest {
    readonly id?: string | undefined;
    readonly permissions?: Readonly<Record<string, string>> | undefined;
    readonly provides?: Readonly<Record<string, readonly string[]>> | undefined;
    readonly proposed?: readonly string[] | undefined;
}

function pointOf(kind: string): ExtensionPoint | null {
    return Object.hasOwn(EXTENSION_POINTS, kind) ? (EXTENSION_POINTS[kind] ?? null) : null;
}

function contractOf(kind: string): string | null {
    return Object.hasOwn(EXTENSION_PROPOSED_CONTRACTS, kind) ? (EXTENSION_PROPOSED_CONTRACTS[kind] ?? null) : null;
}

/* The point a define function of one side registers for, with its kind, or null for any other function. */
export function extensionPointOf(side: ExtensionPointSide, define: string): { kind: string; point: ExtensionPoint } | null {
    const kind = Object.keys(EXTENSION_POINTS).find((each) => EXTENSION_POINTS[each]?.define === define && EXTENSION_POINTS[each]?.side === side);
    const point = kind === undefined ? null : pointOf(kind);

    return kind === undefined || point === null ? null : { kind, point };
}

/* What a manifest lists under `provides` and `proposed` that does not hold together, one line each. */
export function extensionProvidesProblems(manifest: ProvidingManifest): string[] {
    const proposed = manifest.proposed ?? [];
    // A part that left the tier stays a name a manifest may carry, so one written before still installs.
    const problems = proposed
        .filter((name) => pointOf(name) === null && contractOf(name) === null)
        .map((name) => `${name} is not a proposed part this Ruimte knows (${EXTENSION_PROPOSED_PARTS.join(', ')})`);

    for (const kind of Object.keys(manifest.provides ?? {})) {
        const point = pointOf(kind);

        if (point === null) {
            problems.push(`provides.${kind} is not something this Ruimte takes from an extension (${Object.keys(EXTENSION_POINTS).join(', ')})`);

            continue;
        }

        if (!hasExtensionPermission(manifest.permissions, point.permission)) {
            problems.push(`provides.${kind} needs the permission ${point.permission}`);
        }

        if (point.proposed && !proposed.includes(kind)) {
            problems.push(`provides.${kind} is still proposed; name ${kind} under proposed`);
        }
    }

    return problems;
}

/* The proposed parts a manifest names or uses. */
export function proposedPartsOf(manifest: ProvidingManifest): string[] {
    const provided = Object.keys(manifest.provides ?? {}).filter((kind) => pointOf(kind)?.proposed === true);
    // A part that left the tier since the manifest was written holds nothing back.
    const named = (manifest.proposed ?? []).filter((kind) => pointOf(kind)?.proposed !== false);

    return [...new Set([...named, ...provided])];
}

/*
 * Whether a proposed part works for an extension that came this way: under a dev link, as a development extension of
 * Ruimte's own repository, and as a built-in. Never for one a person installed, and never on a provenance nobody told.
 */
export function allowsProposed(provenance: string | undefined): boolean {
    return provenance === 'dev-link' || provenance === 'development' || provenance === 'built-in';
}

/* Why an extension that came this way does not run, in words a person reads in Settings; null when it may. */
export function proposedRefusal(manifest: ProvidingManifest, provenance: string | undefined): string | null {
    const parts = proposedPartsOf(manifest);

    if (parts.length === 0 || allowsProposed(provenance)) {
        return null;
    }

    return `This extension uses a part of Ruimte that is not final yet (${parts.join(', ')}). It works while its author develops it, and an installed extension cannot use it.`;
}

/*
 * Why an extension that came this way does not run here, in words a person reads in Settings: it needs a later API than
 * this Ruimte has, or it uses a proposed part where that does not work. Null when it runs.
 */
export function extensionRunRefusal(manifest: ProvidingManifest & { readonly api?: number | string }, provenance: string | undefined): string | null {
    return (manifest.api === undefined ? null : extensionApiRefusal(manifest.api)) ?? proposedRefusal(manifest, provenance);
}

/* What `ruimte extension pack` and `publish` say of a pack a store install will refuse; null for one it takes. */
export function proposedPackWarning(manifest: ProvidingManifest): string | null {
    const parts = proposedPartsOf(manifest);

    return parts.length === 0
        ? null
        : `${manifest.id ?? 'This extension'} uses proposed parts (${parts.join(', ')}). They work under ruimte extension dev, and an install from the store or of this pack is refused.`;
}

/*
 * Why the part of `kind` does not work for this extension: it is still proposed and the manifest does not name it, or
 * the extension came a way a proposed part does not work for. Null when it works, and for a part that is not proposed.
 */
export function proposedPartRefusal(manifest: ProvidingManifest, kind: string, proposedAllowed: boolean): string | null {
    const point = pointOf(kind);
    const subject = point === null ? contractOf(kind) : point.proposed ? point.define : null;

    if (subject === null) {
        return null;
    }

    if (!(manifest.proposed ?? []).includes(kind)) {
        return `${subject} is still proposed; name ${kind} under proposed in manifest.json`;
    }

    return proposedAllowed ? null : `${subject} is still proposed, which an installed extension cannot use`;
}

/* Why a surface may not stand in these slots: one of them is a proposed part this extension cannot use. Null when it may. */
export function proposedSlotRefusal(manifest: ProvidingManifest, slots: object, proposedAllowed: boolean): string | null {
    return Object.hasOwn(slots, 'viewAccessory') ? proposedPartRefusal(manifest, 'viewAccessory', proposedAllowed) : null;
}

/*
 * Why `define` of one side may not register `id`, checked after the permission of its point, which each host words with
 * the name it gives the extension: the part does not work here (`proposedPartRefusal`), or the manifest does not list
 * the id. Null when it may.
 */
export function extensionPointRefusal(
    manifest: ProvidingManifest,
    side: ExtensionPointSide,
    define: string,
    id: string,
    proposedAllowed: boolean
): string | null {
    const found = extensionPointOf(side, define);

    if (found === null) {
        return `${define} registers nothing this Ruimte takes from an extension`;
    }

    const { kind } = found;

    return (
        proposedPartRefusal(manifest, kind, proposedAllowed) ??
        ((manifest.provides?.[kind] ?? []).includes(id) ? null : `${define} got ${id}, which manifest.json does not list under provides.${kind}`)
    );
}

/* The ids of one kind a manifest may supply here: listed, with the permission, and proposed only where that works. */
export function providedIds(manifest: ProvidingManifest, kind: string, proposedAllowed: boolean): readonly string[] {
    const point = pointOf(kind);

    if (point === null || !hasExtensionPermission(manifest.permissions, point.permission)) {
        return [];
    }

    if (point.proposed && (!proposedAllowed || !(manifest.proposed ?? []).includes(kind))) {
        return [];
    }

    return manifest.provides?.[kind] ?? [];
}

/*
 * The provider points whose provider has to run on the computer of the app, since what it starts runs there. A desktop
 * app in machine mode `none` starts its quiet machine only for an extension that supplies one of these, read from the
 * manifest so nothing of `server/` has to run to decide it.
 */
export const HOST_PROVIDER_KINDS: readonly string[] = ['machineSources'];

/* Whether an extension that came this way needs a machine on the computer of the app to supply what it lists. */
export function needsHost(manifest: ProvidingManifest, proposedAllowed: boolean): boolean {
    return HOST_PROVIDER_KINDS.some((kind) => providedIds(manifest, kind, proposedAllowed).length > 0);
}
