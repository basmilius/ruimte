import {
    compareExtensions,
    type EditorDecorationMark,
    type ExtensionManifest,
    type ExtensionPlace,
    type ExtensionSlotName,
    type ExtensionTheme
} from '@ruimte/contracts';
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import { create } from 'zustand';

/* A file as something of an extension is told of it: `path` relative to the project folder, null outside it. */
interface FileInfo {
    path: string | null;
    absolutePath: string;
    name: string;
    extension: string;
}

export type PanelGroup = 'project' | 'connected' | 'made' | 'extensions';

export interface PanelContribution {
    kind: `extension:${string}`;
    icon: LucideIcon;
    minWidth: number;
    toolbar: boolean;
    group: PanelGroup;
    label: () => string;
    badge?: () => string | null;
    component: ComponentType;
}

export interface SettingsSearchRow {
    /* The `searchId` of the row it leads to. */
    id: string;
    /* Full i18n keys, namespace included, so a search also finds the English words. */
    label: string;
    description: string;
}

export interface SettingsSectionContribution {
    id: string;
    icon: LucideIcon;
    group: 'workspace' | 'ai';
    // The core section it comes after, so a built-in stays where a person knows it; at the end of its group without one.
    after?: string;
    labelKey: string;
    descriptionKey: string;
    component: ComponentType;
    search?: readonly SettingsSearchRow[];
}

export interface CanvasLayerProps {
    z: number;
}

export interface NodeLayerProps {
    node: { id: string };
}

export type CanvasLayerContribution =
    | {
          id: string;
          // On the canvas under the camera, or over it in the cell's overlay.
          place: 'canvas' | 'screen';
          component: ComponentType<CanvasLayerProps>;
      }
    | {
          id: string;
          // Once per node, on the canvas at that node's height in the stack.
          place: 'node';
          component: ComponentType<NodeLayerProps>;
      };

export interface ExtensionSurfaceProps {
    nodeId?: string;
}

interface SidebarCardContribution {
    id: string;
    title: string;
    component: ComponentType;
}

interface ExtensionNodeContribution {
    // `<extension id>/<type>`.
    id: string;
    title: string;
    icon: LucideIcon;
    component: ComponentType<ExtensionSurfaceProps>;
    // What a new node starts with, however it is added.
    size: { width: number; height: number };
    initialData: unknown;
    // What a node made now stores, so it is not taken for one an older version made.
    dataVersion?: number;
}

interface ExtensionViewContribution {
    id: string;
    title: string;
    icon?: LucideIcon;
    component: ComponentType<{ params: unknown }>;
    /* Adds a view of it to the project and opens it, as its `New` command does. */
    open(): void;
}

interface CommandContribution {
    id: string;
    title: string;
    when?: () => boolean;
    run: () => void | Promise<void>;
    // Tells the terminal of `extension dev` why a run failed.
    onFailure?: (text: string) => void;
}

/* A place an extension may put something. Ruimte gives each its spot; the extension decides when it shows. */
export type SlotName = ExtensionSlotName;

type SlotFunction = (context: never) => boolean | { title?: string; icon?: LucideIcon; disabled?: boolean | string; badge?: string; order?: number };

export type SlotMenuItem =
    | 'separator'
    | { actionId: string }
    | { title: string; run: () => void; checked?: boolean }
    | { title: string; items: readonly SlotMenuItem[] };

/* An action, a menu or a widget: what goes in a slot. An action without slots only shows where a menu puts it. */
export interface SlotEntry {
    id: string;
    kind: 'action' | 'menu' | 'widget';
    title: string;
    icon?: LucideIcon;
    slots: Partial<Record<SlotName, true | ((context: object) => ReturnType<SlotFunction>)>>;
    run?: (context: object) => void | Promise<void>;
    items?: readonly SlotMenuItem[] | ((context: object) => readonly SlotMenuItem[]);
    component?: ComponentType<{ context: object; nodeId?: string | undefined }>;
    onFailure?: (text: string) => void;
    // Like mod+shift+k. Always with a modifier, as every shortcut in Ruimte.
    shortcut?: string;
    // Adds a node of an extension, so a menu lists it with the others of its kind.
    addsNode?: boolean;
}

export interface PaletteSourceContribution {
    id: string;
    title: string;
    search: (query: string) => Promise<readonly { id: string; title: string; detail?: string; run: () => void }[]>;
    onFailure?: (text: string) => void;
}

