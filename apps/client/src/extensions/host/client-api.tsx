import { readChatPreferences } from '@adecore/agents-react/chat';
import { useChats, useProvidersStore } from '@adecore/agents-react/state';
import { ErrorBoundary, useThemeScope } from '@adecore/ui';
import * as format from '@adecore/ui/format';
import { ActionRefusal } from '@ruimte/actions';
import {
    assertShape,
    copyContentProblem,
    copyContentRefusal,
    editorDecorationsOf,
    extensionPointOf,
    extensionPointRefusal,
    hasExtensionPermission,
    languageProblem,
    projectSettingKey,
    proposedSlotRefusal,
    extensionActionCall,
    extensionActionInputToWire,
    extensionActionOutputGap,
    extensionActionOutputOf,
    extensionAgentStatus,
    extensionCallPermission,
    extensionClientEventPermission,
    extensionTerminalStatus,
    extensionChatFor,
    extensionChatOf,
    extensionErrorCodeOf,
    extensionProjectPath,
    extensionWord,
    EXTENSION_FILE_MAX_BYTES,
    fileExtensionsProblem,
    relativeTo,
    storedPathOf,
    wordsOver,
    writeBytesProblem,
    type ExtensionWords,
    fileTooLargeMessage,
    isArgumentErrorCode,
    lazyComponentProblem,
    missingPermissionMessage,
    settingsTabsProblem,
    unwrapExtensionResult,
    pickFileProblem,
    printProblem,
    renderKindPermissions,
    renderMemberPermissions,
    renderPermissions,
    renderProblem,
    renderUnavailable,
    resolveStoredPath,
    saveFileProblem,
    type ExtensionActionInput,
    type ExtensionActionName,
    type ExtensionDatabaseValue,
    type ExtensionManifest,
    type ExtensionRenderFormat,
    type ExtensionRenderPage,
    type ExtensionResult,
    type NodeAccent,
    type ReadRequestMap,
    type RuntimeMode
} from '@ruimte/contracts';
import i18next from 'i18next';
import { Package, type LucideIcon } from 'lucide-react';
import {
    createContext,
    createElement,
    lazy,
    Suspense,
    use,
    useContext,
    useEffect,
    useEffectEvent,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentType
} from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { accentColor } from '@/canvas-model/accents';
import { clipboardOrRefuse, clipboardTypesMissing, NO_CLIPBOARD, writeClipboardItem } from '@/clipboard';
import { registerGrammar } from '@/code-highlighter';
import { folderWatches } from '@/controllers/fs-watch';
import { databaseConnections } from '@/database/connections';
import { desktop, type DesktopBridge } from '@/desktop/bridge';
import { runAction, trackRun, useActionRuns } from '@/extensions/action-runs';
import { assertShortcut } from '@/extensions/action-shortcuts';
import { useAgentOf, useSubagentsOf } from '@/extensions/agent-hooks';
import { useCanvasViewOf, useNodeInView } from '@/extensions/canvas-view';
import { onClientEvent, type ClientEvents } from '@/extensions/client-events';
import { sendDevLog } from '@/extensions/dev-log';
import { DevReport } from '@/extensions/DevReport';
import { ExtensionGlyph } from '@/extensions/ExtensionTile';
import { addFileIcons } from '@/extensions/file-icons';
import { openBusyToast, type OpenBusyToast } from '@/extensions/host/busy-toast';
import {
    readExtensionStorage,
    removeExtensionStorage,
    settingKey,
    useExtensionStorage,
    watchExtensionStorage,
    writeExtensionStorage
} from '@/extensions/host/extension-storage';
import { ExtensionChat } from '@/extensions/host/ExtensionChat';
import { askHost, openOverlay, type OpenOverlay } from '@/extensions/host/host-dialog-state';
import { useMachineStorage } from '@/extensions/host/machine-storage';
import { namedIcon } from '@/extensions/host/named-icon';
import { Refused } from '@/extensions/host/refused';
import { useInstalledExtensions } from '@/extensions/installed';
import { fetchGrammar } from '@/extensions/languages';
import { extensionRequest } from '@/extensions/machine-request';
import { ProjectSchemaSettings } from '@/extensions/ProjectSchemaSettings';
import { baseContext, nodeInfoIn, useNodeInfo, useNodeSources, withoutAgents, type NodeInfo } from '@/extensions/slots';
import { focusView } from '@/extensions/view-focus';
import { sanitizeForeignHtml } from '@/foreign-html';
import { basenameOf, dirnameOf, isUnderFolder } from '@/paths/file-path';
import { revealNode } from '@/project/views';
import { exportKindRegistry, filePathOf, subjectKind, type ExportSubject, type KindExportRequest } from '@/registry/export-kinds';
import {
    fileDocumentView,
    RENDER_IMAGE_WIDTH,
    RenderError,
    renderExport,
    type DocumentFileReader,
    type RenderTarget,
    type TakenDocument
} from '@/render-port/render-port';
import { canvasOfNode, focusedCanvas, useCanvas, useCanvasStore, type CanvasState } from '@/state/canvas';
import { currentEndpointId, useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { onDrawnChatShow } from '@/state/drawn-chat-shows';
import { useEndpoints } from '@/state/endpoints';
import {
    contribute,
    useContributions,
    type ExtensionSurfaceProps,
    type NodeLayerProps,
    type SettingField,
    type SettingGroup,
    type SlotEntry,
    type SlotName
} from '@/state/extension-registry';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { shownFolderOf, useProject } from '@/state/project';
import { nodeStatus, nodeWaitAsk, useSessions } from '@/state/sessions';
import { isUnsavedDraft, useTextDrafts } from '@/state/text-drafts';
import { useTheme as useUiTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { nodesOfView } from '@/state/view-nodes';
import { IS_STATION } from '@/station';
import { canvasMembers } from '@/surface/canvas-members';
import { openFileLink } from '@/surface/panels/file-links';
import { machineTransport, TransportError, type Transport } from '@/transport';
import { FileBytesError, readFileWithin, type FileBytes } from '@/transport-api/file-bytes';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { machineAnswers } from '@/transport/features';
import { hostLink } from '@/transport/host-transport';
import { uploadPieces } from '@/transport/upload-pieces';
import { useFocusedMachine } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import type * as PublicClient from '../../../../../packages/extension/client';

export interface LoadedExtension {
    manifest: ExtensionManifest;
    // Where its files are on the app's origin, ending in a slash.
    base: string;
    // Its `assets/icon.svg`, for a surface that names no Lucide icon of its own.
    iconUrl?: string | null;
    // Linked by `ruimte extension dev`, so what it says also goes to that terminal.
    dev?: boolean;
    disposers: (() => void)[];
    settings: ComponentType | null;
    // Shipped inside the client (`extensions/built-ins.ts`), which only the host may grant more than an installed one.
    builtIn?: boolean;
    // A built-in's words come with the client's own build, by language, rather than from `base`.
    words?: Readonly<Record<string, () => Promise<{ default: object }>>>;
}

const RUN_STOPPED = 'The run was stopped';

const usePanelParams = create<{ params: Record<string, unknown> }>(() => ({ params: {} }));

type UsageLimitsResult = ReadRequestMap['usage.limits']['result'];
type ExtensionRefusal = Extract<ExtensionResult<never>, { ok: false }>;
type ServerClient<Server> = PublicClient.ServerClient<Server>;

/* `launches.start` for `launch.start`: each action of one area, by its verb. */
type MachineCalls<Name extends ExtensionActionName> = {
    [Action in Name as Action extends `${string}.${infer Verb}` ? Verb : never]: (
        input?: ExtensionActionInput<Action>
    ) => Promise<ExtensionResult<Action extends PublicClient.MachineActionName ? PublicClient.MachineOutput<Action> : never>>;
};
type LazyComponent<Props = {}> = () => Promise<{ default: ComponentType<Props> }>;
type Surface<Props = {}> = { component: LazyComponent<Props> } | { frame: string };

const ExtensionContext = createContext<LoadedExtension | null>(null);
const NodeContext = createContext<string | null>(null);

function cancelledRun(): ExtensionRefusal {
    return { ok: false, error: { code: 'cancelled', message: RUN_STOPPED } };
}

/* A surface's icon: the Lucide one it names, or the extension's own mark in the ink around it. */
function iconOf(name: string | undefined, extension: LoadedExtension): LucideIcon {
    const { iconUrl } = extension;

    if (name === undefined && iconUrl !== undefined && iconUrl !== null) {
        // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
        const Mark = ({ size, className }: { size?: number | string; className?: string }) => (
            <ExtensionGlyph url={iconUrl} size={Number(size ?? 16)} {...(className === undefined ? {} : { className })} />
        );

        return Mark as unknown as LucideIcon;
    }

    return name === undefined ? Package : namedIcon(name);
}

function useExtension(): LoadedExtension {
    const extension = useContext(ExtensionContext);

    if (extension === null) {
        throw new Error('This hook only works inside something an extension draws');
    }

    return extension;
}

/* The extension a hook that reads what is on screen answers for: the one that draws, else the one whose API it is. */
function useReader(fallback: LoadedExtension): LoadedExtension {
    return useContext(ExtensionContext) ?? fallback;
}

function frameHostFor(extension: LoadedExtension, path: string): ComponentType {
    // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
    return function ExtensionFrame() {
        const { t } = useTranslation('settings');
        const { transport } = useFocusedMachine();
        const frame = useRef<HTMLIFrameElement>(null);

        // The one way out of a frame: it asks, and this answers with what a client of this machine may do.
        useEffect(() => {
            const listen = (event: MessageEvent<{ ruimte?: number; method?: string; args?: unknown[] }>) => {
                if (event.source !== frame.current?.contentWindow || event.data.ruimte === undefined || event.data.method === undefined) {
                    return;
                }

                const { ruimte: callId, method, args = [] } = event.data;

                void serverLinkOf(extension.manifest.id, transport)
                    .then((link) => extensionRequest(link, 'extension.call', { id: extension.manifest.id, method, args }))
                    .then(({ result }) => frame.current?.contentWindow?.postMessage({ ruimte: callId, result }, '*'))
                    .catch((e: unknown) => frame.current?.contentWindow?.postMessage({ ruimte: callId, error: String(e) }, '*'));
            };

            window.addEventListener('message', listen);

            return () => window.removeEventListener('message', listen);
        }, [transport]);

        if (IS_STATION) {
            return <p className="p-3 text-sm text-text-muted">{t('extensions.frameDesktopOnly')}</p>;
        }

        return (
            <iframe
                ref={frame}
                title={extension.manifest.name}
                src={`${extension.base}${path}`}
                sandbox="allow-scripts allow-forms"
                className="h-full w-full border-0"
            />
        );
    };
}

/* What every surface of an extension sits in: its own name for the hooks, and a boundary of its own so a failure stays in its rectangle. */
function surfaceOf<Props extends object>(extension: LoadedExtension, surface: Surface<Props>): ComponentType<Props & ExtensionSurfaceProps> {
    const Body =
        'frame' in surface
            ? (frameHostFor(extension, surface.frame) as unknown as ComponentType<Props>)
            : (lazy(surface.component) as unknown as ComponentType<Props>);

    // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
    return function ExtensionSurface(props) {
        const { t } = useTranslation('shell');

        return (
            <ExtensionContext value={extension}>
                <NodeContext value={props.nodeId ?? null}>
                    <ErrorBoundary label={t('extensions.surfaceFailed', { name: extension.manifest.name })} resetKeys={[extension.base]} compact>
                        <DevReport id={extension.manifest.id} dev={extension.dev === true}>
                            <Suspense fallback={null}>{createElement(Body as ComponentType<object>, props)}</Suspense>
                        </DevReport>
                    </ErrorBoundary>
                </NodeContext>
            </ExtensionContext>
        );
    };
}

/*
 * A node whose data an older `dataVersion` stored, moved up by the extension's `migrate` before it draws, and saved
 * with the version it is now. A node from before any version counts as 1. Inside the surface, so a throw stays there.
 */
function migratedNode(load: LazyComponent, version: number, migrate: (stored: unknown, from: number) => unknown): LazyComponent {
    return async () => {
        const { default: Inner } = await load();

        // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
        function MigratedNode(props: object) {
            const nodeId = useContext(NodeContext);
            const raw = useCanvas((state) => (nodeId === null ? undefined : state.nodes[nodeId]?.raw));
            const store = useCanvasStore();
            const from = typeof raw?.dataVersion === 'number' ? raw.dataVersion : 1;
            const stale = nodeId !== null && raw !== undefined && from < version;
            const data = stale ? migrate(raw.data, from) : undefined;

            useEffect(() => {
                if (stale) {
                    store.getState().updateExtensionNode(nodeId, { data, dataVersion: version });
                }
            }, [stale, store, nodeId, data]);

            return stale ? null : createElement(Inner, props);
        }

        return { default: MigratedNode };
    };
}

type PublicSlots = Partial<
    Record<SlotName, true | ((context: never) => boolean | { title?: string; icon?: string; disabled?: boolean | string; badge?: string; order?: number })>
>;

function assertLazy(surface: { component?: unknown; frame?: unknown }, what: string): void {
    const problem = lazyComponentProblem(surface, what);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

/* Where a new node goes: right of the one it is about, as a person would drag it. */
function besideNode(nodeId: string | undefined): { x: number; y: number } {
    const canvas = focusedCanvas().getState();
    const anchor = nodeId === undefined ? undefined : canvas.nodes[nodeId];

    return anchor === undefined ? { x: 0, y: 0 } : { x: anchor.x + anchor.w + 240, y: anchor.y + anchor.h / 2 };
}

/* The most the shell takes of a save stream at once. */
const SAVE_PIECE_BYTES = 1024 * 1024;

/*
 * Bytes an extension made, written where a person points the save dialog, on this computer. The shell writes them beside
 * the target and takes its name only at `end`, so a save that breaks off, or whose extension goes meanwhile, leaves the
 * file that was there as it was. Null when the person canceled.
 */
async function savedFile(file: { name: string; bytes: Uint8Array; mime: string }, assertLive: () => void): Promise<string | null> {
    if (file.bytes.length > EXTENSION_FILE_MAX_BYTES) {
        throw new Refused('limit', fileTooLargeMessage(file.name));
    }

    const stream = desktop()?.saveFileStream;

    if (stream === undefined) {
        throw new Refused('unavailable', 'Saving a file needs the desktop app');
    }

    // Taken before the first await, so what the extension changes in its array meanwhile is not what lands on disk.
    const bytes = file.bytes.slice();
    const id = await stream.begin(file.name, file.mime);

    if (id === null) {
        return null;
    }

    try {
        for (let offset = 0; offset < bytes.length; offset += SAVE_PIECE_BYTES) {
            assertLive();
            // A copy per piece: a view would carry its whole buffer across to the shell.
            await stream.write(id, bytes.slice(offset, offset + SAVE_PIECE_BYTES));
        }

        assertLive();

        return await stream.end(id);
    } catch (e) {
        await fireAndForget('save-stream:abort', stream.abort(id));

        throw e;
    }
}

/* The file a person picks in the open dialog, read once by the shell; no lasting access to its path. Null when they canceled. */
async function pickedFile(extensions: readonly string[]): Promise<{ name: string; bytes: Uint8Array; path: string } | null> {
    const bridge = desktop();

    if (bridge?.openFile === undefined) {
        throw new Refused('unavailable', 'Picking a file needs the desktop app');
    }

    const opened = await bridge.openFile({ extensions: [...extensions] });

    if (opened === null) {
        return null;
    }

    if (opened.kind === 'too-large') {
        throw new Refused('limit', fileTooLargeMessage(opened.name));
    }

    if (opened.kind === 'not-a-file') {
        throw new Refused('refused', `${opened.name} is not a regular file`);
    }

    if (opened.kind === 'unreadable') {
        throw new Refused('refused', `${opened.name} could not be read`);
    }

    return { name: opened.name, bytes: opened.bytes, path: opened.path };
}

/* What `host.render` is handed, as the API names it. */
type PublicRenderTarget<Props> =
    | { file: string }
    | { component: LazyComponent<Props>; props?: Props }
    | { html: string }
    | { node: { id: string } }
    | { nodes: { id: string }[] }
    | { view: { id: string } };

interface PublicPrintOptions {
    theme?: 'light' | 'dark';
    page?: ExtensionRenderPage;
    css?: string;
    title?: string;
}

interface PublicRenderOptions extends PublicPrintOptions {
    format: ExtensionRenderFormat;
    width?: number;
    scale?: number;
    signal?: AbortSignal;
}

/*
 * What becomes of a document a render took: the call's `deliver`, and a check that throws `unavailable` before anything
 * is drawn when `deliver` could not take a document of that format here.
 */
interface Delivery {
    deliver: KindExportRequest['deliver'];
    assertDelivers: (format: TakenDocument['format']) => void;
}

/*
 * A render's delivery: an HTML document as its bytes, which needs no shell, and a PDF or a PNG printed or captured by
 * the shell. A shell from before PNGs names no `renderFormats` and would answer a png `failed`, so a format it does not
 * name is `unavailable` before anything is drawn for it. A window that moved meanwhile gets no bytes.
 */
function renderDelivery(between: () => void): Delivery {
    return {
        assertDelivers: (format) => {
            if (format !== 'html') {
                shellRender(format);
            }
        },
        deliver: async (document) => {
            if (document.format === 'html') {
                return new TextEncoder().encode(document.html);
            }

            const printed = await shellRender(document.format)(document);

            between();

            if (!printed.ok) {
                throw new RenderError(printed.code, printed.message);
            }

            return printed.bytes;
        }
    };
}

function shellRender(format: Exclude<TakenDocument['format'], 'html'>): NonNullable<DesktopBridge['renderDocument']> {
    const shell = desktop();
    const render = shell?.renderDocument;

    if (shell === null || render === undefined) {
        throw new RenderError('unavailable', `Rendering to ${format.toUpperCase()} needs the desktop app`);
    }

    const formats: readonly string[] = shell.renderFormats ?? ['pdf'];

    if (!formats.includes(format)) {
        throw new RenderError('unavailable', `This desktop app cannot render to ${format.toUpperCase()}; update Ruimte to render one`);
    }

    return render;
}

/*
 * A print's delivery: the document a PDF would be, opened in the system's print dialog of the shell's render window.
 * What the person did there is the answer, and a print that went is a print, whatever the window did meanwhile.
 */
function printDelivery(): Delivery {
    return {
        assertDelivers: (format) => {
            if (format !== 'pdf') {
                throw notPrinted(format);
            }

            shellPrint();
        },
        deliver: async (document) => {
            if (document.format !== 'pdf') {
                throw notPrinted(document.format);
            }

            const printed = await shellPrint()({ html: document.html, page: document.page });

            if (!printed.ok) {
                throw new RenderError(printed.code, printed.message);
            }

            return new Uint8Array();
        }
    };
}

// The render window prints what it would put in a PDF, laid out on its pages.
function notPrinted(format: TakenDocument['format']): RenderError {
    return new RenderError('unavailable', `A ${format} document is not printed`);
}

function shellPrint(): NonNullable<DesktopBridge['printDocument']> {
    const print = desktop()?.printDocument;

    if (print === undefined) {
        throw new RenderError('unavailable', 'Printing needs the desktop app');
    }

    return print;
}

/* The bytes of a render, refused past the most of a file an extension writes: the document is bound, but its PDF is not. */
function renderedWithinLimit(bytes: Uint8Array): Uint8Array {
    if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
        throw new Refused('limit', fileTooLargeMessage('The document'));
    }

    return bytes;
}

/*
 * The SVG with the fonts its text is set in. Here and not in the kinds, so a canvas carries each font once however many
 * drawings it holds.
 */
async function withFonts(svg: Uint8Array): Promise<Uint8Array> {
    const { embedSvgFonts } = await import('@/svg-fonts');

    return new TextEncoder().encode(await embedSvgFonts(new TextDecoder().decode(svg)));
}

/* A PNG is twice as sharp as its layout unless the call says otherwise, so it still reads dropped into a document. */
const RENDER_DEFAULT_SCALE = 2;

/* Some nodes of one canvas, in the order it stacks them; a node of another canvas or of none fails the whole call. */
function renderedSelection(ids: readonly string[]): ExportSubject {
    const { views } = useDocument.getState();
    const wanted = new Set(ids);

    for (const view of views) {
        const nodes = nodesOfView(view).filter((node) => wanted.has(node.id));

        if (nodes.length === wanted.size) {
            return { from: 'nodes', view, nodes };
        }
    }

    const known = new Set(views.flatMap((view) => nodesOfView(view).map((node) => node.id)));
    const missing = ids.find((id) => !known.has(id));

    if (missing !== undefined) {
        throw new Refused('not-found', `There is no node ${missing} in this project`);
    }

    throw new Refused('unavailable', 'The nodes are not all on one canvas');
}

/* The node or view a render names, in the project the call began in: a node on any canvas of it, never one elsewhere. */
function renderedSubject(target: { node: { id: string } } | { nodes: readonly { id: string }[] } | { view: { id: string } }): ExportSubject {
    const { views } = useDocument.getState();

    if ('nodes' in target) {
        return renderedSelection(target.nodes.map((node) => node.id));
    }

    if ('view' in target) {
        const view = views.find((candidate) => candidate.id === target.view.id);

        if (view === undefined) {
            throw new Refused('not-found', `There is no view ${target.view.id} in this project`);
        }

        return { from: 'view', view, nodes: canvasMembers(view) };
    }

    // A canvas on screen holds its nodes as they are now; one off screen as the document has them.
    const live = canvasOfNode(target.node.id)?.getState().nodes[target.node.id];

    if (live !== undefined) {
        return { from: 'node', node: live };
    }

    for (const view of views) {
        const node = nodesOfView(view).find((candidate) => candidate.id === target.node.id);

        if (node !== undefined) {
            return { from: 'node', node };
        }
    }

    throw new Refused('not-found', `There is no node ${target.node.id} in this project`);
}

/* A component of an extension as the stage draws it: under its own name for the hooks, and with no boundary, so a throw fails the render. */
function renderedComponent<Props>(extension: LoadedExtension, load: LazyComponent<Props>, props: Props | undefined): RenderTarget {
    const wrapped = async () => {
        const { default: Inner } = await load();

        // oxlint-disable-next-line react/only-export-components -- Made per render, and never hot-reloaded.
        function Rendered(inner: object) {
            return (
                <ExtensionContext value={extension}>
                    <NodeContext value={null}>{createElement(Inner as ComponentType<object>, inner)}</NodeContext>
                </ExtensionContext>
            );
        }

        return { default: Rendered };
    };

    return { kind: 'component', load: wrapped, ...(props === undefined ? {} : { props: props as object }) };
}

/*
 * A file a person edits in Ruimte and did not save yet is printed as the machine holds it, so they hear before it goes
 * that the export is not what they see.
 */
function warnUnsaved(extension: LoadedExtension, endpointId: string, path: string): void {
    if (isUnsavedDraft(useTextDrafts.getState().rows[endpointKey(endpointId, path)])) {
        useToasts.getState().show({
            kind: 'success',
            title: i18next.t('shell:extensions.renderUnsaved', { name: extension.manifest.name, file: basenameOf(path) })
        });
    }
}

const CLIPBOARD_TYPES = { text: 'text/plain', html: 'text/html', png: 'image/png' } as const;

async function copiedText(text: string): Promise<void> {
    try {
        await clipboardOrRefuse().writeText(text);
    } catch (e) {
        throw clipboardRefusal(e);
    }
}

/*
 * Formats of one thing on the clipboard as one entry, through the same writer as the content actions. The HTML is
 * cleaned as HTML from outside, and its text goes along where the extension gave none, so a plain field pastes words.
 */
async function copiedContent(content: PublicClient.ClipboardContent): Promise<void> {
    const refusal = copyContentRefusal(content);

    if (refusal !== null) {
        throw new Refused(refusal.code, refusal.message);
    }

    const html = content.html === undefined ? undefined : sanitizeForeignHtml(content.html);
    const text = content.text ?? (html === undefined ? undefined : textOfHtml(html));
    const blobs: Partial<Record<keyof typeof CLIPBOARD_TYPES, Blob>> = {
        ...(text === undefined ? {} : { text: new Blob([text], { type: CLIPBOARD_TYPES.text }) }),
        ...(html === undefined ? {} : { html: new Blob([html], { type: CLIPBOARD_TYPES.html }) }),
        // A copy, so what the extension changes in its array meanwhile is not what is pasted.
        ...(content.png === undefined ? {} : { png: new Blob([content.png.slice()], { type: CLIPBOARD_TYPES.png }) })
    };
    const formats = Object.keys(blobs) as (keyof typeof CLIPBOARD_TYPES)[];
    const missing = clipboardTypesMissing(formats.map((format) => CLIPBOARD_TYPES[format]));

    if (missing.length > 0) {
        throw new Refused('unavailable', `This window cannot copy ${formats.filter((format) => missing.includes(CLIPBOARD_TYPES[format])).join(', ')}`);
    }

    try {
        await writeClipboardItem(Object.fromEntries(formats.map((format) => [CLIPBOARD_TYPES[format], blobs[format] as Blob])));
    } catch (e) {
        throw clipboardRefusal(e);
    }
}

/* What the cleaned HTML reads as text, parsed where nothing runs or loads; a style's rules are no words. */
function textOfHtml(html: string): string {
    const parsed = new DOMParser().parseFromString(html, 'text/html');

    for (const style of [...parsed.querySelectorAll('style')]) {
        style.remove();
    }

    return (parsed.body.textContent ?? '').trim();
}

/*
 * A failed write as an extension reads it: no clipboard or a format the window cannot hold is `unavailable`, the browser
 * or the system saying no (no focus, no permission) is `refused`, and anything else, such as a picture that would not
 * decode, stays a failure.
 */
function clipboardRefusal(e: unknown): unknown {
    if (e instanceof ActionRefusal && e.code === NO_CLIPBOARD) {
        return new Refused('unavailable', e.message);
    }

    const name = (e as { name?: unknown } | null)?.name;
    const message = e instanceof Error ? e.message : String(e);

    if (name === 'NotAllowedError' || name === 'SecurityError') {
        return new Refused('refused', `The clipboard refused the copy: ${message}`);
    }

    if (name === 'NotSupportedError') {
        return new Refused('unavailable', `This window cannot copy that: ${message}`);
    }

    return e;
}

/*
 * The machine and project a call began on, taken before its first await. Every later step goes over this one link,
 * never the facade that follows the window, and a step after an await is refused once the window shows another.
 */
interface CallScope {
    readonly endpointId: string;
    readonly link: Transport;
    readonly projectId: string | null;
}

/* A list of `extensions` the API takes, or a throw that says how to write one. */
function assertFileExtensions(call: string, extensions: unknown): void {
    const problem = fileExtensionsProblem(call, extensions);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

function callScope(): CallScope {
    const endpointId = currentEndpointId();

    return { endpointId, link: machineTransport(endpointId), projectId: useProject.getState().current?.projectId ?? null };
}

// The transport, not the id, says which machine: a row that learns its daemon id keeps its transport under the new name.
function assertScope(scope: CallScope): void {
    if (machineTransport(currentEndpointId()) !== scope.link || (useProject.getState().current?.projectId ?? null) !== scope.projectId) {
        throw new Refused('unavailable', 'The window moved to another machine or project during this call');
    }
}

function currentProjectId(): string {
    const projectId = useProject.getState().current?.projectId;

    if (projectId === undefined) {
        throw new Refused('no-project', 'This needs an open project');
    }

    return projectId;
}

function projectFolder(): string {
    const folder = useProject.getState().current?.folder;

    if (folder === undefined) {
        throw new Refused('no-project', 'This needs a project with a folder');
    }

    return folder;
}

/* A file request stays inside the project folder, whatever an extension asks for. */
function inProject(path: string): string {
    const full = extensionProjectPath(projectFolder(), path);

    if (full === null) {
        throw new Refused('outside-project', `${path} is outside the project folder`);
    }

    return full;
}

/* The same for a read, where the machine also holds the real path, past any symlink, to the real project folder. */
function readInProject(path: string): { path: string; within: string } {
    return { path: inProject(path), within: projectFolder() };
}

/*
 * `within` is an optional field a machine from before it leaves out without a word, so a symlink would lead there out
 * of the project. It came in the release that brought the extension API, which is what says a machine holds to it.
 */
function assertBoundedFiles(link: Transport): void {
    if (!machineAnswers(link.connection, 'extension.call')) {
        throw new Refused('unavailable', 'This machine cannot keep a file request inside the project folder');
    }
}

/*
 * The folder a `git.*` call runs in, which the machine holds by its real path to the real project folder, so a symlink
 * in the project cannot lead to another repository. `within` came with `extension.fileCheck`; a machine before it would
 * leave it out without a word.
 */
function inRepository(link: Transport, repository: string | undefined): { cwd: string; within: string } {
    if (!machineAnswers(link.connection, 'extension.fileCheck')) {
        throw new Refused('unavailable', 'This machine cannot keep a git call inside the project folder');
    }

    return { cwd: inProject(repository ?? '.'), within: projectFolder() };
}

/* What a call answers, or `cancelled` once its signal aborts; the work itself stops at its next step. */
function untilAborted<Value>(signal: AbortSignal | undefined, work: () => Promise<Value>): Promise<Value> {
    if (signal === undefined) {
        return work();
    }

    return new Promise((resolve, reject) => {
        const stop = (): void => reject(new Refused('cancelled', RUN_STOPPED));

        if (signal.aborted) {
            stop();

            return;
        }

        signal.addEventListener('abort', stop, { once: true });
        void work()
            .then(resolve, reject)
            .finally(() => signal.removeEventListener('abort', stop));
    });
}

/*
 * Byte uploads of this window that run at once, across its extensions; the rest wait their turn. A machine keeps four
 * uploads and 64 MiB of bytes per client and pushes out the oldest past that, so two of at most 32 MiB never push out one
 * another, however large a batch an extension starts.
 */
const BYTE_UPLOADS_AT_ONCE = 2;
let byteUploadsRunning = 0;
const byteUploadsWaiting: (() => void)[] = [];

async function inTurnOfByteUploads<Value>(run: () => Promise<Value>): Promise<Value> {
    if (byteUploadsRunning < BYTE_UPLOADS_AT_ONCE) {
        byteUploadsRunning += 1;
    } else {
        // The one that ends hands its turn over, so the count stays as it is.
        await new Promise<void>((resolve) => byteUploadsWaiting.push(resolve));
    }

    try {
        return await run();
    } finally {
        const next = byteUploadsWaiting.shift();

        if (next === undefined) {
            byteUploadsRunning -= 1;
        } else {
            next();
        }
    }
}

/* A file past what one read or upload holds is `limit` to an extension, whichever end found it. */
function overLimit(e: unknown): unknown {
    return e instanceof TransportError && e.code === 'too-large' ? new Refused('limit', e.message) : e;
}

/* Every byte of a file inside the project, up to the bound of the API, under the code an extension reads. */
async function readWholeFile(link: Transport, read: { path: string; within: string }, between: () => void): Promise<FileBytes> {
    try {
        return await readFileWithin(link, read, { maxBytes: EXTENSION_FILE_MAX_BYTES, between });
    } catch (e) {
        if (!(e instanceof FileBytesError)) {
            throw e;
        }

        throw new Refused(e.code, e.code === 'limit' ? fileTooLargeMessage(read.path) : e.message);
    }
}

/* The canvas a new node goes on. A view that is no canvas reads a blank store without a view, which saves nothing. */
function canvasInFront(): CanvasState {
    const canvas = focusedCanvas().getState();

    if (canvas.viewId === null) {
        throw new Refused('no-canvas', 'This needs a canvas in front');
    }

    return canvas;
}

function createdNode(nodeId: string | null): { id: string } {
    if (nodeId === null) {
        throw new Refused('no-canvas', 'This needs a canvas in front');
    }

    return { id: nodeId };
}

/*
 * What an agent reads of one node of the project in front, only when it is of this kind: each kind takes its own
 * permission, so a chat's id handed to `terminals.read` reads nothing. The machine skips another kind before it reads;
 * one from before `kind` reads it all the same, which the check here then drops.
 */
async function readNodeText(id: string, nodeId: string, kind: 'terminal' | 'chat'): Promise<string> {
    const { sources } = await extensionRequest(callScope().link, 'extension.contextRead', { id, projectId: currentProjectId(), nodeIds: [nodeId], kind });
    const source = sources[0];

    if (source?.kind !== kind) {
        throw new Refused('not-found', `No ${kind} ${nodeId} in this project`);
    }

    return source.text;
}

/* A chat as `server/` reads it, also one in a view of its own. A machine from before that request only reads one on a canvas. */
async function readChatThread(id: string, chatId: string, since: number | undefined): Promise<PublicClient.ChatThread> {
    const { link } = callScope();

    if (!machineAnswers(link.connection, 'extension.chatRead')) {
        return { text: await readNodeText(id, chatId, 'chat'), seq: 0, whole: true };
    }

    // A machine from before `since` answers the whole thread with neither of the two.
    const { text, seq = 0, whole = true } = await extensionRequest(link, 'extension.chatRead', { id, chatId, ...(since === undefined ? {} : { since }) });

    return { text, seq, whole };
}

function nodeStore(node: { id: string }): CanvasState {
    const store = canvasOfNode(node.id)?.getState();

    if (store === undefined) {
        throw new Refused('not-found', `No node ${node.id} on a canvas of this window`);
    }

    return store;
}

const wordsCache = new Map<string, Promise<ExtensionWords>>();

function wordsOf(extension: LoadedExtension, language: string): Promise<ExtensionWords> {
    const own = extension.words;
    const key = own === undefined ? `${extension.base}${language}` : `${extension.manifest.id}\n${language}`;
    let words = wordsCache.get(key);

    if (words === undefined) {
        const read = (name: string): Promise<ExtensionWords> =>
            own === undefined
                ? fetch(`${extension.base}locales/${name}.json`)
                      .then((answer) => (answer.ok ? (answer.json() as Promise<ExtensionWords>) : {}))
                      .catch(() => ({}))
                : (own[name]?.().then(({ default: loaded }) => loaded as ExtensionWords) ?? Promise.resolve({}));

        words = Promise.all([read('en'), read(language)]).then(([english, spoken]) => wordsOver(english, spoken));
        wordsCache.set(key, words);
    }

    return words;
}

/* Where the words of an extension's settings section live in i18next, which the settings navigation and its search read. */
function wordsNamespaceOf(id: string): string {
    return `extension-${id}`;
}

/*
 * The words of an extension in i18next, in English for the search and in the language in front, again for each language a
 * person picks until the answer stops it.
 */
function followWordsInI18next(extension: LoadedExtension): () => void {
    const namespace = wordsNamespaceOf(extension.manifest.id);
    const load = (language: string): void => {
        void wordsOf(extension, language).then((words) => i18next.addResourceBundle(language, namespace, words, true, true));
    };

    load('en');
    load(i18next.language);
    i18next.on('languageChanged', load);

    return () => {
        i18next.off('languageChanged', load);

        for (const language of Object.keys(i18next.store.data)) {
            i18next.removeResourceBundle(language, namespace);
        }
    };
}

/*
 * The one place that decides whether an extension may stand in the settings navigation with a section of its own: only one
 * Ruimte ships itself. Never the manifest's publisher, which anyone can write; a store that proves an extension is Ruimte's
 * own could widen this later.
 */
function grantsSettingsSection(extension: LoadedExtension): boolean {
    return extension.builtIn === true;
}

const ARRANGE_GAP = 40;
const NEW_NODE_SIZE = { width: 420, height: 300 };

function hasPermission(extension: LoadedExtension, permission: string): boolean {
    return hasExtensionPermission(extension.manifest.permissions, permission);
}

/* A hook has no Result to answer, so a missing permission fails the surface that draws it. */
function hookPermission(extension: LoadedExtension, hook: 'useAgents' | 'useAgent' | 'useSubagents' | 'useUsageLimits' | 'useChat' | 'Chat'): void {
    const permission = extensionCallPermission(hook);

    if (permission !== null && !hasPermission(extension, permission)) {
        throw new Error(missingPermissionMessage(extension.manifest.name, permission));
    }
}

/*
 * Why an extension hears nothing of an event, or null when it may follow it. As the machine does for `server/`, one without
 * the permission is told nothing and the reason goes to its log, so a module that follows it still loads.
 */
function eventRefusal(extension: LoadedExtension, event: string): string | null {
    const permission = extensionClientEventPermission(event);

    return permission === null || hasPermission(extension, permission) ? null : missingPermissionMessage(extension.manifest.name, permission);
}

/* What an extension reads of the nodes in a value: their agent only with `agents.status`. */
function readableBy<Value>(extension: LoadedExtension, value: Value): Value {
    return hasPermission(extension, 'agents.status') ? value : withoutAgents(value);
}

type Settle = <Value>(what: string, run: () => Value | Promise<Value>) => Promise<ExtensionResult<Value>>;

interface KeptServer {
    methods: unknown;
    subscribe(listener: () => void): () => void;
    version(): number;
    /* Drops every kept answer, so each surface that read one asks again. */
    reloadAll(): void;
    stop(): void;
}

function callServer(
    extension: LoadedExtension,
    transport: Pick<Transport, 'request' | 'connection'>,
    settle: Settle,
    method: string,
    args: unknown[]
): Promise<ExtensionResult<unknown>> {
    return settle(`server ${method}`, async () => {
        const { id } = extension.manifest;

        return (await extensionRequest(await serverLinkOf(id, transport), 'extension.call', { id, method, args })).result;
    });
}

/* Without a machine of its own, the app runs the `server/` of what its quiet machine holds there, and the rest on the machine in front. */
async function serverLinkOf<Link extends Pick<Transport, 'request' | 'connection'>>(id: string, transport: Link): Promise<Link | Transport> {
    return (useInstalledExtensions.getState().onHost?.includes(id) === true ? await hostLink() : null) ?? transport;
}

/*
 * What `emit` of `server/` says, heard on the machine its calls go to, so an event comes from the `server/` a call just
 * changed. A link to the quiet machine that does not open is logged, and nothing is heard until the next follow.
 */
function onServerMessages(id: string, transport: Transport, listener: (name: string, payload: unknown) => void): () => void {
    const follow = (link: Transport): (() => void) =>
        link.on('extension.message', (message) => {
            if (message.id === id) {
                listener(message.name, message.payload);
            }
        });

    // At once where no quiet machine holds it, so nothing said right after the call is missed.
    if (useInstalledExtensions.getState().onHost?.includes(id) !== true) {
        return follow(transport);
    }

    let stopped = false;
    let stopListening = (): void => undefined;

    void orNull('extension server events', serverLinkOf(id, transport)).then((link) => {
        if (!stopped && link !== null) {
            stopListening = follow(link);
        }
    });

    return () => {
        stopped = true;
        stopListening();
    };
}

/*
 * The `.use()` of a server method suspends, so its answers are kept by what was asked. `reload` drops one, and the link
 * coming back drops them all, a failure too, so every surface that read one asks again.
 */
function serverClient(
    extension: LoadedExtension,
    transport: Pick<Transport, 'request' | 'connection' | 'status' | 'subscribeStatus'>,
    settle: Settle
): KeptServer {
    const cache = new Map<string, Promise<ExtensionResult<unknown>>>();
    const listeners = new Set<() => void>();
    let version = 0;
    const call = (method: string, args: unknown[]): Promise<ExtensionResult<unknown>> => callServer(extension, transport, settle, method, args);
    const dropped = (): void => {
        version += 1;

        for (const listener of listeners) {
            listener();
        }
    };
    let open = transport.status === 'open';
    const stop = transport.subscribeStatus((status) => {
        const reopened = status === 'open' && !open;

        open = status === 'open';

        if (reopened && cache.size > 0) {
            cache.clear();
            dropped();
        }
    });
    const methods = new Proxy(
        {},
        {
            get(_target, method) {
                if (typeof method !== 'string') {
                    return undefined;
                }

                return Object.assign((...args: unknown[]) => call(method, args), {
                    use(...args: unknown[]) {
                        const key = JSON.stringify([method, args]);
                        let pending = cache.get(key);

                        if (pending === undefined) {
                            pending = call(method, args);
                            cache.set(key, pending);
                        }

                        return use(pending);
                    },
                    reload(...args: unknown[]) {
                        if (cache.delete(JSON.stringify([method, args]))) {
                            dropped();
                        }
                    }
                });
            }
        }
    );

    return {
        methods,
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        version: () => version,
        // Every surface with the same `reloadOn` hears the event, and only the first finds something to drop.
        reloadAll() {
            if (cache.size > 0) {
                cache.clear();
                dropped();
            }
        },
        stop
    };
}

/* `live` says whether the load this API belongs to is still in place; once it is not, what the extension adds is let go at once. */
export function clientApiFor(extension: LoadedExtension, live: () => boolean = () => true) {
    const { id } = extension.manifest;
    const servers = new WeakMap<object, KeptServer>();
    const reportFailure = (what: string) => (text: string) => {
        if (extension.dev === true) {
            sendDevLog(id, 'error', [`${what}: ${text}`]);
        }
    };
    /*
     * Why a call came back without its answer, under the code an extension reads. A refusal is no throw, so the terminal
     * of `extension dev` is where a person still sees it. An argument of the wrong shape is the one thing that throws.
     */
    // A value the extension stored that was not kept, which a person would otherwise only miss after a reload.
    const storageFailed = (text: string): void => {
        reportFailure('useStorage')(text);
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:extensions.storageFailed', { name: extension.manifest.name }), description: text });
    };
    const refusalOf = (what: string, e: unknown): ExtensionRefusal => {
        if (e instanceof TypeError) {
            throw e;
        }

        if (e instanceof TransportError && isArgumentErrorCode(e.code)) {
            throw new TypeError(`${what}: ${e.message}`);
        }

        const error =
            e instanceof Refused
                ? { code: e.code, message: e.message }
                : e instanceof TransportError
                  ? { code: extensionErrorCodeOf(e.code), message: e.message }
                  : { code: 'failed' as const, message: e instanceof Error ? e.message : String(e) };

        reportFailure(what)(`${error.code}: ${error.message}`);

        return { ok: false, error };
    };
    const permit = (permission: string): void => {
        if (!hasPermission(extension, permission)) {
            throw new Refused('permission-denied', missingPermissionMessage(extension.manifest.name, permission));
        }
    };
    /* Where a path really leads, judged on the machine as a read is, without reading it. */
    const checkOnMachine = async (link: Transport, path: string): Promise<{ full: string; kind: 'file' | 'directory' | 'missing' }> => {
        const full = inProject(path);
        const { kind } = await extensionRequest(link, 'extension.fileCheck', { id, projectId: currentProjectId(), path: full });

        return { full, kind };
    };
    /*
     * A path for an `fs.*` request of bytes, which knows of no extension and so leaves a design under `.ruimte` open: judged
     * by the rules of the API first. A machine that answers the check answers those requests too.
     */
    const readOnMachine = async (link: Transport, path: string): Promise<{ path: string; within: string }> => {
        const within = projectFolder();

        return { path: (await checkOnMachine(link, path)).full, within };
    };
    /*
     * What a `<FileDocument>` reads in a surface: a file of the project under `files.read`, on the machine and in the
     * project in front, failing under the code an extension reads.
     */
    const readDocumentFile: DocumentFileReader = async (path) => {
        try {
            permit('files.read');

            const scope = callScope();
            const read = await readOnMachine(scope.link, path);
            const { bytes, mime } = await readFileWithin(scope.link, read, { maxBytes: EXTENSION_FILE_MAX_BYTES, between: () => assertScope(scope) });

            return { bytes, mime };
        } catch (e) {
            throw e instanceof Refused ? new RenderError(e.code, e.message) : e;
        }
    };
    // A call is named by its path in the API, which `EXTENSION_CLIENT_PERMISSIONS` gives the permission of, asked first.
    const permitCall = (what: string): void => {
        const permission = extensionCallPermission(what);

        if (permission !== null) {
            permit(permission);
        }
    };
    const proposedAllowed = extension.dev === true || extension.builtIn === true;
    // A point registers at the top of the module, where a Result has nobody to read it, so one it may not register throws.
    const mayProvide = (define: string, provided: string): void => {
        const permission = extensionPointOf('client', define)?.point.permission;

        if (permission !== undefined && !hasPermission(extension, permission)) {
            throw new Error(missingPermissionMessage(extension.manifest.name, permission));
        }

        const refused = extensionPointRefusal(extension.manifest, 'client', define, provided, proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }
    };
    // A callback of a load that was taken down or replaced reads, writes and changes nothing any more.
    const withdrawn = (): Refused => new Refused('unavailable', `${extension.manifest.name} was turned off or replaced`);
    const assertLive = (): void => {
        if (!live()) {
            throw withdrawn();
        }
    };
    const whileLive =
        <Args extends unknown[]>(run: (...args: Args) => void) =>
        (...args: Args): void => {
            if (live()) {
                run(...args);
            }
        };
    const ask = (request: Parameters<typeof askHost>[0]): ReturnType<typeof askHost> => (live() ? askHost(request) : Promise.resolve(null));
    const attempt = <Value,>(what: string, run: () => Value): ExtensionResult<Value> => {
        try {
            assertLive();
            permitCall(what);

            return { ok: true, value: run() };
        } catch (e) {
            return refusalOf(what, e);
        }
    };
    const settle: Settle = async (what, run) => {
        try {
            assertLive();
            permitCall(what);

            const value = await run();

            // Its answer reaches no code of a load that went meanwhile.
            assertLive();

            return { ok: true, value };
        } catch (e) {
            return refusalOf(what, e);
        }
    };
    /*
     * A target drawn on the stage of this window, on the machine and project the call began on, or painted by its kind,
     * and taken as one document of `format` that `delivery` hands on. What the target and its kind read is asked first,
     * every part of it before anything is drawn. Every step up to `deliver` is refused once the window shows another
     * project or the extension went; `deliver` gets the same check for what comes after it.
     */
    const exportTarget = async <Props,>(
        call: 'render' | 'print',
        target: PublicRenderTarget<Props>,
        options: PublicPrintOptions & { width?: number; scale?: number; signal?: AbortSignal },
        format: string,
        delivery: (between: () => void) => Delivery
    ): Promise<Uint8Array> => {
        for (const permission of renderPermissions(target)) {
            permit(permission);
        }

        const scope = callScope();
        const subject = 'node' in target || 'nodes' in target || 'view' in target ? renderedSubject(target) : null;
        const kind = subject === null ? null : subjectKind(subject);

        for (const permission of (kind === null ? null : renderKindPermissions(kind)) ?? []) {
            permit(permission);
        }

        // A canvas reads what each of its nodes reads, so one node the extension may not read fails it whole.
        for (const permission of subject === null || subject.from === 'node' || kind !== 'canvas'
            ? []
            : renderMemberPermissions(subject.nodes.map((node) => node.kind))) {
            permit(permission);
        }

        const unavailable = renderUnavailable(kind, format);

        if (unavailable !== null) {
            throw new Refused('unavailable', call === 'print' && kind !== null ? `A ${kind} cannot be printed` : unavailable);
        }

        const known = format as ExtensionRenderFormat;
        const folder = useProject.getState().current?.folder ?? null;
        const between = (): void => {
            if (options.signal?.aborted === true) {
                throw new Refused('cancelled', RUN_STOPPED);
            }

            assertScope(scope);
            assertLive();
        };
        const { deliver, assertDelivers } = delivery(between);
        const common = {
            within: folder ?? '',
            // The stage reads over `fs.*`, which knows of no extension, for a component, a node and every picture alike.
            judge: async (path: string) => {
                try {
                    await checkOnMachine(scope.link, path);
                } catch (e) {
                    throw e instanceof Refused ? new RenderError(e.code, e.message) : e;
                }
            },
            link: scope.link,
            theme: options.theme ?? useUiTheme.getState().resolved,
            page: options.page ?? {},
            privatePaths: folder === null ? [] : [folder],
            between,
            deliver,
            ...(options.css === undefined ? {} : { css: options.css })
        };

        try {
            if (subject !== null && kind !== null) {
                const exporter = exportKindRegistry.find(kind);

                if (exporter === undefined || scope.projectId === null) {
                    throw new Refused('unavailable', `A ${kind} cannot be rendered in this window`);
                }

                // A kind that paints this format itself needs no delivery of a document; `renderUnavailable` gave svg to no other.
                if (known !== 'svg' && (typeof exporter.onStage === 'function' ? exporter.onStage(known) : exporter.onStage)) {
                    assertDelivers(known);
                }

                const stored = kind === 'file' ? filePathOf(subject) : null;
                const path = stored === null || folder === null ? null : resolveStoredPath(folder, stored);

                if (path !== null) {
                    warnUnsaved(extension, scope.endpointId, path);
                }

                const bytes = await exporter.export({
                    ...common,
                    subject,
                    format: known,
                    scale: options.scale ?? RENDER_DEFAULT_SCALE,
                    projectId: scope.projectId,
                    endpointId: scope.endpointId,
                    ...(options.width === undefined ? {} : { width: options.width }),
                    ...(options.title === undefined ? {} : { title: options.title })
                });

                return renderedWithinLimit(known === 'svg' ? await withFonts(bytes) : bytes);
            }

            // Only a drawing or a diagram renders to SVG, which `renderUnavailable` already refused.
            if (known === 'svg') {
                throw new Refused('unavailable', 'This target cannot be rendered to svg');
            }

            assertDelivers(known);

            let staged: RenderTarget;

            if ('file' in target) {
                const read = await readOnMachine(scope.link, target.file);

                between();
                warnUnsaved(extension, scope.endpointId, read.path);
                staged = { kind: 'file', path: read.path };
            } else if ('component' in target) {
                staged = renderedComponent(extension, target.component, target.props);
            } else if ('html' in target) {
                staged = { kind: 'html', html: target.html };
            } else {
                throw new Refused('unavailable', 'This target cannot be rendered');
            }

            const title = options.title ?? ('file' in target ? basenameOf(target.file) : undefined);

            return renderedWithinLimit(
                await renderExport({
                    ...common,
                    target: staged,
                    format: known,
                    ...(known === 'png' ? { image: { width: options.width ?? RENDER_IMAGE_WIDTH, scale: options.scale ?? RENDER_DEFAULT_SCALE } } : {}),
                    ...(title === undefined ? {} : { title })
                })
            );
        } catch (e) {
            throw e instanceof RenderError ? new Refused(e.code, e.message) : e;
        }
    };
    const machineActions = <Name extends ExtensionActionName>(names: readonly Name[]): MachineCalls<Name> =>
        Object.fromEntries(
            names.map((action) => [
                action.slice(action.indexOf('.') + 1),
                (input: object = {}) =>
                    // The machine checks the permission too; this one only saves the trip.
                    settle(extensionActionCall(action), async () => {
                        const { output } = await extensionRequest(callScope().link, 'extension.action', {
                            id,
                            projectId: currentProjectId(),
                            action,
                            input: extensionActionInputToWire(action, input)
                        });
                        const gap = extensionActionOutputGap(action, output);

                        if (gap !== null) {
                            throw new Refused('unavailable', gap);
                        }

                        return extensionActionOutputOf(action, output);
                    })
            ])
        ) as MachineCalls<Name>;
    /* A slot names its icon by a word; what a host draws is the icon itself. A proposed slot throws as a point does. */
    const slotsOf = (slots: PublicSlots): SlotEntry['slots'] => {
        const refused = proposedSlotRefusal(extension.manifest, slots, proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }

        return Object.fromEntries(
            Object.entries(slots).map(([place, slot]) => [
                place,
                slot === true
                    ? true
                    : (context: object) => {
                          const answer = (slot as (context: object) => boolean | { icon?: string })(readableBy(extension, context));

                          return typeof answer === 'object' && answer.icon !== undefined ? { ...answer, icon: iconOf(answer.icon, extension) } : answer;
                      }
            ])
        ) as SlotEntry['slots'];
    };
    const useServerEvent = <Payload,>(name: string, listener: (payload: Payload) => void): void => {
        const extensionNow = useExtension();
        const { transport } = useFocusedMachine();
        // A listener written inline is another one each draw, so it is read when the event comes rather than followed anew.
        const heard = useEffectEvent((payload: unknown): void => {
            // What `emit` was given in `server/`, which only the extension knows the shape of.
            listener(payload as Payload);
        });

        useEffect(
            () =>
                onServerMessages(extensionNow.manifest.id, transport, (said, payload) => {
                    if (said === name) {
                        heard(payload);
                    }
                }),
            [extensionNow, transport, name]
        );
    };
    const hold = (dispose: () => void): void => {
        if (live()) {
            extension.disposers.push(dispose);
        } else {
            dispose();
        }
    };
    /* Follows the machine in front with `on`, which answers how to stop, until the answer is called or the extension goes. */
    const followMachineInFront = (on: (link: Transport) => () => void): (() => void) => {
        let link: Transport | null = null;
        let stopListening = (): void => undefined;
        const follow = (): void => {
            const next = machineTransport(currentEndpointId());

            if (next === link) {
                return;
            }

            stopListening();
            link = next;
            stopListening = on(next);
        };

        follow();

        // `useWindow` names the machine of the workspace on screen, and `useEndpoints` the one of the start screen.
        const stopWindow = useWindow.subscribe(follow);
        const stopEndpoints = useEndpoints.subscribe(follow);
        const stop = (): void => {
            stopWindow();
            stopEndpoints();
            stopListening();
        };

        hold(stop);

        return stop;
    };
    // Each machine runs `server/` of its own, so only the one in front is heard, as `useServerEvent` hears it.
    const onServerEvent = <Payload,>(name: string, listener: (payload: Payload) => void): (() => void) =>
        followMachineInFront((link) =>
            onServerMessages(id, link, (said, payload) => {
                if (said !== name || !live()) {
                    return;
                }

                try {
                    listener(payload as Payload);
                } catch (e) {
                    reportFailure(`onServerEvent ${name}`)(e instanceof Error ? e.message : String(e));
                }
            })
        );
    /*
     * A key the machine in front keeps: `machine` as `server/` reads it with `storage.machine`, `project` under the
     * project in front when it is called, each as `useStorage` keeps it in that scope. `watch` follows the machine and the
     * project in front.
     */
    const machineStore = (scope: 'machine' | 'project') => {
        const prefix = (): string => (scope === 'project' ? `project:${currentProjectId()}:` : '');

        return {
            get: <Value,>(key: string) =>
                settle(`storage.${scope}.get`, async () => {
                    const { value } = await extensionRequest(callScope().link, 'extension.storageGet', { id, key: `${prefix()}${key}` });

                    return value as Value | undefined;
                }),
            set: <Value,>(key: string, value: Value) =>
                settle(`storage.${scope}.set`, async () => {
                    await extensionRequest(callScope().link, 'extension.storageSet', { id, key: `${prefix()}${key}`, value: value as PublicClient.Json });
                }),
            // A key set to nothing is gone, as `useStorage` drops one set to undefined.
            delete: (key: string) =>
                settle(`storage.${scope}.delete`, async () => {
                    await extensionRequest(callScope().link, 'extension.storageSet', { id, key: `${prefix()}${key}` });
                }),
            watch: (key: string, listener: () => void): (() => void) =>
                followMachineInFront((link) =>
                    link.on('extension.storageChanged', (change) => {
                        const projectId = useProject.getState().current?.projectId;
                        const kept = scope === 'project' ? (projectId === undefined ? null : `project:${projectId}:${key}`) : key;

                        if (change.id === id && change.key === kept) {
                            whileLive(listener)();
                        }
                    })
                )
        };
    };
    // The toasts this load was handed, so `saveFile` turns no toast of another extension or an earlier load into a save.
    const busyToasts = new WeakMap<PublicClient.BusyToast, OpenBusyToast>();
    // Where `useStorage` keeps a key on this computer, which `storage` reads and writes too.
    const computerKey = (key: string): string => `ruimte.extension.${id}.${key}`;
    const add = <Kind extends Parameters<typeof contribute>[0]>(kind: Kind, item: Parameters<typeof contribute<Kind>>[1]): (() => void) => {
        if (!live()) {
            return () => undefined;
        }

        const dispose = contribute(kind, item);

        extension.disposers.push(dispose);

        return dispose;
    };

    return {
        definePanel<Params>(panel: { id: string; title: string; icon?: string; minWidth?: number } & Surface<{ params: Params }>) {
            assertLazy(panel, `definePanel ${panel.id}`);

            const kind = `extension:${id}/${panel.id}` as const;
            const Body = surfaceOf(extension, panel) as ComponentType<{ params: Params | undefined }>;
            let title = panel.title;
            let badge: string | null = null;
            // A panel's label is read when it draws, so a change has to make the rail draw again.
            const relabel = (): void => useContributions.setState(({ panels }) => ({ panels: [...panels] }));

            add('panels', {
                kind,
                icon: iconOf(panel.icon, extension),
                minWidth: panel.minWidth ?? 280,
                toolbar: true,
                group: 'extensions',
                label: () => (badge === null ? title : `${title} (${badge})`),
                badge: () => badge,
                component: function ExtensionPanel() {
                    const params = usePanelParams((state) => state.params[kind]) as Params | undefined;

                    return createElement(Body, { params });
                }
            });

            return {
                open: whileLive((params?: Params) => {
                    usePanelParams.setState(({ params: all }) => ({ params: { ...all, [kind]: params } }));
                    useUi.getState().setPanel({ open: true, kind });
                }),
                close: whileLive(() => useUi.getState().setPanel({ open: false })),
                setBadge: whileLive((text: string | null) => {
                    badge = text;
                    relabel();
                }),
                setTitle: whileLive((next: string) => {
                    title = next;
                    relabel();
                })
            };
        },
        defineSidebarCard(card: { id: string; title: string; component: LazyComponent }) {
            assertLazy(card, `defineSidebarCard ${card.id}`);
            add('sidebarCards', { id: `${id}/${card.id}`, title: card.title, component: surfaceOf(extension, card) as ComponentType });
        },
        defineView<Params>(view: { id: string; title: string; icon?: string } & Surface<{ params: Params }>) {
            assertLazy(view, `defineView ${view.id}`);

            const open = whileLive((params?: Params) => {
                useDocument.getState().addExtensionView(view.title, id, view.id, params);
            });

            add('extensionViews', {
                id: `${id}/${view.id}`,
                title: view.title,
                icon: iconOf(view.icon, extension),
                component: surfaceOf(extension, view) as ComponentType<{ params: unknown }>,
                open: () => open()
            });
            add('commands', {
                id: `extension:${id}/view/${view.id}`,
                // Read when the palette builds its rows, which it does again after a language change.
                get title() {
                    return i18next.t('shell:extensions.newView', { name: view.title });
                },
                run: open
            });

            return { open };
        },
        defineNode<Data>(
            node: {
                id: string;
                title: string;
                icon?: string;
                size?: { width: number; height: number };
                initialData?: Data;
                dataVersion?: number;
                migrate?: (stored: PublicClient.Json, from: number) => Data;
                addFrom?: PublicSlots;
            } & Surface
        ) {
            assertLazy(node, `defineNode ${node.id}`);

            const { migrate, dataVersion } = node;
            const surface: Surface =
                'component' in node && migrate !== undefined && dataVersion !== undefined
                    ? { component: migratedNode(node.component, dataVersion, migrate as (stored: unknown, from: number) => unknown) }
                    : node;
            const size = node.size ?? NEW_NODE_SIZE;
            const initialData = node.initialData ?? {};

            add('extensionNodes', {
                id: `${id}/${node.id}`,
                title: node.title,
                icon: iconOf(node.icon, extension),
                component: surfaceOf(extension, surface) as ComponentType<ExtensionSurfaceProps>,
                size,
                initialData,
                ...(dataVersion === undefined ? {} : { dataVersion })
            });
            // Adding is an action like any other, so an extension chooses where it shows; by default where a person adds nodes.
            add('slotEntries', {
                id: `${id}/node/${node.id}`,
                kind: 'action',
                title: node.title,
                addsNode: true,
                icon: iconOf(node.icon, extension),
                slots: slotsOf(node.addFrom ?? { canvasMenu: true, commandPalette: true }),
                run: (context) => {
                    focusedCanvas()
                        .getState()
                        .addExtensionNode(id, node.id, node.title, size, initialData, node.dataVersion, (context as { at?: { x: number; y: number } }).at);
                }
            });
        },
        defineCanvasOverlay(overlay: { id: string; component: LazyComponent | LazyComponent<NodeLayerProps>; space?: 'screen' | 'canvas' | 'node' }) {
            assertLazy(overlay, `defineCanvasOverlay ${overlay.id}`);

            // The props are those of its space, which the canvas hands it: `node` for a node's layer, none otherwise.
            const Body = surfaceOf(extension, overlay as Surface<object>) as ComponentType;
            const space = overlay.space ?? 'screen';

            if (space !== 'screen' && space !== 'canvas' && space !== 'node') {
                throw new TypeError(`defineCanvasOverlay ${overlay.id}: space is screen, canvas or node`);
            }

            // The canvas draws the wrapper of each node, at that node's z-index (`NodeLayers`).
            if (space === 'node') {
                add('canvasLayers', { id: `${id}/${overlay.id}`, place: 'node', component: Body as ComponentType<NodeLayerProps> });

                return;
            }

            add('canvasLayers', {
                id: `${id}/${overlay.id}`,
                place: space,
                component:
                    space === 'screen'
                        ? (Body as ComponentType<{ z: number }>)
                        : // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
                          ({ z }: { z: number }) => (
                              // In the canvas's own coordinates, over every node, letting every press through but what it takes.
                              <div className="pointer-events-none absolute top-0 left-0" style={{ zIndex: z }}>
                                  <Body />
                              </div>
                          )
            });
        },
        defineFileViewer(viewer: {
            id: string;
            title: string;
            extensions: string[];
            component: LazyComponent<{ file: PublicClient.FileInfo & { text: string | null } }>;
        }) {
            assertLazy(viewer, `defineFileViewer ${viewer.id}`);
            assertFileExtensions(`defineFileViewer ${viewer.id}`, viewer.extensions);
            add('fileViewers', {
                id: `${id}/${viewer.id}`,
                title: viewer.title,
                extensions: viewer.extensions.map((name) => name.toLowerCase()),
                // Read again on the machine as a read of the extension is, so a viewer sees no file outside the project, `.git` or `.ruimte`.
                readText: (path: string) =>
                    orNull(
                        'extension.fileView',
                        (async () => (await extensionRequest(callScope().link, 'extension.fileView', { id, projectId: currentProjectId(), path })).text)()
                    ),
                component: surfaceOf(extension, viewer) as ComponentType<{ file: { path: string; name: string; extension: string; text: string | null } }>
            });
        },
        defineMarkdownBlock(block: { language: string; component: LazyComponent<{ source: string }> }) {
            assertLazy(block, `defineMarkdownBlock ${block.language}`);
            add('markdownBlocks', {
                id: `${id}/${block.language}`,
                language: block.language,
                component: surfaceOf(extension, block) as ComponentType<{ source: string }>
            });
        },
        defineOverlay<Params, Result>(overlay: {
            id: string;
            title: string;
            size?: 'sm';
            component: LazyComponent<{ params: Params; close: (result?: Result) => void }>;
        }) {
            assertLazy(overlay, `defineOverlay ${overlay.id}`);

            const component = surfaceOf(extension, overlay) as unknown as OpenOverlay['component'];
            const closers = new Set<(result?: unknown) => void>();

            hold(() => closers.forEach((close) => close()));

            return {
                open(params: Params): Promise<Result | null> {
                    if (!live()) {
                        return Promise.resolve(null);
                    }

                    const { result, close } = openOverlay({ title: overlay.title, size: overlay.size, component, params });

                    closers.add(close);

                    return result.finally(() => closers.delete(close)) as Promise<Result | null>;
                },
                close: () => closers.forEach((close) => close())
            };
        },
        defineToolResult(result: { id: string; tools: string[]; component: LazyComponent<{ call: PublicClient.ToolCall }> }) {
            assertLazy(result, `defineToolResult ${result.id}`);
            add('toolResults', {
                id: `${id}/${result.id}`,
                tools: result.tools,
                component: surfaceOf(extension, result) as ComponentType<{ call: { name: string; input: unknown; output: string | null; state: string } }>
            });
        },
        definePaletteSource(source: {
            id: string;
            title: string;
            search: (query: string) => Promise<readonly { id: string; title: string; detail?: string; run: () => void }[]>;
        }) {
            add('paletteSources', { id: `${id}/${source.id}`, title: source.title, search: source.search, onFailure: reportFailure(source.id) });
        },
        defineDiffViewer(viewer: { id: string; title: string; extensions: string[]; component: LazyComponent<{ file: PublicClient.FileInfo; diff: string }> }) {
            assertLazy(viewer, `defineDiffViewer ${viewer.id}`);
            assertFileExtensions(`defineDiffViewer ${viewer.id}`, viewer.extensions);
            add('diffViewers', {
                id: `${id}/${viewer.id}`,
                title: viewer.title,
                extensions: viewer.extensions.map((name) => name.toLowerCase()),
                component: surfaceOf(extension, viewer) as ComponentType<{ file: { path: string; name: string; extension: string }; diff: string }>
            });
        },
        defineLanguage(language: { id: string; name: string; extensions: string[]; filenames?: string[]; grammar: string }) {
            mayProvide('defineLanguage', language.id);

            const problem = languageProblem(language);

            if (problem !== null) {
                throw new TypeError(problem);
            }

            add('languages', {
                id: `${id}/${language.id}`,
                language: language.id,
                name: language.name,
                extensions: language.extensions,
                filenames: language.filenames ?? []
            });
            hold(registerGrammar(language.id, () => fetchGrammar(`${extension.base}${language.grammar}`), reportFailure(`defineLanguage ${language.id}`)));
        },
        defineEditorDecoration(decoration: {
            id: string;
            provide: (file: PublicClient.FileInfo) => PublicClient.EditorDecoration[] | Promise<PublicClient.EditorDecoration[]>;
        }) {
            mayProvide('defineEditorDecoration', decoration.id);

            const listeners = new Set<() => void>();

            add('editorDecorations', {
                id: `${id}/${decoration.id}`,
                // Only the file goes to the extension, and only marks of the fixed set come back.
                provide: async (file) => (live() ? editorDecorationsOf(await decoration.provide({ ...file })) : []),
                onRefresh(listener) {
                    listeners.add(listener);

                    return () => {
                        listeners.delete(listener);
                    };
                },
                onFailure: reportFailure(`defineEditorDecoration ${decoration.id}`)
            });

            return {
                refresh: whileLive(() => {
                    for (const listener of [...listeners]) {
                        listener();
                    }
                })
            };
        },
        defineFileIcon(icon: { extensions: string[]; path: string }) {
            assertFileExtensions('defineFileIcon', icon.extensions);
            hold(addFileIcons(`${extension.base}${icon.path}`, icon.extensions));
        },
        defineVoiceAction<Input extends object>(action: {
            id: string;
            description: string;
            parameters?: object;
            run: (input: Input) => string | Promise<string>;
        }) {
            add('voiceActions', {
                id: `${id}/${action.id}`,
                description: action.description,
                parameters: action.parameters ?? { type: 'object', properties: {} },
                // Filled by the model after `parameters`, the shape the extension typed `Input` by.
                run: async (input) => action.run(input as Input)
            });
        },
        defineTemplate(template: {
            id: string;
            title: string;
            icon?: string;
            create: (context: PublicClient.BaseContext & { at: { x: number; y: number } }) => void | Promise<void>;
        }) {
            add('slotEntries', {
                id: `${id}/template/${template.id}`,
                kind: 'action',
                addsNode: true,
                title: template.title,
                ...(template.icon === undefined ? {} : { icon: iconOf(template.icon, extension) }),
                slots: { canvasMenu: true },
                // The canvas menu tells a template where it was opened.
                run: template.create as (context: object) => void | Promise<void>,
                onFailure: reportFailure(template.id)
            });
        },
        defineCommand(command: { id: string; title: string; run: () => void | Promise<void> }) {
            add('commands', { id: `extension:${id}/${command.id}`, title: command.title, run: command.run, onFailure: reportFailure(command.id) });
        },
        defineExtensionSettings(
            settings:
                | { component: LazyComponent; keywords?: string[]; section?: PublicClient.SettingsSection }
                | { fields: SettingField[] }
                | { groups: SettingGroup[] }
                | { tabs: PublicClient.SettingsTab[] }
        ) {
            if ('tabs' in settings) {
                const problem = settingsTabsProblem(settings.tabs);

                if (problem !== null) {
                    throw new TypeError(`defineExtensionSettings ${id}: ${problem}`);
                }

                const tabs = settings.tabs.map((tab) => {
                    if ('component' in tab) {
                        assertLazy(tab, `defineExtensionSettings ${id}, tab ${tab.id}`);

                        return { id: tab.id, label: tab.label, groups: [], component: surfaceOf(extension, tab) as ComponentType };
                    }

                    return { id: tab.id, label: tab.label, groups: 'groups' in tab ? tab.groups : [{ fields: tab.fields }], component: null };
                });

                add('extensionSchemas', { id, groups: [], tabs, fields: tabs.flatMap((tab) => tab.groups.flatMap((group) => group.fields)) });

                return;
            }

            if ('fields' in settings || 'groups' in settings) {
                const groups = 'groups' in settings ? settings.groups : [{ fields: settings.fields }];

                add('extensionSchemas', { id, groups, tabs: [], fields: groups.flatMap((group) => group.fields) });

                return;
            }

            assertLazy(settings, `defineExtensionSettings ${id}`);

            const component = surfaceOf(extension, settings) as ComponentType;
            const { section } = settings;

            if (section !== undefined && section.group !== 'workspace' && section.group !== 'ai') {
                throw new TypeError(`defineExtensionSettings ${id}: a section stands in the group workspace or ai`);
            }

            if (section !== undefined && grantsSettingsSection(extension)) {
                const words = wordsNamespaceOf(id);

                hold(followWordsInI18next(extension));

                add('settingsSections', {
                    id,
                    icon: iconOf(section.icon, extension),
                    group: section.group,
                    ...(section.after === undefined ? {} : { after: section.after }),
                    labelKey: `${words}:${section.label}`,
                    descriptionKey: `${words}:${section.description}`,
                    component,
                    search: (section.search ?? []).map((row) => ({ id: row.id, label: `${words}:${row.label}`, description: `${words}:${row.description}` }))
                });

                return;
            }

            if (section !== undefined) {
                reportFailure('defineExtensionSettings')(
                    'a section of its own in the settings is for the extensions Ruimte ships; this page stays under Extensions'
                );
            }

            add('extensionSettings', { id, component, keywords: settings.keywords ?? [] });
        },
        defineProjectSettings(settings: PublicClient.ProjectSettings) {
            mayProvide('defineProjectSettings', settings.id);

            const groups = 'groups' in settings ? settings.groups : [{ fields: settings.fields }];
            const sectionId = `${id}/${settings.id}`;

            add('projectSettings', {
                id: sectionId,
                extension: id,
                icon: iconOf(settings.icon, extension),
                title: settings.title ?? extension.manifest.name,
                description: settings.description ?? extension.manifest.description ?? '',
                groups,
                fields: groups.flatMap((group) => group.fields),
                component: function ExtensionProjectSettings() {
                    return <ProjectSchemaSettings id={sectionId} />;
                }
            });
        },
        defineAction(action: {
            id: string;
            title: string;
            icon?: string;
            shortcut?: string;
            slots?: PublicSlots;
            run: (context: never) => void | Promise<void>;
        }) {
            if (action.shortcut !== undefined) {
                assertShortcut(action.shortcut);
            }

            const entry: SlotEntry = {
                id: `${id}/${action.id}`,
                kind: 'action',
                title: action.title,
                ...(action.icon === undefined ? {} : { icon: iconOf(action.icon, extension) }),
                ...(action.shortcut === undefined ? {} : { shortcut: action.shortcut }),
                slots: slotsOf(action.slots ?? {}),
                run: (context: object) => action.run(readableBy(extension, context) as never),
                onFailure: reportFailure(action.id)
            };

            add('slotEntries', entry);

            return {
                actionId: entry.id,
                run: (context?: object) => (live() ? runAction(entry, { ...baseContext(), ...context }, 'code') : Promise.resolve()),
                useRunning: () => useActionRuns((state) => state.runs.some((run) => run.actionId === entry.id))
            };
        },
        defineMenu<Place extends PublicClient.SlotName>(menu: {
            id: string;
            title: string;
            icon?: string;
            slots: PublicClient.Slots<Place>;
            items: PublicClient.MenuItem[] | ((context: PublicClient.ContextOf<Place>) => PublicClient.MenuItem[]);
        }) {
            const { items } = menu;

            add('slotEntries', {
                id: `${id}/${menu.id}`,
                kind: 'menu',
                title: menu.title,
                ...(menu.icon === undefined ? {} : { icon: iconOf(menu.icon, extension) }),
                slots: slotsOf(menu.slots as PublicSlots),
                // An item is a handle this host made, a separator or a plain row, whatever the slot.
                items: (typeof items === 'function' ? (context: object) => items(readableBy(extension, context) as never) : items) as SlotEntry['items'],
                onFailure: reportFailure(menu.id)
            });
        },
        defineWidget<Place extends PublicClient.SlotName>(widget: {
            id: string;
            slots: PublicClient.Slots<Place>;
            component: LazyComponent<{ context: PublicClient.ContextOf<Place> }>;
        }) {
            assertLazy(widget, `defineWidget ${widget.id}`);

            const Body = surfaceOf(extension, widget) as ComponentType<{ context: object; nodeId?: string | undefined }>;

            add('slotEntries', {
                id: `${id}/${widget.id}`,
                kind: 'widget',
                title: widget.id,
                slots: slotsOf(widget.slots as PublicSlots),
                component: function ExtensionWidget(props: { context: object; nodeId?: string | undefined }) {
                    return <Body {...props} context={readableBy(extension, props.context)} />;
                },
                onFailure: reportFailure(widget.id)
            });
        },
        useServer<Server>(options: { reloadOn?: readonly string[] } = {}): ServerClient<Server> {
            const extensionNow = useExtension();
            const { transport } = useFocusedMachine();
            const reloadOn = (options.reloadOn ?? []).join('\n');
            // Kept per machine, or `.use()` would ask again on every render and never settle.
            let server = servers.get(transport);

            if (server === undefined) {
                const kept = serverClient(extensionNow, transport, settle);

                server = kept;
                servers.set(transport, kept);
                hold(kept.stop);
            }

            // Drawn again when a kept answer is dropped, so `.use()` asks once more.
            useSyncExternalStore(server.subscribe, server.version);

            const kept = server;

            // Joined into one string, so a list written inline in the component does not follow the event anew on every draw.
            useEffect(() => {
                const names = new Set(reloadOn === '' ? [] : reloadOn.split('\n'));

                if (names.size === 0) {
                    return undefined;
                }

                return onServerMessages(extensionNow.manifest.id, transport, (said) => {
                    if (names.has(said)) {
                        kept.reloadAll();
                    }
                });
            }, [extensionNow, transport, reloadOn, kept]);

            return server.methods as ServerClient<Server>;
        },
        getServer<Server>(): PublicClient.ServerCalls<Server> {
            const methods = new Proxy(
                {},
                {
                    get(_target, method) {
                        if (typeof method !== 'string') {
                            return undefined;
                        }

                        // The machine in front when it is called, not when `getServer` was.
                        return (...args: unknown[]) => callServer(extension, callScope().link, settle, method, args);
                    }
                }
            );

            return methods as PublicClient.ServerCalls<Server>;
        },
        useServerEvent,
        // Only types tell them apart from `useServerEvent` and `onServerEvent`, so they are the same ones.
        serverEvents: <Events extends object>(): PublicClient.ServerEventHooks<Events> => ({ useEvent: useServerEvent, on: onServerEvent }),
        onDispose(listener: () => void | Promise<void>) {
            hold(() => {
                const failed = (e: unknown): void => reportFailure('onDispose')(e instanceof Error ? e.message : String(e));

                try {
                    void Promise.resolve(listener()).catch(failed);
                } catch (e) {
                    failed(e);
                }
            });
        },
        onServerEvent,
        useUsageLimits() {
            hookPermission(useExtension(), 'useUsageLimits');

            const { transport } = useFocusedMachine();
            const [limits, setLimits] = useState<UsageLimitsResult | null>(null);

            useEffect(() => {
                let current = true;

                // Without a machine there are no limits to show until `usage.limitsChanged` brings some.
                void transport.request('usage.limits', {}).then(
                    (next) => {
                        if (current) {
                            setLimits(next);
                        }
                    },
                    () => undefined
                );

                const stop = transport.on('usage.limitsChanged', setLimits);

                return () => {
                    current = false;
                    stop();
                };
            }, [transport]);

            return (limits?.providers ?? []).map((provider) => ({
                provider: provider.kind,
                plan: provider.plan,
                windows: provider.windows.map((window) => ({ label: window.label, used: window.used, resetsAt: window.resetsAt }))
            }));
        },
        useNodeData<Data>(): [Data, (next: Data) => void] {
            const nodeId = useContext(NodeContext);

            if (nodeId === null) {
                throw new Error('useNodeData only works in a node');
            }

            const data = useCanvas((state) => state.nodes[nodeId]?.raw?.data) as Data;
            const store = useCanvasStore();

            return [data, whileLive((next: Data) => store.getState().updateExtensionNode(nodeId, { data: next }))];
        },
        useStorage<Value>(key: string, initial: Value, scope: PublicClient.StorageScope): [Value, (next: Value) => void] {
            if (scope !== 'computer' && scope !== 'project' && scope !== 'machine') {
                throw new TypeError(`useStorage ${key}: scope is computer, project or machine`);
            }

            const extensionNow = useExtension();
            const full = `ruimte.extension.${extensionNow.manifest.id}.${key}`;
            const local = useExtensionStorage(full, initial);
            const { transport, endpointId } = useFocusedMachine();
            const projectId = useProject((state) => state.current?.projectId ?? '');
            const remoteKey = scope === 'computer' ? null : scope === 'project' ? `project:${projectId}:${key}` : key;
            const remote = useMachineStorage(transport, endpointId, extensionNow.manifest.id, remoteKey, initial, storageFailed);
            const writeLocal = (next: Value): void => {
                if (!writeExtensionStorage(full, next)) {
                    storageFailed(`storage ${key}: this computer refused to keep it`);
                }
            };

            return scope === 'computer' ? [local, whileLive(writeLocal)] : [remote[0], whileLive(remote[1])];
        },
        useProject() {
            const projectId = useProject((state) => state.current?.projectId ?? '');
            const name = useProject((state) => state.current?.name ?? '');
            const folder = useProject((state) => shownFolderOf(state.current));

            return { id: projectId, name, folder };
        },
        useActiveView() {
            const viewId = useDocument((state) => state.activeViewId);

            return viewId === null ? null : { id: viewId };
        },
        useSelection() {
            const extensionNow = useReader(extension);
            const selection = useCanvas((state) => state.selection);
            const sources = useNodeSources();

            return readableBy(
                extensionNow,
                selection.map((id) => nodeInfoIn(sources, id))
            );
        },
        useSetting<Value>(key: string): Value {
            const extensionNow = useExtension();
            const fields = useContributions((state) => state.extensionSchemas.find((schema) => schema.id === extensionNow.manifest.id)?.fields);
            const initial = fields?.find((field) => field.key === key)?.default;

            return useExtensionStorage(settingKey(extensionNow.manifest.id, key), initial as Value);
        },
        useProjectSetting<Value>(key: string): Value {
            const extensionNow = useExtension();
            const fields = useContributions(
                (state) =>
                    state.projectSettings.find((section) => section.extension === extensionNow.manifest.id && section.fields.some((field) => field.key === key))
                        ?.fields
            );
            const initial = fields?.find((field) => field.key === key)?.default;
            const { transport, endpointId } = useFocusedMachine();
            const projectId = useProject((state) => state.current?.projectId ?? '');
            const stored = useMachineStorage(transport, endpointId, extensionNow.manifest.id, projectSettingKey(projectId, key), initial, storageFailed);

            return stored[0] as Value;
        },
        useMachine() {
            return { id: useFocusedMachine().endpointId };
        },
        useTheme() {
            const window = useUiTheme((state) => state.resolved);

            // Inside a `ThemeScope`, and so in a render, the side that is drawn there.
            return { side: useThemeScope() ?? window };
        },
        Chat({ chat }: { chat: { id: string } }) {
            hookPermission(useExtension(), 'Chat');

            return <ExtensionChat id={chat.id} />;
        },
        // Bound to this extension, wherever it is drawn: its reader and its permissions, never those of the surface around it.
        FileDocument({ path }: { path: string }) {
            const View = fileDocumentView();

            if (View === null) {
                throw new Error('This window draws no file document');
            }

            const denied = hasPermission(extension, 'files.read') ? null : missingPermissionMessage(extension.manifest.name, 'files.read');
            // In full, since the pictures and links of a document count from its folder, which a bare name does not have. A path
            // outside the project stays as it was given, for the read to refuse.
            const folder = useProject.getState().current?.folder;
            const full = folder === undefined ? path : (extensionProjectPath(folder, path) ?? path);

            // The view loads with the first document; until then a render waits on it, as on what it reads.
            return (
                <Suspense fallback={<span data-render-pending="the file document" />}>
                    <View path={full} read={readDocumentFile} denied={denied} />
                </Suspense>
            );
        },
        useChat(chat: { id: string }) {
            const reader = useReader(extension);

            hookPermission(reader, 'useChat');

            const endpointId = useEndpointId();
            const info = useChats((state) => state.statusByKey[endpointKey(endpointId, chat.id)]?.info);

            return info === undefined ? null : extensionChatFor(extensionChatOf(info), hasPermission(reader, 'agents.status'));
        },
        useNode(node: { id: string }) {
            return readableBy(useReader(extension), useNodeInfo(node.id));
        },
        useCanvasView<Value>(select: (view: PublicClient.CanvasView) => Value): Value {
            return useCanvasViewOf(select);
        },
        useInView(node: { id: string }) {
            return useNodeInView(node.id);
        },
        nodeColorValue(color: NodeAccent): string {
            const value = accentColor(color);

            if (value === undefined) {
                throw new TypeError(`nodeColorValue: ${String(color)} is no accent of Ruimte`);
            }

            return value;
        },
        unwrap: unwrapExtensionResult,
        useNodes(filter?: (node: NodeInfo) => boolean) {
            const extensionNow = useReader(extension);
            const sources = useNodeSources();
            const nodes = readableBy(
                extensionNow,
                Object.keys(sources.canvas.nodes).map((id) => nodeInfoIn(sources, id))
            );

            return filter === undefined ? nodes : nodes.filter(filter);
        },
        useViews() {
            return useDocument((state) => state.views).map((view) => ({ id: view.id, kind: view.kind, name: view.name ?? '' }));
        },
        useLocale() {
            const extensionNow = useExtension();
            const { i18n } = useTranslation();
            const words = use(wordsOf(extensionNow, i18n.language));

            return {
                language: i18n.language,
                format,
                t: (key: string, values?: Record<string, string | number>) => extensionWord(words, i18n.language, key, values)
            };
        },
        useEvent<Name extends keyof ClientEvents>(name: Name, listener: (event: ClientEvents[Name]) => void) {
            const extensionNow = useReader(extension);

            useEffect(() => {
                const refusal = eventRefusal(extensionNow, name);

                if (refusal !== null) {
                    reportFailure(`useEvent ${name}`)(refusal);

                    return undefined;
                }

                return onClientEvent(name, (event) => listener(readableBy(extensionNow, event)));
            }, [extensionNow, name, listener]);
        },
        // Stopped with the extension too, or one turned off or built again keeps listening.
        onEvent<Name extends keyof ClientEvents>(name: Name, listener: (event: ClientEvents[Name]) => void): () => void {
            const refusal = eventRefusal(extension, name);

            if (refusal !== null) {
                reportFailure(`onEvent ${name}`)(refusal);

                return () => undefined;
            }

            const stop = onClientEvent(name, (event) => {
                try {
                    listener(readableBy(extension, event));
                } catch (e) {
                    reportFailure(`onEvent ${name}`)(e instanceof Error ? e.message : String(e));

                    throw e;
                }
            });

            hold(stop);

            return stop;
        },
        useAgents() {
            hookPermission(useExtension(), 'useAgents');

            const nodes = useCanvas((state) => state.nodes);
            const sessions = useSessions((state) => state.byKey);
            const chats = useChats((state) => state.activityByKey);
            const endpointId = useEndpointId();

            return Object.values(nodes)
                .filter((node) => node.kind === 'chat' || node.kind === 'terminal')
                .map((node) => {
                    const needsYou = nodeWaitAsk(node, sessions, chats, endpointId) !== null;
                    const status =
                        node.kind === 'terminal'
                            ? extensionTerminalStatus(sessions[endpointKey(endpointOfNode(node, endpointId), node.id)], needsYou)
                            : extensionAgentStatus(nodeStatus(node, sessions, chats, endpointId), needsYou);

                    return { id: node.id, title: node.title, status };
                });
        },
        storage: {
            computer: {
                // A promise like every other store, though this computer answers at once.
                get: <Value,>(key: string) => settle('storage.computer.get', () => readExtensionStorage(computerKey(key)) as Value | undefined),
                set: <Value,>(key: string, value: Value) =>
                    settle('storage.computer.set', () => {
                        if (!writeExtensionStorage(computerKey(key), value as PublicClient.Json)) {
                            throw new Refused('limit', `storage ${key}: this computer refused to keep it`);
                        }
                    }),
                delete: (key: string) => settle('storage.computer.delete', () => removeExtensionStorage(computerKey(key))),
                watch(key: string, listener: () => void): () => void {
                    const stop = watchExtensionStorage(computerKey(key), whileLive(listener));

                    hold(stop);

                    return stop;
                }
            },
            machine: machineStore('machine'),
            project: machineStore('project')
        },
        useAgent(target: { id: string }) {
            hookPermission(useExtension(), 'useAgent');

            return useAgentOf(target.id);
        },
        useSubagents(chat: { id: string }) {
            hookPermission(useExtension(), 'useSubagents');

            return useSubagentsOf(chat.id);
        },
        // A chat scope is named after its machine, so this reads the machine in front from anywhere, inside a chat or not.
        useProviders() {
            const endpointId = useEndpointId();
            const providers = useProvidersStore((state) => state.byScope[endpointId]?.providers);

            return (providers ?? []).map((provider) => ({ id: provider.kind, name: provider.name }));
        },
        host: {
            async busy<Value>(
                work: { title: string; nodes?: { id: string }[]; toast?: boolean },
                run: (signal: AbortSignal, toast?: PublicClient.BusyToast) => Value | Promise<Value>
            ) {
                assertLive();

                const tracked = { actionId: null, title: work.title, nodeIds: (work.nodes ?? []).map((node) => node.id) };

                if (work.toast !== true) {
                    return trackRun(tracked, (signal) => run(signal));
                }

                const toast = openBusyToast(work.title);
                busyToasts.set(toast.handle, toast);
                hold(toast.close);

                try {
                    return await trackRun(tracked, (signal) => run(signal, toast.handle));
                } finally {
                    toast.close();
                }
            },
            notify: whileLive((text: string, options?: { tone?: 'neutral' | 'error'; action?: { title: string; run: () => void } }) => {
                useToasts.getState().show({
                    kind: options?.tone === 'error' ? 'error' : 'success',
                    title: text,
                    ...(options?.action === undefined ? {} : { action: { label: options.action.title, run: options.action.run } })
                });
            }),
            pickFolder: (initial?: string) =>
                settle('host.pickFolder', async () => {
                    const pick = desktop()?.pickFolder;

                    if (pick === undefined) {
                        throw new Refused('unavailable', 'Picking a folder needs the desktop app');
                    }

                    return (await pick(initial)) ?? null;
                }),
            saveFile: (file: { name: string; bytes: Uint8Array; mime: string; announce?: PublicClient.BusyToast }) => {
                assertShape(saveFileProblem(file, (toast) => busyToasts.has(toast as PublicClient.BusyToast)));

                const toast = file.announce === undefined ? undefined : busyToasts.get(file.announce);

                return settle('host.saveFile', async () => {
                    const path = await savedFile(file, assertLive);

                    if (path !== null) {
                        toast?.saved(path);
                    }

                    return path;
                });
            },
            pickFile: (options?: { extensions?: string[] }) => {
                assertShape(pickFileProblem(options));

                return settle('host.pickFile', () => pickedFile(options?.extensions ?? []));
            },
            render<Props = {}>(target: PublicRenderTarget<Props>, options: PublicRenderOptions) {
                assertShape(renderProblem(target, options));

                // The document itself needs no shell, so a browser makes an HTML one as well.
                return settle('host.render', () => untilAborted(options.signal, () => exportTarget('render', target, options, options.format, renderDelivery)));
            },
            print<Props = {}>(target: PublicRenderTarget<Props>, options?: PublicPrintOptions) {
                assertShape(printProblem(target, options));

                // Taken as for a PDF, since the same render window prints it; what the person did in the dialog is the answer.
                // Light unless asked otherwise: a dark window would fill every sheet with ink.
                return settle('host.print', async () => {
                    await exportTarget('print', target, { ...options, theme: options?.theme ?? 'light' }, 'pdf', printDelivery);
                });
            },
            openSettings: whileLive(() => {
                const own = useContributions.getState().settingsSections.some((section) => section.id === id);

                useUi.getState().setSettings({ open: true, section: own ? id : 'extensions' });
            }),
            confirm: async ({ title, body, danger }: { title: string; body: string; danger?: boolean }) =>
                (await ask({ title, body, ...(danger === undefined ? {} : { danger }) })) !== null,
            prompt: ({ title, placeholder, initial, masked }: { title: string; placeholder?: string; initial?: string; masked?: boolean }) =>
                ask({
                    title,
                    field: {
                        ...(placeholder === undefined ? {} : { placeholder }),
                        ...(initial === undefined ? {} : { initial }),
                        ...(masked === true ? { masked } : {})
                    }
                }),
            async pick<Item>({ title, items, label }: { title: string; items: readonly Item[]; label: (item: Item) => string }) {
                const words = items.map(label);
                const answer = await ask({ title, choices: words });

                return answer === null ? null : (items[words.indexOf(answer)] ?? null);
            },
            openUrl: whileLive((url: string) => {
                window.open(url, '_blank', 'noopener');
            }),
            copy: (content: string | PublicClient.ClipboardContent) => {
                if (typeof content !== 'string') {
                    assertShape(copyContentProblem(content));
                }

                return settle('host.copy', () => (typeof content === 'string' ? copiedText(content) : copiedContent(content)));
            }
        },
        files: {
            readText: ((path: string, options?: { version: true }) =>
                settle('files.readText', async () => {
                    // The machine holds these to the extension's permission and the project folder itself, past every symlink, outside
                    // `.git` and `.ruimte`, and reads the bytes from the file it judged.
                    inProject(path);

                    const read = await extensionRequest(callScope().link, 'extension.fileRead', { id, projectId: currentProjectId(), path });

                    return options?.version === true ? read : read.text;
                })) as typeof PublicClient.files.readText,
            readBytes: ((path: string, options?: { version: true }) =>
                settle('files.readBytes', async () => {
                    const scope = callScope();
                    // Every piece goes to the machine the call began on, and a window that moved meanwhile ends it.
                    const between = (): void => {
                        assertScope(scope);
                        assertLive();
                    };
                    const read = await readOnMachine(scope.link, path);

                    between();

                    try {
                        const { bytes, version } = await readWholeFile(scope.link, read, between);

                        return options?.version === true ? { bytes, version } : bytes;
                    } catch (e) {
                        throw overLimit(e);
                    }
                })) as typeof PublicClient.files.readBytes,
            write: (path: string, text: string, options?: PublicClient.WriteOptions) =>
                settle('files.write', async () => {
                    const version = options?.version === undefined ? {} : { version: options.version };

                    inProject(path);

                    return (await extensionRequest(callScope().link, 'extension.fileWrite', { id, projectId: currentProjectId(), path, text, ...version }))
                        .version;
                }),
            writeBytes: (path: string, bytes: Uint8Array, options?: PublicClient.WriteBytesOptions) => {
                assertShape(writeBytesProblem(bytes, options));

                // Taken now, so what the extension changes in its array while the pieces go is not what lands. An array over
                // the limit is never copied, so handing over a gigabyte by mistake costs the window nothing.
                const held = bytes.byteLength > EXTENSION_FILE_MAX_BYTES ? null : bytes.slice();

                return settle('files.writeBytes', async () => {
                    const scope = callScope();
                    const between = (): void => {
                        assertScope(scope);
                        assertLive();
                    };

                    inProject(path);

                    if (held === null) {
                        throw new Refused('limit', fileTooLargeMessage(path));
                    }

                    const target = await readOnMachine(scope.link, path);

                    return inTurnOfByteUploads(async () => {
                        // A window that moved, or a load that went, while this waited its turn starts nothing.
                        between();

                        try {
                            const { uploadId } = await scope.link.request('fs.writeBytesStart', {
                                ...target,
                                size: held.byteLength,
                                ...(options?.replace === true ? { replace: true } : {}),
                                ...(options?.version === undefined ? {} : { expectedVersion: options.version })
                            });

                            await uploadPieces(scope.link, uploadId, held, between);

                            try {
                                between();
                            } catch (e) {
                                void fireAndForget('fs.writeAbort', scope.link.request('fs.writeAbort', { uploadId }));
                                throw e;
                            }

                            const { version } = await scope.link.request('fs.writeCommit', { uploadId });

                            if (version === undefined) {
                                throw new Refused('failed', `The machine named no version for ${path}`);
                            }

                            return version;
                        } catch (e) {
                            throw overLimit(e);
                        }
                    });
                });
            },
            find: (options: PublicClient.FindFiles = {}) =>
                settle('files.find', async () => {
                    const { folder, globs, extensions, limit } = options;

                    inProject(folder ?? '.');

                    if (extensions !== undefined) {
                        assertFileExtensions('files.find', extensions);
                    }

                    // Named one by one, so no key of the options stands in for the extension or the project.
                    return extensionRequest(callScope().link, 'extension.fileFind', {
                        ...(folder === undefined ? {} : { folder }),
                        ...(globs === undefined ? {} : { globs }),
                        ...(extensions === undefined ? {} : { extensions }),
                        ...(limit === undefined ? {} : { limit }),
                        id,
                        projectId: currentProjectId()
                    });
                }),
            list: (folder: string) =>
                settle('files.list', async () => {
                    const { link } = callScope();
                    const list = readInProject(folder);

                    assertBoundedFiles(link);

                    // Judged on the machine as a read is, so no folder of `.git` or `.ruimte` is listed. A machine before `extension.fileCheck` closes no read there either.
                    if (machineAnswers(link.connection, 'extension.fileCheck')) {
                        await checkOnMachine(link, folder);
                    }

                    const { entries } = await link.request('fs.list', list);

                    return entries.map((entry) => ({ path: entry.path, name: entry.name, kind: entry.kind }));
                }),
            watch: (path: string, listener: (change: PublicClient.FileChange) => void) =>
                settle('files.watch', async () => {
                    const scope = callScope();
                    const folder = projectFolder();
                    const { full, kind } = await checkOnMachine(scope.link, path);
                    // A file is followed through its folder, as in `server/`: a save that swaps the file in would leave a watch of the file itself behind.
                    const watched = kind === 'directory' ? full : dirnameOf(full);

                    // Awaited and bound to the real project folder, so a watch that answers is one that exists.
                    await scope.link.request('fs.watch', { path: watched, within: folder });

                    // On the machine that holds the watch, so a path of the same name on another never wakes it.
                    const stopListening = scope.link.on('fs.changed', ({ root, changedPaths }) => {
                        // A watcher above it that could not name every change may have changed it too.
                        if (changedPaths === undefined) {
                            if (root === full || isUnderFolder(full, root) || isUnderFolder(root, full)) {
                                listener({ paths: null });
                            }

                            return;
                        }

                        const touched = changedPaths.filter((changed) => changed === full || isUnderFolder(changed, full));

                        if (touched.length > 0) {
                            listener({ paths: touched.map((changed) => relativeTo(folder, changed)) });
                        }
                    });
                    // Counted with every other reader of the folder, so letting go of it leaves the files panel's watch alone.
                    const held = folderWatches.watch(scope.endpointId, watched, () => listener({ paths: null }));
                    const stop = (): void => {
                        stopListening();
                        held.release();
                    };

                    hold(stop);

                    return stop;
                }),
            open: (path: string) =>
                settle('files.open', async () => {
                    const scope = callScope();
                    const folder = projectFolder();
                    // A person sees what opens, so the machine judges the real path as for a read, without reading the file.
                    const { full, kind } = await checkOnMachine(scope.link, path);

                    if (kind !== 'file') {
                        throw new Refused(kind === 'missing' ? 'not-found' : 'refused', `${path} is ${kind === 'missing' ? 'not there' : 'a folder'}`);
                    }

                    assertScope(scope);

                    void openFileLink(folder, { path: full, directory: false }, scope.endpointId);
                })
        },
        git: {
            status: (options?: { repository?: string }) =>
                settle('git.status', async () => {
                    const { link } = callScope();
                    const status = await link.request('git.status', inRepository(link, options?.repository));

                    return {
                        repository: status.repo,
                        root: status.root,
                        branch: status.branch,
                        upstream: status.upstream,
                        ahead: status.ahead,
                        behind: status.behind,
                        files: status.files.map((file) => ({
                            path: file.path,
                            state: file.state,
                            status: file.status,
                            added: file.added,
                            deleted: file.deleted,
                            binary: file.binary
                        })),
                        truncated: status.truncated
                    };
                }),
            diff: (options: { path: string; repository?: string; staged?: boolean }) =>
                settle('git.diff', async () => {
                    const { link } = callScope();
                    const diff = await link.request('git.diff', {
                        ...inRepository(link, options.repository),
                        scope: 'worktree',
                        path: options.path,
                        omitNewText: true,
                        ...(options.staged === undefined ? {} : { staged: options.staged })
                    });

                    return { path: diff.path, diff: diff.diff, added: diff.added, deleted: diff.deleted, binary: diff.binary, kind: diff.kind ?? null };
                }),
            log: (options?: { repository?: string; limit?: number }) =>
                settle('git.log', async () => {
                    const { link } = callScope();
                    const { commits } = await link.request('git.log', { ...inRepository(link, options?.repository), limit: options?.limit ?? 30 });

                    // Git writes an author date in seconds; everything else an extension reads is in milliseconds.
                    return commits.map((commit) => ({
                        hash: commit.hash,
                        shortHash: commit.shortHash,
                        subject: commit.subject,
                        author: commit.author,
                        at: commit.at * 1000,
                        refs: commit.refs
                    }));
                })
        },
        launches: machineActions(['launch.list', 'launch.read', 'launch.start', 'launch.restart', 'launch.stop', 'launch.create', 'launch.edit']),
        routines: machineActions(['routine.list', 'routine.run', 'routine.pause', 'routine.resume']),
        artifacts: machineActions(['artifact.list', 'artifact.read', 'artifact.publish']),
        browser: machineActions(['browser.inspect', 'browser.navigate', 'browser.back', 'browser.forward', 'browser.reload', 'browser.screenshot']),
        devices: machineActions(['device.list', 'device.inspect', 'device.screenshot', 'device.tap', 'device.launch']),
        terminals: {
            read: (terminal: { id: string }) =>
                settle('terminals.read', () => {
                    return readNodeText(id, terminal.id, 'terminal');
                }),
            // The machine makes and starts it, and writes down that this extension opened it: that record is what `write` goes by.
            open: (options?: { profile?: string; title?: string; cwd?: string; near?: { id: string }[] }) =>
                settle('terminals.open', async () => {
                    const canvas = canvasInFront();
                    const { link } = callScope();
                    const beside = options?.near?.[0]?.id;

                    if (!machineAnswers(link.connection, 'extension.terminalOpen')) {
                        if (options?.profile !== undefined) {
                            throw new Refused('unavailable', 'This machine starts no terminal profiles');
                        }

                        return createdNode(
                            canvas.addNode('terminal', besideNode(beside), {
                                ...(options?.title === undefined ? {} : { title: options.title }),
                                ...(options?.cwd === undefined ? {} : { cwd: options.cwd })
                            })
                        );
                    }

                    const { nodeId } = await extensionRequest(link, 'extension.terminalOpen', {
                        id,
                        projectId: currentProjectId(),
                        ...(canvas.viewId === null ? {} : { viewId: canvas.viewId }),
                        ...(beside === undefined ? {} : { beside }),
                        ...(options?.profile === undefined ? {} : { profile: options.profile }),
                        ...(options?.title === undefined ? {} : { title: options.title }),
                        ...(options?.cwd === undefined ? {} : { cwd: options.cwd })
                    });

                    return { id: nodeId };
                }),
            write: (terminal: { id: string }, text: string) =>
                settle('terminals.write', async () => {
                    const { link } = callScope();

                    if (!machineAnswers(link.connection, 'extension.terminalWrite')) {
                        throw new Refused('unavailable', 'This machine types into no terminal for an extension');
                    }

                    await extensionRequest(link, 'extension.terminalWrite', { id, nodeId: terminal.id, text });
                })
        },
        database: {
            connections: () =>
                settle('database.connections', async () => {
                    return ((await databaseConnections.ready()) ?? []).map((connection: { id: string; name: string }) => ({
                        id: connection.id,
                        name: connection.name
                    }));
                }),
            query: (connection: { id: string }, sql: string) =>
                settle('database.query', async () => {
                    const { columns, rows, hasMore } = await extensionRequest(callScope().link, 'extension.databaseQuery', {
                        id,
                        projectId: currentProjectId(),
                        connection: connection.id,
                        sql
                    });

                    // The machine sends the cells as its databases read them; the wire only leaves them open for a newer kind.
                    return { columns, rows: rows as ExtensionDatabaseValue[][], hasMore };
                })
        },
        chats: {
            list: () =>
                settle('chats.list', async () => {
                    const { chats } = await callScope().link.request('chat.list', { omitCommands: true });

                    const seesStatus = hasPermission(extension, 'agents.status');

                    return chats.filter((chat) => chat.hidden !== true).map((chat) => extensionChatFor(extensionChatOf(chat), seesStatus));
                }),
            read: (chat: { id: string }, options: { since?: number } = {}) =>
                settle('chats.read', () => {
                    return readChatThread(id, chat.id, options.since);
                }),
            send: (chat: { id: string }, text: string) =>
                settle('chats.send', async () => {
                    await callScope().link.request('chat.send', { chatId: chat.id, text });
                }),
            ...machineActions(['chat.inspect'])
        },
        views: {
            open: whileLive((view: { id: string }) => {
                useDocument.getState().setActiveView(view.id);
            }),
            focus: whileLive((view: { id: string }) => focusView(view.id)),
            createCanvas: (name: string) =>
                settle('views.createCanvas', () => {
                    currentProjectId();

                    return { id: useDocument.getState().addCanvasView(name) };
                }),
            rename: (view: { id: string }, name: string) =>
                settle('views.rename', () => {
                    if (!useDocument.getState().views.some((each) => each.id === view.id)) {
                        throw new Refused('not-found', `No view ${view.id} in this project`);
                    }

                    useDocument.getState().renameView(view.id, name);
                })
        },
        context: {
            read: (of: { nodes?: { id: string }[]; view?: { id: string } }) =>
                settle('context.read', async () => {
                    const { sources } = await extensionRequest(callScope().link, 'extension.contextRead', {
                        id,
                        projectId: currentProjectId(),
                        ...(of.nodes === undefined ? {} : { nodeIds: of.nodes.map((node) => node.id) }),
                        ...(of.view === undefined ? {} : { viewId: of.view.id })
                    });

                    return sources;
                })
        },
        agents: {
            async run(options: { prompt: string; context?: string[]; provider?: string; signal?: AbortSignal }) {
                const { signal } = options;
                const { link } = callScope();
                const runId = signal === undefined ? undefined : crypto.randomUUID();
                const answered = settle('agents.run', async () => {
                    if (signal?.aborted === true) {
                        throw new Refused('cancelled', RUN_STOPPED);
                    }

                    const { text } = await extensionRequest(link, 'extension.agentRun', {
                        id,
                        prompt: [options.prompt, ...(options.context ?? [])].join('\n\n'),
                        ...(options.provider === undefined ? {} : { provider: options.provider }),
                        ...(runId === undefined ? {} : { runId }),
                        projectId: currentProjectId()
                    });

                    return { text };
                });

                if (signal === undefined || runId === undefined) {
                    return answered;
                }

                // The call answers `cancelled` at once, and the machine stops the CLI it waited on.
                const { promise: aborted, resolve } = Promise.withResolvers<ExtensionResult<{ text: string }>>();
                const abort = (): void => {
                    void fireAndForget('extensionRequest', extensionRequest(link, 'extension.agentStop', { runId }));
                    resolve(cancelledRun());
                };

                signal.addEventListener('abort', abort, { once: true });

                try {
                    return await Promise.race([answered, aborted]);
                } finally {
                    signal.removeEventListener('abort', abort);
                }
            },
            // Each piece is a Result, so a run that fails ends with its reason rather than a throw out of the loop.
            async *stream(options: {
                prompt: string;
                context?: string[];
                provider?: string;
                signal?: AbortSignal;
            }): AsyncGenerator<ExtensionResult<{ text: string }>> {
                const ready = attempt('agents.stream', () => {
                    return currentProjectId();
                });

                if (!ready.ok) {
                    yield ready;

                    return;
                }

                // Aborted before it began: no abort event comes any more, so the run would start and never be stopped.
                if (options.signal?.aborted === true) {
                    yield cancelledRun();

                    return;
                }

                // The run, its chunks and its stop stay on the machine it began on, whatever the window shows next.
                const { link } = callScope();
                const runId = crypto.randomUUID();
                const pieces: string[] = [];
                let wake = (): void => undefined;
                let done = false;
                const stop = link.on('extension.agentChunk', (chunk) => {
                    if (chunk.runId === runId) {
                        pieces.push(chunk.text);
                        wake();
                    }
                });
                const finished = settle('agents.stream', () =>
                    extensionRequest(link, 'extension.agentStream', {
                        id,
                        runId,
                        prompt: [options.prompt, ...(options.context ?? [])].join('\n\n'),
                        ...(options.provider === undefined ? {} : { provider: options.provider }),
                        projectId: ready.value
                    })
                ).finally(() => {
                    done = true;
                    wake();
                });

                let stopped = false;
                const stopRun = (): void => void fireAndForget('extensionRequest', extensionRequest(link, 'extension.agentStop', { runId }));
                // A run stopped says only that, and nothing of a piece the machine sent before it heard so.
                const abort = (): void => {
                    stopped = true;
                    stopRun();
                    wake();
                };

                options.signal?.addEventListener('abort', abort);
                // A load taken down stops reading, and the run behind it stops with the loop.
                hold(() => wake());

                try {
                    while ((!done || pieces.length > 0) && live() && !stopped) {
                        const text = pieces.shift();

                        if (text !== undefined) {
                            yield { ok: true, value: { text } };
                        } else if (!done) {
                            await new Promise<void>((resolve) => {
                                wake = resolve;
                            });
                        }
                    }

                    if (!live()) {
                        return;
                    }

                    if (stopped) {
                        yield cancelledRun();

                        return;
                    }

                    const outcome = await finished;

                    if (!outcome.ok) {
                        yield outcome;
                    }
                } finally {
                    stop();
                    options.signal?.removeEventListener('abort', abort);

                    // A loop that broke off leaves no one to read the rest, so the process stops with it.
                    if (!done && !stopped) {
                        stopRun();
                    }
                }
            },
            // A chat a person can see, follow and stop: on the canvas in front, or a view of its own with none there.
            start: (options: {
                prompt?: string;
                provider?: string;
                title?: string;
                mode?: RuntimeMode;
                near?: { id: string }[];
                folder?: string;
                hidden?: boolean;
            }) =>
                settle('agents.start', async () => {
                    const { views, activeViewId } = useDocument.getState();
                    // A chat in another project's folder is a view of that project, and one the extension draws stands on no canvas.
                    const onCanvas =
                        options.folder === undefined && options.hidden !== true && views.find((view) => view.id === activeViewId)?.kind === 'canvas';
                    const beside = options.near?.[0]?.id;
                    const { nodeId } = await extensionRequest(callScope().link, 'extension.agentStart', {
                        id,
                        projectId: currentProjectId(),
                        ...(onCanvas && activeViewId !== null ? { viewId: activeViewId } : {}),
                        ...(onCanvas && beside !== undefined ? { beside } : {}),
                        ...(options.provider === undefined ? {} : { provider: options.provider }),
                        ...(options.title === undefined ? {} : { title: options.title }),
                        ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
                        // Without a mode of the extension's own, the chat starts in the one the person picked for new chats, as a chat they open does.
                        mode: options.mode ?? readChatPreferences().runtimeMode,
                        ...(options.folder === undefined ? {} : { folder: options.folder }),
                        ...(options.hidden === true ? { hidden: true } : {})
                    });

                    return { id: nodeId };
                }),
            // Stopped with the extension too, so a chat of one turned off opens as a view of its own again.
            onShow(listener: (chat: { id: string }) => void): () => void {
                const stop = onDrawnChatShow(id, (chatId) => {
                    try {
                        listener({ id: chatId });
                    } catch (e) {
                        reportFailure('agents.onShow')(e instanceof Error ? e.message : String(e));

                        throw e;
                    }
                });

                hold(stop);

                return stop;
            }
        },
        canvas: {
            createNote: (note: { title?: string; text: string; near?: { id: string }[]; color?: NodeAccent }) =>
                settle('canvas.createNote', () => {
                    const canvas = canvasInFront();
                    const created = createdNode(canvas.addNode('note', besideNode(note.near?.[0]?.id), note.title === undefined ? {} : { title: note.title }));

                    canvas.updateNode(created.id, { body: note.text });

                    if (note.color !== undefined) {
                        canvas.setNodeColor(created.id, note.color);
                    }

                    return created;
                }),
            createFile: (path: string, options?: { near?: { id: string }[] }) =>
                settle('canvas.createFile', async () => {
                    const scope = callScope();
                    const folder = projectFolder();
                    // Its file node hands a file viewer the text, so it holds to the project as `files.open` does.
                    const { full } = await checkOnMachine(scope.link, path);

                    assertScope(scope);

                    return createdNode(canvasInFront().addNode('file', besideNode(options?.near?.[0]?.id), { path: storedPathOf(folder, full) }));
                }),
            createBrowser: (url: string, options?: { near?: { id: string }[] }) =>
                settle('canvas.createBrowser', () => {
                    return createdNode(canvasInFront().addNode('browser', besideNode(options?.near?.[0]?.id), { url }));
                }),
            createNode: <Data,>(type: string, options?: { data?: Data; title?: string; near?: { id: string }[] }) => {
                const contribution = useContributions.getState().extensionNodes.find((node) => node.id === `${id}/${type}`);

                // A type the extension never defined is its own mistake, as a wrong argument is.
                if (contribution === undefined) {
                    throw new TypeError(`${extension.manifest.name} has no node ${type}`);
                }

                return settle('canvas.createNode', () => {
                    return createdNode(
                        canvasInFront().addExtensionNode(
                            id,
                            type,
                            options?.title ?? contribution.title,
                            contribution.size,
                            options?.data ?? contribution.initialData,
                            contribution.dataVersion,
                            options?.near === undefined ? undefined : besideNode(options.near[0]?.id)
                        )
                    );
                });
            },
            update: (node: { id: string }, patch: { title?: string; x?: number; y?: number; width?: number; height?: number }) =>
                settle('canvas.update', () => {
                    const store = nodeStore(node);
                    const current = store.nodes[node.id];

                    if (current === undefined) {
                        throw new Refused('not-found', `No node ${node.id} on a canvas of this window`);
                    }

                    // A node of an extension is kept as `unknown`, which `renameNode` leaves alone; its title lives in `raw`.
                    if (patch.title !== undefined && current.kind === 'unknown') {
                        store.updateExtensionNode(node.id, { title: patch.title });
                    } else if (patch.title !== undefined) {
                        store.renameNode(node.id, patch.title);
                    }

                    store.resizeNode(node.id, { x: patch.x ?? current.x, y: patch.y ?? current.y, w: patch.width ?? current.w, h: patch.height ?? current.h });
                }),
            writeNote: (node: { id: string }, text: string) =>
                settle('canvas.writeNote', () => {
                    nodeStore(node).updateNode(node.id, { body: text });
                }),
            arrange: (nodes: { id: string }[], layout: 'row' | 'column' | 'grid') =>
                settle('canvas.arrange', () => {
                    const store = canvasInFront();
                    const placed = nodes.flatMap((node) => {
                        const current = store.nodes[node.id];

                        return current === undefined ? [] : [current];
                    });
                    const first = placed[0];

                    if (first === undefined) {
                        throw new Refused('not-found', 'None of these nodes is on the canvas in front');
                    }

                    const columns = layout === 'row' ? placed.length : layout === 'column' ? 1 : Math.ceil(Math.sqrt(placed.length));
                    const width = Math.max(...placed.map((node) => node.w));
                    const height = Math.max(...placed.map((node) => node.h));

                    placed.forEach((node, index) => {
                        store.resizeNode(node.id, {
                            x: first.x + (index % columns) * (width + ARRANGE_GAP),
                            y: first.y + Math.floor(index / columns) * (height + ARRANGE_GAP),
                            w: node.w,
                            h: node.h
                        });
                    });
                }),
            // A person confirms, as anywhere a node goes away.
            remove: (nodes: { id: string }[]) =>
                settle('canvas.remove', async () => {
                    const store = canvasInFront();
                    const words = { count: nodes.length, extension: extension.manifest.name };
                    const asked = await askHost({
                        title: i18next.t('shell:extensions.removeNodes.title', words),
                        body: i18next.t('shell:extensions.removeNodes.body', words),
                        danger: true
                    });

                    // A person who said yes to a load that went meanwhile removes nothing for it.
                    assertLive();

                    if (asked === null) {
                        throw new Refused('refused', 'The person kept them');
                    }

                    store.select(nodes.map((node) => node.id));
                    store.deleteSelected();
                }),
            group: (nodes: { id: string }[]) =>
                settle('canvas.group', () => {
                    const store = canvasInFront();

                    const groupId = store.groupSelection(nodes.map((node) => node.id));

                    if (groupId === null) {
                        throw new Refused('refused', 'These nodes make no group on the canvas in front');
                    }

                    return { id: groupId };
                }),
            link: (from: { id: string }, to: { id: string }) =>
                settle('canvas.link', () => {
                    nodeStore(from).addEdge(from.id, to.id);
                }),
            unlink: (from: { id: string }, to: { id: string }) =>
                settle('canvas.unlink', () => {
                    const store = nodeStore(from);
                    const edge = store.edges.find((each) => (each.from === from.id && each.to === to.id) || (each.from === to.id && each.to === from.id));

                    if (edge !== undefined) {
                        store.removeEdge(edge.id);
                    }
                }),
            select: whileLive((nodes: { id: string }[]) => {
                focusedCanvas()
                    .getState()
                    .select(nodes.map((node) => node.id));
            }),
            reveal: whileLive((target: { id: string }) => {
                revealNode(target.id);
            })
        }
        // Held to the public types, so a change to one side breaks the check rather than an extension.
    } satisfies typeof PublicClient;
}