interface DiffViewerContribution {
    id: string;
    title: string;
    extensions: readonly string[];
    component: ComponentType<{ file: FileInfo; diff: string }>;
}

interface VoiceActionContribution {
    id: string;
    description: string;
    parameters: object;
    run: (input: unknown) => Promise<string>;
}

interface ToolResultContribution {
    id: string;
    tools: readonly string[];
    component: ComponentType<{ call: { name: string; input: unknown; output: string | null; state: string } }>;
}

interface MarkdownBlockContribution {
    id: string;
    language: string;
    component: ComponentType<{ source: string }>;
}

interface FileViewerContribution {
    id: string;
    title: string;
    extensions: readonly string[];
    /* The text the viewer gets of a file, or null for one it may not read or that is no text. */
    readText: (path: string) => Promise<string | null>;
    component: ComponentType<{ file: FileInfo & { text: string | null } }>;
}

interface ExtensionSettingsContribution {
    id: string;
    component: ComponentType;
    keywords: readonly string[];
}

export interface SettingField {
    key: string;
    type: 'boolean' | 'text' | 'select' | 'number' | 'time';
    label: string;
    description?: string;
    default: SettingValue;
    options?: readonly { value: string; label: string }[];
    min?: number;
    max?: number;
    step?: number;
    // Where a field of the extension's own settings is kept: on this computer, unless it names the machine.
    scope?: 'computer' | 'machine';
}

export type SettingValue = boolean | string | number;

export interface SettingGroup {
    title?: string;
    description?: string;
    fields: readonly SettingField[];
}

/* A theme a built-in brings, offered beside those of installed extensions and chosen the same way. */
export interface BuiltInThemeContribution {
    // `<extension id>/<name>`, the key a chosen theme is stored under.
    id: string;
    extensionId: string;
    theme: ExtensionTheme;
    thumbnailUrl: string;
}

/* A tab of an extension's settings page: groups Ruimte draws, or the extension's own component. */
export interface ExtensionSettingsTab {
    id: string;
    label: string;
    groups: readonly SettingGroup[];
    component: ComponentType | null;
}

interface ExtensionSchemaContribution {
    id: string;
    // Every field of every group and tab, for a lookup by key.
    fields: readonly SettingField[];
    groups: readonly SettingGroup[];
    // Empty for a page without tabs, which draws `groups`.
    tabs: readonly ExtensionSettingsTab[];
}

/* The section an extension has in the settings of a project, whose pane reads the project from the dialog it draws in. */
export interface ProjectSettingsContribution {
    // `<extension id>/<section>`.
    id: string;
    // The extension that stores what a person chose, under keys shared by all of its sections.
    extension: string;
    icon: LucideIcon;
    title: string;
    description: string;
    fields: readonly SettingField[];
    groups: readonly SettingGroup[];
    component: ComponentType;
}

/* A language an extension defined: the files it covers. Its grammar waits with the highlighter (`code-highlighter.ts`). */
export interface LanguageContribution {
    // `<extension id>/<language>`.
    id: string;
    // What the highlighter and a language server know it by.
    language: string;
    name: string;
    extensions: readonly string[];
    filenames: readonly string[];
}

/* Marks an extension puts in the margin of an editor, asked per file. It is told the file and nothing of what is in it. */
export interface EditorDecorationContribution {
    // `<extension id>/<decoration>`.
    id: string;
    provide(file: FileInfo): Promise<readonly EditorDecorationMark[]>;
    /* Calls back when the extension said its marks changed, until the function it answers is called. */
    onRefresh(listener: () => void): () => void;
    onFailure(text: string): void;
}

/* The section of an extension among those of a project's settings, which no section of Ruimte's own is named like. */
export function projectSettingsSectionId(id: string): string {
    return `extension:${id}`;
}

/* The row of one field in that section, which a search of the dialog leads to. */
export function projectSettingRowId(id: string, key: string): string {
    return `${projectSettingsSectionId(id)}.${key}`;
}

interface BuiltInContribution {
    id: string;
    manifest: ExtensionManifest;
    // Its `assets/icon.svg` from the client's build, or a Lucide icon.
    icon?: string | LucideIcon;
    // It has no files on the app's origin; its words, by language, come with the client's build.
    base: '';
    words?: Readonly<Record<string, () => Promise<{ default: object }>>>;
    setEnabled(enabled: boolean): void;
}

export interface Contributions {
    builtIns: readonly BuiltInContribution[];
    builtInThemes: readonly BuiltInThemeContribution[];
    panels: readonly PanelContribution[];
    settingsSections: readonly SettingsSectionContribution[];
    canvasLayers: readonly CanvasLayerContribution[];
    slotEntries: readonly SlotEntry[];
    fileViewers: readonly FileViewerContribution[];
    markdownBlocks: readonly MarkdownBlockContribution[];
    toolResults: readonly ToolResultContribution[];
    paletteSources: readonly PaletteSourceContribution[];
    diffViewers: readonly DiffViewerContribution[];
    voiceActions: readonly VoiceActionContribution[];
    sidebarCards: readonly SidebarCardContribution[];
    extensionNodes: readonly ExtensionNodeContribution[];
    extensionViews: readonly ExtensionViewContribution[];
    commands: readonly CommandContribution[];
    extensionSettings: readonly ExtensionSettingsContribution[];
    extensionSchemas: readonly ExtensionSchemaContribution[];
    projectSettings: readonly ProjectSettingsContribution[];
    languages: readonly LanguageContribution[];
    editorDecorations: readonly EditorDecorationContribution[];
    // The extensions that may read the selection of an editor, so one is followed only while there is one.
    editorReaders: readonly { id: string }[];
}

type ContributionKind = keyof Contributions;
type ContributionOf<Kind extends ContributionKind> = Contributions[Kind][number];

export const useContributions = create<Contributions>(() => ({
    builtIns: [],
    builtInThemes: [],
    panels: [],
    settingsSections: [],
    canvasLayers: [],
    slotEntries: [],
    fileViewers: [],
    markdownBlocks: [],
    toolResults: [],
    paletteSources: [],
    diffViewers: [],
    voiceActions: [],
    sidebarCards: [],
    extensionNodes: [],
    extensionViews: [],
    commands: [],
    extensionSettings: [],
    extensionSchemas: [],
    projectSettings: [],
    languages: [],
    editorDecorations: [],
    editorReaders: []
}));

/* Whether a stored entry is an extension's: every Ruimte keeps it as an unknown kind, so it survives one without the extension. */
export function extensionKeyOf(raw: Record<string, unknown> | undefined): string | null {
    return raw?.kind === 'extension' && typeof raw.extension === 'string' && typeof raw.type === 'string' ? `${raw.extension}/${raw.type}` : null;
}

function idOf(item: { id: string } | { kind: string }): string {
    return 'id' in item ? item.id : item.kind;
}

// Whose each contribution is, which decides where it stands in every list.
const owners = new WeakMap<object, ExtensionPlace>();
const NOBODY: ExtensionPlace = { id: '', builtIn: false };

function ownerOf(item: object): ExtensionPlace {
    return owners.get(item) ?? NOBODY;
}

/* After everything of the same extension and of those before it, so a list never shows which extension loaded first. */
function placed<Item extends object>(held: readonly Item[], item: Item): readonly Item[] {
    const before = held.findLastIndex((entry) => compareExtensions(ownerOf(entry), ownerOf(item)) <= 0);

    return held.toSpliced(before + 1, 0, item);
}

/*
 * Adds a contribution of an extension, or replaces the one with its id when the extension reloads. Every list holds the
 * built-ins first, then goes by the id of the extension, then by the order it registered in. Answers how to take it out again.
 */
export function contribute<Kind extends ContributionKind>(kind: Kind, item: ContributionOf<Kind>, owner: ExtensionPlace = NOBODY): () => void {
    const id = idOf(item);

    owners.set(item, owner);

    useContributions.setState((state) => {
        const held = state[kind] as readonly ContributionOf<Kind>[];
        const at = held.findIndex((entry) => idOf(entry) === id);

        // In its own place, so a menu keeps its order when an entry only changes its words.
        return { [kind]: at === -1 ? placed(held, item) : held.with(at, item) } as Partial<Contributions>;
    });

    return () => {
        useContributions.setState(
            (state) =>
                ({
                    [kind]: (state[kind] as readonly ContributionOf<Kind>[]).filter((entry) => entry !== item)
                }) as Partial<Contributions>
        );
    };
}
