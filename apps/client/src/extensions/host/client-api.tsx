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
    startingData,
    hasExtensionPermission,
    languageProblem,
    projectSettingKey,
    proposedSlotRefusal,
    assertStorageKey,
    extensionCallPermission,
    extensionClientEventPermission,
    ExtensionError,
    extensionKeysIn,
    KeptAnswers,
    type AnswerReader,
    machineSettingKey,
    nodeDataVersion,
    projectKeyPrefix,
    settingFieldsProblem,
    extensionChatFor,
    extensionChatOf,
    extensionErrorCodeOf,
    extensionProjectPath,
    extensionViewInfo,
    extensionText,
    extensionWord,
    settingGroupsSaid,
    type ExtensionText,
    EXTENSION_FILE_MAX_BYTES,
    fileExtensionsProblem,
    fileTooLargeMessage,
    isArgumentErrorCode,
    isHiddenView,
    lazyComponentProblem,
    missingPermissionMessage,
    settingsTabsProblem,
    unwrapExtensionResult,
    withKnownOptions,
    pickFileProblem,
    printProblem,
    renderKindPermissions,
    renderMemberPermissions,
    renderPermissions,
    renderProblem,
    renderUnavailable,
    resolveStoredPath,
    runListener,
    saveFileProblem,
    type ExtensionManifest,
    type ExtensionRenderFormat,
    type ExtensionResult,
    type NodeAccent,
    type ReadRequestMap,
    type RequestMap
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
    useMemo,
    useEffectEvent,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentType,
    type ReactElement
} from 'react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { accentColor } from '@/canvas-model/accents';
import { clipboardTypesMissing, copyTextOrRefuse, NO_CLIPBOARD, writeClipboardItem } from '@/clipboard';
import { registerGrammar } from '@/code-highlighter';
import { desktop, type DesktopBridge } from '@/desktop/bridge';
import { runAction, trackRun, useActionRuns } from '@/extensions/action-runs';
import { assertShortcut } from '@/extensions/action-shortcuts';
import { useAgentOf, useProjectAgents, useSubagentsOf } from '@/extensions/agent-hooks';
import { useCanvasViewOf } from '@/extensions/canvas-view';
import { onExtensionEvent } from '@/extensions/client-events';
import { sendDevLog } from '@/extensions/dev-log';
import { DevReport } from '@/extensions/DevReport';
import { useSelectionInFront } from '@/extensions/editor-selection';
import { ExtensionGlyph } from '@/extensions/ExtensionTile';
import { addFileIcons } from '@/extensions/file-icons';
import { openBusyToast, type OpenBusyToast } from '@/extensions/host/busy-toast';
import {
    computerKey,
    computerKeys,
    readExtensionStorage,
    removeExtensionStorage,
    settingKey,
    useExtensionStorage,
    watchExtensionStorage,
    writeExtensionStorage
} from '@/extensions/host/extension-storage';
import { ExtensionChat } from '@/extensions/host/ExtensionChat';
import { heldCopy } from '@/extensions/host/held-copy';
import { askHost, openOverlay, type OpenOverlay } from '@/extensions/host/host-dialog-state';
import { useMachineStorage } from '@/extensions/host/machine-storage';
import { namedIcon } from '@/extensions/host/named-icon';
import { projectAreas, projectAreasOf } from '@/extensions/host/project/areas';
import type { ProjectCallHost, Settle } from '@/extensions/host/project/calls';
import {
    assertScope,
    callScope,
    currentProjectId,
    pathInProject,
    projectFolder,
    RUN_STOPPED,
    untilAborted,
    type CallScope
} from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { followServerLink, serverRequest, useServerMachine, useServerStorage } from '@/extensions/host/server-link';
import { said, saidDescription, speak, wordsOf } from '@/extensions/host/words';
import { fetchGrammar } from '@/extensions/languages';
import { extensionRequest } from '@/extensions/machine-request';
import { ProjectSchemaSettings } from '@/extensions/ProjectSchemaSettings';
import { baseContext, nodeInfoIn, projectInfoOf, useNodeInfo, useNodeSources, withoutAgents, type NodeInfo } from '@/extensions/slots';
import { sanitizeForeignHtml } from '@/foreign-html';
import { basenameOf } from '@/paths/file-path';
import { exportKindRegistry, filePathOf, subjectKind, type ExportSubject, type KindExportRequest } from '@/registry/export-kinds';
import {
    documentViews,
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
import { useEndpoints } from '@/state/endpoints';
import {
    contribute,
    useContributions,
    type ExtensionSurfaceProps,
    type NodeLayerProps,
    type SettingField,
    type SettingGroup,
    type SlotEntry,
    type SlotMenuItem,
    type SlotName
} from '@/state/extension-registry';
import { endpointKey } from '@/state/keys';
import { useNodeInViewport } from '@/state/node-in-view';
import { useProject } from '@/state/project';
import { isUnsavedDraft, useTextDrafts } from '@/state/text-drafts';
import { useTheme as useUiTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { nodesOfView } from '@/state/view-nodes';
import { IS_STATION } from '@/station';
import { canvasMembers } from '@/surface/canvas-members';
import { machineTransport, TransportError, type Transport } from '@/transport';
import { readFileWithin } from '@/transport-api/file-bytes';
import { fireAndForget, orNull } from '@/transport-api/transport';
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
    // Shipped inside the client (`extensions/built-ins.ts`), which only the host may grant more than an installed one.
    builtIn?: boolean;
    // A built-in's words come with the client's own build, by language, rather than from `base`.
    words?: Readonly<Record<string, () => Promise<{ default: object }>>>;
}

const usePanelParams = create<{ params: Record<string, unknown> }>(() => ({ params: {} }));

type UsageLimitsResult = ReadRequestMap['usage.limits']['result'];
type ExtensionRefusal = Extract<ExtensionResult<never>, { ok: false }>;
type ServerClient<Server> = PublicClient.ServerClient<Server>;
type LazyComponent<Props = {}> = PublicClient.LazyComponent<Props>;
type Surface<Props = {}> = PublicClient.Surface<Props>;

const ExtensionContext = createContext<LoadedExtension | null>(null);
const NodeContext = createContext<string | null>(null);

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

/* Calls a method of `server/` for a frame, on the machine it shows. */
type CallForFrame = (transport: Pick<Transport, 'request' | 'connection'>, method: string, args: unknown[]) => Promise<ExtensionResult<unknown>>;

/* The version of what a frame and Ruimte say to each other, which every message carries under `ruimte`. */
const FRAME_PROTOCOL = 1;

/* The answer to one message of a frame: a Result, as a call from a component gets. */
async function answerFrame(message: Record<string, unknown>, call: (method: string, args: unknown[]) => Promise<ExtensionResult<unknown>>) {
    const { ruimte, method, args = [] } = message;
    const invalid = (text: string) => ({ ok: false, error: { code: 'failed', message: text } }) as const;

    if (ruimte !== FRAME_PROTOCOL) {
        return invalid(`A frame asks with ruimte: ${FRAME_PROTOCOL}`);
    }

    if (typeof method !== 'string' || !Array.isArray(args)) {
        return invalid('A frame asks with a method by its name and args as a list');
    }

    try {
        return await call(method, args);
    } catch (e) {
        // What a component reads as a throw: an argument that is no JSON.
        return invalid(e instanceof Error ? e.message : String(e));
    }
}

function frameHostFor(extension: LoadedExtension, path: string, call: CallForFrame): ComponentType {
    // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
    return function ExtensionFrame() {
        const { t } = useTranslation('settings');
        const { transport } = useFocusedMachine();
        const frame = useRef<HTMLIFrameElement>(null);

        // The one way out of a frame: it asks, and this answers with what a client of this machine may do.
        useEffect(() => {
            const listen = ({ source, data }: MessageEvent<Record<string, unknown> | null>) => {
                // Without an `id` nothing could be told apart as its answer, so it is no question.
                if (source !== frame.current?.contentWindow || typeof data !== 'object' || data === null || !('ruimte' in data) || data.id === undefined) {
                    return;
                }

                void answerFrame(data, (method, args) => call(transport, method, args)).then((result) =>
                    frame.current?.contentWindow?.postMessage({ ruimte: FRAME_PROTOCOL, id: data.id, ...result }, '*')
                );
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
function surfaceFor<Props extends object>(
    extension: LoadedExtension,
    surface: Surface<Props>,
    callForFrame: CallForFrame
): ComponentType<Props & ExtensionSurfaceProps> {
    const Body =
        'frame' in surface
            ? (frameHostFor(extension, surface.frame, callForFrame) as unknown as ComponentType<Props>)
            : (lazy(surface.component) as unknown as ComponentType<Props>);

    // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
    return function ExtensionSurface({ nodeId, ...props }) {
        const { t } = useTranslation('shell');

        return (
            <ExtensionContext value={extension}>
                <NodeContext value={nodeId ?? null}>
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
function migratedNode(
    load: LazyComponent<NodeLayerProps>,
    version: number,
    migrate: (stored: unknown, from: number) => unknown
): LazyComponent<NodeLayerProps> {
    return async () => {
        const { default: Inner } = await load();

        // oxlint-disable-next-line react/only-export-components -- Made per extension, and never hot-reloaded.
        function MigratedNode(props: NodeLayerProps) {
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

/*
 * What changes the data of a node a component drew. The next data as it is given goes over the data that was drawn and nothing
 * else, unless this same setter wrote since; a function is handed the data as it is now.
 */
function nodeDataSetter<Data>(store: { getState(): CanvasState }, nodeId: string, drawn: Data): (next: Data | ((last: Data) => Data)) => boolean {
    const dataNow = (): unknown => store.getState().nodes[nodeId]?.raw?.data;
    let known: unknown = drawn;

    return (next) => {
        const canvas = store.getState();
        const now = dataNow();
        // The same object is the same data, and only another one costs a digest of both.
        const changed = now !== known && nodeDataVersion(now) !== nodeDataVersion(known);

        if (canvas.nodes[nodeId] === undefined || (typeof next !== 'function' && changed)) {
            return false;
        }

        canvas.updateExtensionNode(nodeId, { data: typeof next === 'function' ? (next as (last: Data) => Data)(now as Data) : next });
        known = dataNow();

        return true;
    };
}

/* Throws for fields a settings page could not keep a value of, and answers every one with its words said. */
function fieldGroups(
    what: string,
    groups: readonly PublicClient.SettingGroup<PublicClient.ExtensionSettingField>[]
): (say: (text: ExtensionText) => string) => SettingGroup[] {
    const problem = settingFieldsProblem(groups.flatMap((group) => group.fields));

    if (problem !== null) {
        throw new TypeError(`${what}: ${problem}`);
    }

    return (say) => settingGroupsSaid(groups, say) as { fields: SettingField[] }[];
}

type PublicSlots = Partial<Record<SlotName, true | ((context: never) => PublicClient.SlotAnswer)>>;

function assertLazy(surface: { component?: unknown; frame?: unknown }, what: string): void {
    assertShape(lazyComponentProblem(surface, what));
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
 * `closed` hears that the person closed the dialog, which the shell calls `refused` and an extension reads as an answer. A
 * print that went is a print, whatever the window did meanwhile.
 */
function printDelivery(closed: () => void): Delivery {
    return {
        assertDelivers: () => void shellPrint(),
        deliver: async (document) => {
            // The render window prints what it would put in a PDF, laid out on its pages.
            if (document.format !== 'pdf') {
                throw new RenderError('unavailable', `A ${document.format} document is not printed`);
            }

            const printed = await shellPrint()({ html: document.html, page: document.page });

            if (!printed.ok && printed.code === 'refused') {
                closed();
            } else if (!printed.ok) {
                throw new RenderError(printed.code, printed.message);
            }

            return new Uint8Array();
        }
    };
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
        await copyTextOrRefuse(text);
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

/* A list of `extensions` the API takes, or a throw that says how to write one. */
function assertFileExtensions(call: string, extensions: unknown): void {
    const problem = fileExtensionsProblem(call, extensions);

    if (problem !== null) {
        throw new TypeError(problem);
    }
}

/* Where the words of an extension's settings section live in i18next, which the settings navigation and its search read. */
function wordsNamespaceOf(id: string): string {
    return `extension-${id}`;
}

/*
 * The words of the section of an extension in i18next, in English for the search and in the language in front, again for
 * each language a person picks until the answer stops it.
 */
function followSectionInI18next(extension: LoadedExtension, section: PublicClient.SettingsSection): () => void {
    const namespace = wordsNamespaceOf(extension.manifest.id);
    const load = (language: string): void => {
        void wordsOf(extension, language).then((words) => {
            const say = (text: ExtensionText): string => extensionText(words, language, text);

            i18next.addResourceBundle(
                language,
                namespace,
                {
                    label: say(section.label),
                    description: say(section.description),
                    search: (section.search ?? []).map((row) => ({ label: say(row.label), description: say(row.description) }))
                },
                true,
                true
            );
        });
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

function hasPermission(extension: LoadedExtension, permission: string): boolean {
    return hasExtensionPermission(extension.manifest.permissions, permission);
}

/* A hook has no Result to answer, so a missing permission fails the surface that draws it. */
function hookPermission(
    extension: LoadedExtension,
    hook: 'useAgents' | 'useAgent' | 'useSubagents' | 'useUsageLimits' | 'useChat' | 'useEditorSelection' | 'Chat'
): void {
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

/* What an extension reads of a value: the agent of a node in it only with `agents.status`. */
function readableBy<Value>(extension: LoadedExtension, value: Value): Value {
    return hasPermission(extension, 'agents.status') ? value : withoutAgents(value);
}

/* The same of what a slot tells, where an editor adds its selection for those with `editor.read`. */
function toldTo<Context>(extension: LoadedExtension, context: Context): Context {
    const readable = readableBy(extension, context);

    if (typeof readable !== 'object' || readable === null || !('selection' in readable) || hasPermission(extension, 'editor.read')) {
        return readable;
    }

    const { selection: _selection, ...told } = readable;

    return told as Context;
}

const NEW_NODE_SIZE = { width: 420, height: 300 };

interface KeptServer {
    /* For one component: the methods it calls, and `draw` as it draws, for what that drawing reads. */
    reads(): { methods: unknown; draw(): AnswerReader<ExtensionResult<unknown>> };
    subscribe(listener: () => void): () => void;
    version(): number;
    /* Has each surface that reads an answer ask again. */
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
        const call = serverCallOf(extension.manifest.id, method, args);

        return (await serverRequest(call.id, transport, 'extension.call', call)).result;
    });
}

/* The payload of a call of `server/`, with the project in front when it was made and the language a failure is worded in. */
function serverCallOf(id: string, method: string, args: unknown[]): RequestMap['extension.call']['payload'] {
    const projectId = useProject.getState().current?.projectId;

    return { id, method, args: heldCopy(args), language: i18next.language, ...(projectId === undefined ? {} : { projectId }) };
}

/* What `emit` of `server/` says, heard on the machine its calls go to, so an event comes from the `server/` a call just changed. */
function onServerMessages(id: string, transport: Transport, listener: (name: string, payload: unknown) => void): () => void {
    return followServerLink(id, transport, (link) =>
        link.on('extension.message', (message) => {
            if (message.id === id) {
                listener(message.name, message.payload);
            }
        })
    );
}

/*
 * The `.use()` of a server method suspends, so its answers are kept by what was asked. `reload` asks one again, and the link
 * coming back asks them all, a failure too, as each surface reads them.
 */
function serverClient(
    extension: LoadedExtension,
    transport: Pick<Transport, 'request' | 'connection' | 'status' | 'subscribeStatus'>,
    settle: Settle
): KeptServer {
    const listeners = new Set<() => void>();
    let version = 0;
    const answers = new KeptAnswers<ExtensionResult<unknown>>(() => {
        version += 1;

        for (const listener of listeners) {
            listener();
        }
    });
    const call = (method: string, args: unknown[]): Promise<ExtensionResult<unknown>> => callServer(extension, transport, settle, method, args);
    // With the project in front, which `server/` may answer by (`callerProject`).
    const keyOf = (method: string, args: unknown[]): string => JSON.stringify([useProject.getState().current?.projectId ?? null, method, args]);
    let open = transport.status === 'open';
    const stop = transport.subscribeStatus((status) => {
        const reopened = status === 'open' && !open;

        open = status === 'open';

        if (reopened) {
            answers.drop();
        }
    });
    const methodsFor = (reading: () => AnswerReader<ExtensionResult<unknown>>): object =>
        new Proxy(
            {},
            {
                get(_target, method) {
                    if (typeof method !== 'string') {
                        return undefined;
                    }

                    return Object.assign((...args: unknown[]) => call(method, args), {
                        use: (...args: unknown[]) => use(reading().read(keyOf(method, args), () => call(method, args))),
                        reload: (...args: unknown[]) => answers.reload(keyOf(method, args), () => call(method, args))
                    });
                }
            }
        );

    return {
        reads() {
            let reader = answers.reader();

            return {
                methods: methodsFor(() => reader),
                draw: () => (reader = answers.reader())
            };
        },
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        version: () => version,
        reloadAll: () => answers.drop(),
        stop
    };
}

/* Outside `definePanel`, since the React Compiler lifts a selector out of a component it finds there and loses the `kind` it reads. */
// oxlint-disable-next-line react/only-export-components -- Drawn only by the panels made here, and never hot-reloaded.
function PanelWithParams({ kind, Body }: { kind: string; Body: ComponentType<{ params: unknown }> }): ReactElement {
    const params = usePanelParams((state) => state.params[kind]);

    return <Body params={params} />;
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
    // A value the extension stored that was not kept, which a person would otherwise only miss after a reload.
    const storageFailed = (text: string): void => {
        reportFailure('useStorage')(text);
        useToasts.getState().show({ kind: 'error', title: i18next.t('shell:extensions.storageFailed', { name: extension.manifest.name }), description: text });
    };
    /*
     * Why a call came back without its answer, under the code an extension reads. A refusal is no throw, so the terminal
     * of `extension dev` is where a person still sees it. An argument of the wrong shape is the one thing that throws.
     */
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
        const full = pathInProject(path);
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
    // For a step after an await, which stops once the window moved or the load went.
    const stillOn = (scope: CallScope) => (): void => {
        assertScope(scope);
        assertLive();
    };
    const whileLive =
        <Args extends unknown[]>(run: (...args: Args) => void) =>
        (...args: Args): void => {
            if (live()) {
                run(...args);
            }
        };
    // One that throws or refuses would otherwise end whatever told it, and the listeners after it hear nothing.
    const tell = (what: string, listener: () => unknown): void => {
        if (live()) {
            runListener(listener, (e) => {
                reportFailure(what)(e instanceof Error ? e.message : String(e));
                console.error(`${what} of ${extension.manifest.name} failed`, e);
            });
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
    const surfaceOf = <Props extends object>(surface: Surface<Props>): ComponentType<Props & ExtensionSurfaceProps> =>
        surfaceFor(extension, surface, (transport, method, args) => callServer(extension, transport, settle, method, args));
    /*
     * A target drawn on the stage of this window, on the machine and project the call began on, or painted by its kind,
     * and taken as one document of `format` that `delivery` hands on. What the target and its kind read is asked first,
     * every part of it before anything is drawn. Every step up to `deliver` is refused once the window shows another
     * project or the extension went; `deliver` gets the same check for what comes after it.
     */
    const exportTarget = async <Props,>(
        call: 'render' | 'print',
        target: PublicClient.RenderTarget<Props>,
        options: PublicClient.PrintOptions & { width?: number; scale?: number; signal?: AbortSignal },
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
        const on = stillOn(scope);
        const between = (): void => {
            if (options.signal?.aborted === true) {
                throw new Refused('cancelled', RUN_STOPPED);
            }

            on();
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
                if (known !== 'svg' && exporter.onStage) {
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

            // Only a drawing, a diagram or a canvas of those renders to SVG, and `renderUnavailable` already refused the rest.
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
                          const answer = (slot as (context: object) => PublicClient.SlotAnswer)(toldTo(extension, context));

                          if (typeof answer !== 'object') {
                              return answer;
                          }

                          const { title, icon, disabled, badge, ...rest } = answer;

                          return {
                              ...rest,
                              ...(title === undefined ? {} : { title: say(title) }),
                              ...(icon === undefined ? {} : { icon: iconOf(icon, extension) }),
                              ...(disabled === undefined ? {} : { disabled: typeof disabled === 'boolean' ? disabled : say(disabled) }),
                              ...(badge === undefined ? {} : { badge: say(badge) })
                          };
                      }
            ])
        ) as SlotEntry['slots'];
    };
    /* The items of a menu with every title said. One is a handle this host made, a separator or a plain row, whatever the slot. */
    const menuSaid = (items: readonly PublicClient.MenuItem[]): readonly SlotMenuItem[] =>
        items.map((item) => {
            if (item === 'separator' || !('title' in item)) {
                return item as SlotMenuItem;
            }

            return 'items' in item
                ? { title: say(item.title), items: menuSaid(item.items) }
                : { title: say(item.title), run: () => item.run(), ...(item.checked === undefined ? {} : { checked: item.checked }) };
        });
    const useServerEvent = <Payload,>(name: string, listener: (payload: Payload) => void): void => {
        const extensionNow = useExtension();
        const { transport } = useServerMachine(extensionNow.manifest.id);
        // A listener written inline is another one each draw, so it is read when the event comes rather than followed anew.
        const heard = useEffectEvent((payload: unknown): void => {
            // What `emit` was given in `server/`, which only the extension knows the shape of.
            tell(`useServerEvent ${name}`, () => listener(payload as Payload));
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
    /* Disposes with the extension, or earlier through what this answers, which then leaves nothing held. */
    const hold = (dispose: () => void): (() => void) => {
        if (!live()) {
            dispose();

            return () => undefined;
        }

        extension.disposers.push(dispose);

        return () => {
            const at = extension.disposers.indexOf(dispose);

            if (at !== -1) {
                extension.disposers.splice(at, 1);
                dispose();
            }
        };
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

        return hold(() => {
            stopWindow();
            stopEndpoints();
            stopListening();
        });
    };
    // Each machine runs `server/` of its own, so only the one in front is heard, as `useServerEvent` hears it.
    const onServerEvent = <Payload,>(name: string, listener: (payload: Payload) => void): (() => void) =>
        followMachineInFront((link) =>
            onServerMessages(id, link, (said, payload) => {
                if (said === name) {
                    tell(`onServerEvent ${name}`, () => listener(payload as Payload));
                }
            })
        );
    /*
     * A key a machine keeps: `machine` on the one that runs `server/`, which reads it with `storage.machine`, `project` on the
     * machine in front, under the project in front when it is called, each as `useStorage` keeps it in that scope. `watch`
     * follows both.
     */
    const machineStore = (scope: 'machine' | 'project'): PublicClient.KeyStore => {
        const prefix = (): string => (scope === 'project' ? projectKeyPrefix(currentProjectId()) : '');
        const ask = <Type extends 'extension.storageGet' | 'extension.storageSet' | 'extension.storageKeys'>(
            type: Type,
            payload: ReadRequestMap[Type]['payload']
        ): Promise<ReadRequestMap[Type]['result']> => {
            const { link } = callScope();

            return scope === 'project' ? extensionRequest(link, type, payload) : serverRequest(id, link, type, payload);
        };
        // Held to what an extension may name before anything is asked of the machine.
        const keptAs = (call: string, key: string): string => {
            assertStorageKey(`storage.${scope}.${call}`, key);

            return `${prefix()}${key}`;
        };

        return {
            get: <Value,>(key: string) =>
                settle(`storage.${scope}.get`, async () => {
                    const kept = keptAs('get', key);
                    const { value } = await ask('extension.storageGet', { id, key: kept });

                    return value as Value | undefined;
                }),
            set: <Value,>(key: string, value: Value) =>
                settle(`storage.${scope}.set`, async () => {
                    const kept = keptAs('set', key);
                    const held = heldCopy(value) as PublicClient.Json;

                    await ask('extension.storageSet', { id, key: kept, value: held });
                }),
            // A key set to nothing is gone, as `useStorage` drops one set to undefined.
            delete: (key: string) =>
                settle(`storage.${scope}.delete`, async () => {
                    const kept = keptAs('delete', key);

                    await ask('extension.storageSet', { id, key: kept });
                }),
            keys: () =>
                settle(`storage.${scope}.keys`, async () => {
                    const projectId = scope === 'project' ? currentProjectId() : null;
                    const { keys } = await ask('extension.storageKeys', { id });

                    return extensionKeysIn(keys, projectId);
                }),
            watch(key: string, listener: () => void): () => void {
                assertStorageKey(`storage.${scope}.watch`, key);

                const onLink = (link: Transport): (() => void) =>
                    link.on('extension.storageChanged', (change) => {
                        const projectId = useProject.getState().current?.projectId;
                        const kept = scope === 'machine' ? key : projectId === undefined ? null : `${projectKeyPrefix(projectId)}${key}`;

                        if (change.id === id && change.key === kept) {
                            tell(`storage.${scope}.watch`, listener);
                        }
                    });

                return followMachineInFront((link) => (scope === 'project' ? onLink(link) : followServerLink(id, link, onLink)));
            }
        };
    };
    // The toasts this load was handed, so `saveFile` turns no toast of another extension or an earlier load into a save.
    const busyToasts = new WeakMap<PublicClient.BusyToast, OpenBusyToast>();
    // The words this load asked for and no `locales/` has, so an author reads each of them once.
    const missing = new Set<string>();
    const say = (text: ExtensionText): string =>
        said(extension, text, (key) => {
            if (!missing.has(key)) {
                missing.add(key);
                reportFailure('locales')(`there is no word ${key}`);
            }
        });
    /*
     * Someone else's code Ruimte runs for a person, whose throw is shown to them: the words of an `ExtensionError` in the
     * language in front, where its own message is only the key of them.
     */
    const worded =
        <Args extends unknown[], Answer>(run: (...args: Args) => Answer | Promise<Answer>) =>
        async (...args: Args): Promise<Answer> => {
            try {
                return await run(...args);
            } catch (e) {
                throw e instanceof ExtensionError && typeof e.text !== 'string' ? new Error(say(e.text), { cause: e }) : e;
            }
        };
    // What is made again once a person picks another language: each contribution that says something.
    const spokenItems = new Set<() => void>();
    const speakAgain = (): void => {
        void speak(extension).then(() => {
            if (live()) {
                spokenItems.forEach((again) => again());
            }
        });
    };
    const owner = { id, builtIn: extension.builtIn === true };

    /*
     * Contributes an item until the extension goes. One with words in it comes as a function, which is asked again for
     * every language, so what draws it reads plain strings; a component is made outside of it, or it would mount anew.
     */
    const add = <Kind extends Parameters<typeof contribute>[0]>(
        kind: Kind,
        item: Parameters<typeof contribute<Kind>>[1] | (() => Parameters<typeof contribute<Kind>>[1])
    ): { again(): void } => {
        if (!live()) {
            return { again: () => undefined };
        }

        const make = typeof item === 'function' ? item : () => item;
        let dispose = contribute(kind, make(), owner);
        const again = (): void => {
            dispose = contribute(kind, make(), owner);
        };

        if (typeof item === 'function') {
            if (spokenItems.size === 0) {
                i18next.on('languageChanged', speakAgain);
                hold(() => i18next.off('languageChanged', speakAgain));
            }

            spokenItems.add(again);
        }

        extension.disposers.push(() => {
            spokenItems.delete(again);
            dispose();
        });

        return { again: whileLive(again) };
    };
    const callHost: ProjectCallHost = {
        id,
        name: extension.manifest.name,
        settle,
        attempt,
        hold,
        whileLive,
        live,
        assertLive,
        reportFailure,
        tell,
        checkOnMachine,
        readOnMachine,
        may: (permission) => hasPermission(extension, permission)
    };

    const api = {
        definePanel<Params>(panel: { id: string; title: ExtensionText; icon?: string; minWidth?: number } & Surface<{ params: Params }>) {
            assertLazy(panel, `definePanel ${panel.id}`);

            const kind = `extension:${id}/${panel.id}` as const;
            const Body = surfaceOf(panel) as ComponentType<{ params: Params | undefined }>;
            let title: ExtensionText = panel.title;
            let badge: string | null = null;
            const ExtensionPanel = (): ReactElement => <PanelWithParams kind={kind} Body={Body as ComponentType<{ params: unknown }>} />;
            const icon = iconOf(panel.icon, extension);
            const { again } = add('panels', () => {
                const shown = say(title);
                const count = badge;

                return {
                    kind,
                    icon,
                    minWidth: panel.minWidth ?? 280,
                    toolbar: true,
                    group: 'extensions',
                    label: () => (count === null ? shown : `${shown} (${count})`),
                    badge: () => count,
                    component: ExtensionPanel
                };
            });

            return {
                open: whileLive((params?: Params) => {
                    usePanelParams.setState(({ params: all }) => ({ params: { ...all, [kind]: params } }));
                    useUi.getState().setPanel({ open: true, kind });
                }),
                // One panel shows at a time, and another one a person has open is not this extension's to close.
                close: whileLive(() => {
                    if (useUi.getState().panel.kind === kind) {
                        useUi.getState().setPanel({ open: false });
                    }
                }),
                setBadge: whileLive((text: string | null) => {
                    badge = text;
                    again();
                }),
                setTitle: whileLive((next: ExtensionText) => {
                    title = next;
                    again();
                })
            };
        },
        defineSidebarCard(card: { id: string; title: ExtensionText; component: LazyComponent }) {
            assertLazy(card, `defineSidebarCard ${card.id}`);

            const component = surfaceOf(card) as ComponentType;

            add('sidebarCards', () => ({ id: `${id}/${card.id}`, title: say(card.title), component }));
        },
        defineView<Params>(view: { id: string; title: ExtensionText; icon?: string } & Surface<{ params: Params }>) {
            assertLazy(view, `defineView ${view.id}`);

            const open = whileLive((params?: Params) => {
                useDocument.getState().addExtensionView(say(view.title), id, view.id, params);
            });

            const icon = iconOf(view.icon, extension);
            const component = surfaceOf(view) as ComponentType<{ params: unknown }>;

            add('extensionViews', () => ({ id: `${id}/${view.id}`, title: say(view.title), icon, component, open: () => open() }));
            add('commands', () => ({
                id: `extension:${id}/view/${view.id}`,
                title: i18next.t('shell:extensions.newView', { name: say(view.title) }),
                run: open
            }));

            return { open };
        },
        defineNode<Data>(
            node: {
                id: string;
                title: ExtensionText;
                icon?: string;
                size?: { width: number; height: number };
                initialData?: Data | (() => Data);
                dataVersion?: number;
                migrate?: (stored: PublicClient.Json, from: number) => Data;
                addFrom?: PublicSlots;
            } & Surface<NodeLayerProps>
        ) {
            assertLazy(node, `defineNode ${node.id}`);

            const { migrate, dataVersion } = node;
            const surface: Surface<NodeLayerProps> =
                'component' in node && migrate !== undefined && dataVersion !== undefined
                    ? { component: migratedNode(node.component, dataVersion, migrate as (stored: unknown, from: number) => unknown) }
                    : node;
            const size = node.size ?? NEW_NODE_SIZE;
            const initialData = (): unknown => startingData(node.initialData);
            const icon = iconOf(node.icon, extension);
            const component = surfaceOf(surface);
            const slots = slotsOf(node.addFrom ?? { canvasMenu: true, commandPalette: true });

            add('extensionNodes', () => ({
                id: `${id}/${node.id}`,
                title: say(node.title),
                icon,
                component,
                size,
                initialData,
                ...(dataVersion === undefined ? {} : { dataVersion })
            }));
            // Adding is an action like any other, so an extension chooses where it shows; by default where a person adds nodes.
            add('slotEntries', () => ({
                id: `${id}/node/${node.id}`,
                kind: 'action',
                title: say(node.title),
                addsNode: true,
                icon,
                slots,
                run: (context) => {
                    focusedCanvas()
                        .getState()
                        .addExtensionNode(
                            id,
                            node.id,
                            say(node.title),
                            size,
                            initialData(),
                            node.dataVersion,
                            (context as { at?: { x: number; y: number } }).at
                        );
                }
            }));
        },
        defineCanvasOverlay(overlay: { id: string; component: LazyComponent | LazyComponent<NodeLayerProps>; space?: 'screen' | 'canvas' | 'node' }) {
            assertLazy(overlay, `defineCanvasOverlay ${overlay.id}`);

            // The props are those of its space, which the canvas hands it: `node` for a node's layer, none otherwise.
            const Body = surfaceOf(overlay as Surface<object>) as ComponentType;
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
            title: ExtensionText;
            extensions: string[];
            component: LazyComponent<{ file: PublicClient.FileInfo & { text: string | null } }>;
        }) {
            assertLazy(viewer, `defineFileViewer ${viewer.id}`);
            assertFileExtensions(`defineFileViewer ${viewer.id}`, viewer.extensions);

            const component = surfaceOf(viewer) as ComponentType<{ file: PublicClient.FileInfo & { text: string | null } }>;

            add('fileViewers', () => ({
                id: `${id}/${viewer.id}`,
                title: say(viewer.title),
                extensions: viewer.extensions.map((name) => name.toLowerCase()),
                // Read again on the machine as a read of the extension is, so a viewer sees no file outside the project, `.git` or `.ruimte`.
                readText: (path: string) =>
                    orNull(
                        'extension.fileView',
                        (async () => (await extensionRequest(callScope().link, 'extension.fileView', { id, projectId: currentProjectId(), path })).text)()
                    ),
                component
            }));
        },
        defineMarkdownBlock(block: { language: string; component: LazyComponent<{ source: string }> }) {
            assertLazy(block, `defineMarkdownBlock ${block.language}`);
            add('markdownBlocks', {
                id: `${id}/${block.language}`,
                language: block.language,
                component: surfaceOf(block) as ComponentType<{ source: string }>
            });
        },
        defineOverlay<Params, Result>(overlay: {
            id: string;
            title: ExtensionText;
            size?: 'sm';
            component: LazyComponent<{ params: Params; close: (result?: Result) => void }>;
        }) {
            assertLazy(overlay, `defineOverlay ${overlay.id}`);

            const component = surfaceOf(overlay) as unknown as OpenOverlay['component'];
            const closers = new Set<(result?: unknown) => void>();

            hold(() => closers.forEach((close) => close()));

            return {
                open(params: Params): Promise<Result | null> {
                    if (!live()) {
                        return Promise.resolve(null);
                    }

                    const { result, close } = openOverlay({ title: say(overlay.title), size: overlay.size, component, params });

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
                component: surfaceOf(result) as ComponentType<{ call: { name: string; input: unknown; output: string | null; state: string } }>
            });
        },
        definePaletteSource(source: {
            id: string;
            title: ExtensionText;
            search: (
                query: string,
                context: PublicClient.BaseContext
            ) => Promise<readonly { id: string; title: ExtensionText; detail?: ExtensionText; run: () => void | Promise<void> }[]>;
        }) {
            add('paletteSources', () => ({
                id: `${id}/${source.id}`,
                title: say(source.title),
                search: async (query) =>
                    (await source.search(query, baseContext())).map((row) => ({
                        id: row.id,
                        title: say(row.title),
                        ...(row.detail === undefined ? {} : { detail: say(row.detail) }),
                        run: worded(() => row.run())
                    })),
                onFailure: reportFailure(source.id)
            }));
        },
        defineDiffViewer(viewer: {
            id: string;
            title: ExtensionText;
            extensions: string[];
            component: LazyComponent<{ file: PublicClient.FileInfo; diff: string }>;
        }) {
            assertLazy(viewer, `defineDiffViewer ${viewer.id}`);
            assertFileExtensions(`defineDiffViewer ${viewer.id}`, viewer.extensions);

            const component = surfaceOf(viewer) as ComponentType<{ file: PublicClient.FileInfo; diff: string }>;

            add('diffViewers', () => ({
                id: `${id}/${viewer.id}`,
                title: say(viewer.title),
                extensions: viewer.extensions.map((name) => name.toLowerCase()),
                component
            }));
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
            provide: (
                file: PublicClient.FileInfo,
                context: PublicClient.BaseContext
            ) => PublicClient.EditorDecoration[] | Promise<PublicClient.EditorDecoration[]>;
        }) {
            mayProvide('defineEditorDecoration', decoration.id);

            const listeners = new Set<() => void>();

            add('editorDecorations', {
                id: `${id}/${decoration.id}`,
                // Only the file goes to the extension, and only marks of the fixed set come back.
                provide: async (file) => (live() ? editorDecorationsOf(await decoration.provide({ ...file }, baseContext())) : []),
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
            run: (input: Input, context: PublicClient.BaseContext) => string | Promise<string>;
        }) {
            add('voiceActions', {
                id: `${id}/${action.id}`,
                description: action.description,
                parameters: action.parameters ?? { type: 'object', properties: {} },
                // Filled by the model after `parameters`, the shape the extension typed `Input` by.
                run: worded((input: unknown) => action.run(input as Input, baseContext()))
            });
        },
        defineTemplate(template: {
            id: string;
            title: ExtensionText;
            icon?: string;
            create: (context: PublicClient.BaseContext & { at: { x: number; y: number } }) => void | Promise<void>;
        }) {
            const icon = template.icon === undefined ? undefined : iconOf(template.icon, extension);

            add('slotEntries', () => ({
                id: `${id}/template/${template.id}`,
                kind: 'action',
                addsNode: true,
                title: say(template.title),
                ...(icon === undefined ? {} : { icon }),
                slots: { canvasMenu: true },
                // The canvas menu tells a template where it was opened.
                run: worded(template.create as (context: object) => void | Promise<void>),
                onFailure: reportFailure(template.id)
            }));
        },
        defineCommand(command: { id: string; title: ExtensionText; run: (context: PublicClient.BaseContext) => void | Promise<void> }) {
            add('commands', () => ({
                id: `extension:${id}/${command.id}`,
                title: say(command.title),
                run: worded(() => command.run(baseContext())),
                onFailure: reportFailure(command.id)
            }));
        },
        defineExtensionSettings(
            settings:
                | { component: LazyComponent; keywords?: string[]; section?: PublicClient.SettingsSection }
                | { fields: PublicClient.ExtensionSettingField[] }
                | { groups: PublicClient.SettingGroup<PublicClient.ExtensionSettingField>[] }
                | { tabs: PublicClient.SettingsTab[] }
        ) {
            if ('tabs' in settings) {
                const problem = settingsTabsProblem(settings.tabs);

                if (problem !== null) {
                    throw new TypeError(`defineExtensionSettings ${id}: ${problem}`);
                }

                const written = settings.tabs.map((tab) => {
                    if ('component' in tab) {
                        assertLazy(tab, `defineExtensionSettings ${id}, tab ${tab.id}`);

                        return { tab, groupsSaid: () => [], component: surfaceOf(tab) as ComponentType };
                    }

                    const groups = 'groups' in tab ? tab.groups : [{ fields: tab.fields }];

                    return { tab, groupsSaid: fieldGroups(`defineExtensionSettings ${id}`, groups), component: null };
                });

                add('extensionSchemas', () => {
                    const tabs = written.map(({ tab, groupsSaid, component }) => ({
                        id: tab.id,
                        label: say(tab.label),
                        groups: groupsSaid(say),
                        component
                    }));

                    return { id, groups: [], tabs, fields: tabs.flatMap((tab) => tab.groups.flatMap((group) => group.fields)) };
                });

                return;
            }

            if ('fields' in settings || 'groups' in settings) {
                const groupsSaid = fieldGroups(`defineExtensionSettings ${id}`, 'groups' in settings ? settings.groups : [{ fields: settings.fields }]);

                add('extensionSchemas', () => {
                    const groups = groupsSaid(say);

                    return { id, groups, tabs: [], fields: groups.flatMap((group) => group.fields) };
                });

                return;
            }

            assertLazy(settings, `defineExtensionSettings ${id}`);

            const component = surfaceOf(settings) as ComponentType;
            const { section } = settings;

            if (section !== undefined && section.group !== 'workspace' && section.group !== 'ai') {
                throw new TypeError(`defineExtensionSettings ${id}: a section stands in the group workspace or ai`);
            }

            if (section !== undefined && grantsSettingsSection(extension)) {
                const words = wordsNamespaceOf(id);

                hold(followSectionInI18next(extension, section));

                add('settingsSections', {
                    id,
                    icon: iconOf(section.icon, extension),
                    group: section.group,
                    ...(section.after === undefined ? {} : { after: section.after }),
                    labelKey: `${words}:label`,
                    descriptionKey: `${words}:description`,
                    component,
                    search: (section.search ?? []).map((row, i) => ({
                        id: row.id,
                        label: `${words}:search.${i}.label`,
                        description: `${words}:search.${i}.description`
                    }))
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
        defineProjectSettings(settings: PublicClient.ProjectSettingsSection) {
            mayProvide('defineProjectSettings', settings.id);

            const groupsSaid = fieldGroups(`defineProjectSettings ${settings.id}`, 'groups' in settings ? settings.groups : [{ fields: settings.fields }]);
            const sectionId = `${id}/${settings.id}`;
            const icon = iconOf(settings.icon, extension);
            const ExtensionProjectSettings = (): ReactElement => <ProjectSchemaSettings id={sectionId} />;

            add('projectSettings', () => {
                const groups = groupsSaid(say);

                return {
                    id: sectionId,
                    extension: id,
                    icon,
                    title: settings.title === undefined ? extension.manifest.name : say(settings.title),
                    description: settings.description === undefined ? saidDescription(extension) : say(settings.description),
                    groups,
                    fields: groups.flatMap((group) => group.fields),
                    component: ExtensionProjectSettings
                };
            });
        },
        defineAction(action: {
            id: string;
            title: ExtensionText;
            icon?: string;
            shortcut?: string;
            slots?: PublicSlots;
            run: (context: never) => void | Promise<void>;
        }) {
            if (action.shortcut !== undefined) {
                assertShortcut(action.shortcut);
            }

            const actionId = `${id}/${action.id}`;
            const icon = action.icon === undefined ? undefined : iconOf(action.icon, extension);
            const slots = slotsOf(action.slots ?? {});
            const entry = (): SlotEntry => ({
                id: actionId,
                kind: 'action',
                title: say(action.title),
                ...(icon === undefined ? {} : { icon }),
                ...(action.shortcut === undefined ? {} : { shortcut: action.shortcut }),
                slots,
                run: worded((context: object) => action.run(toldTo(extension, context) as never)),
                onFailure: reportFailure(action.id)
            });

            add('slotEntries', entry);

            return {
                actionId,
                run: (context?: object) => (live() ? runAction(entry(), { ...baseContext(), ...context }, 'code') : Promise.resolve()),
                useRunning: () => useActionRuns((state) => state.runs.some((run) => run.actionId === actionId))
            };
        },
        defineMenu<Place extends PublicClient.SlotName>(menu: {
            id: string;
            title: ExtensionText;
            icon?: string;
            slots: PublicClient.Slots<Place>;
            items: PublicClient.MenuItem[] | ((context: PublicClient.ContextOf<Place>) => PublicClient.MenuItem[]);
        }) {
            const { items } = menu;
            const icon = menu.icon === undefined ? undefined : iconOf(menu.icon, extension);
            const slots = slotsOf(menu.slots as PublicSlots);

            add('slotEntries', () => ({
                id: `${id}/${menu.id}`,
                kind: 'menu',
                title: say(menu.title),
                ...(icon === undefined ? {} : { icon }),
                slots,
                items: typeof items === 'function' ? (context: object) => menuSaid(items(toldTo(extension, context) as never)) : menuSaid(items),
                onFailure: reportFailure(menu.id)
            }));
        },
        defineWidget<Place extends PublicClient.SlotName>(widget: {
            id: string;
            slots: PublicClient.Slots<Place>;
            component: LazyComponent<{ context: PublicClient.ContextOf<Place> }>;
        }) {
            assertLazy(widget, `defineWidget ${widget.id}`);

            const Body = surfaceOf(widget) as ComponentType<{ context: object; nodeId?: string | undefined }>;

            add('slotEntries', {
                id: `${id}/${widget.id}`,
                kind: 'widget',
                title: widget.id,
                slots: slotsOf(widget.slots as PublicSlots),
                component: function ExtensionWidget(props: { context: object; nodeId?: string | undefined }) {
                    return <Body {...props} context={toldTo(extension, props.context)} />;
                },
                onFailure: reportFailure(widget.id)
            });
        },
        useServer<Server>(options: { reloadOn?: readonly string[] } = {}): ServerClient<Server> {
            const extensionNow = useExtension();
            const { transport } = useServerMachine(extensionNow.manifest.id);
            const reloadOn = (options.reloadOn ?? []).join('\n');
            // Kept per machine, or `.use()` would ask again on every render and never settle.
            let server = servers.get(transport);

            if (server === undefined) {
                const kept = serverClient(extensionNow, transport, settle);

                server = kept;
                servers.set(transport, kept);
                hold(kept.stop);
            }

            // Drawn again when a kept answer is dropped, so `.use()` asks once more, and for another project, which an answer may be about.
            useSyncExternalStore(server.subscribe, server.version);
            useProject((state) => state.current?.projectId);

            const kept = server;
            // The methods stay the same ones for a component, which may hand them on or name them in a list of dependencies.
            const reads = useMemo(() => kept.reads(), [kept]);
            const reader = reads.draw();

            useEffect(() => reader.hold(), [reader]);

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

            return reads.methods as ServerClient<Server>;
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
                void orNull('usage.limits', transport.request('usage.limits', {})).then((next) => {
                    if (current && next !== null) {
                        setLimits(next);
                    }
                });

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
        useNodeData<Data>(): [Data, (next: Data | ((last: Data) => Data)) => boolean] {
            const nodeId = useContext(NodeContext);

            if (nodeId === null) {
                throw new Error('useNodeData only works in a node');
            }

            const data = useCanvas((state) => state.nodes[nodeId]?.raw?.data) as Data;
            const write = nodeDataSetter(useCanvasStore(), nodeId, data);

            return [data, (next) => live() && write(next)];
        },
        useStorage<Value>(key: string, initial: Value, scope: PublicClient.StorageScope): [Value, (next: Value | ((last: Value) => Value)) => void] {
            if (scope !== 'computer' && scope !== 'project' && scope !== 'machine') {
                throw new TypeError(`useStorage ${key}: scope is computer, project or machine`);
            }

            assertStorageKey('useStorage', key);

            const extensionNow = useExtension();
            const full = computerKey(extensionNow.manifest.id, key);
            const local = useExtensionStorage(full, initial);
            const ofProject = useFocusedMachine();
            const ofServer = useServerStorage(extensionNow.manifest.id);
            const { link, endpointId } = scope === 'machine' ? ofServer : { link: ofProject.transport, endpointId: ofProject.endpointId };
            const projectId = useProject((state) => state.current?.projectId ?? '');
            const remoteKey = scope === 'computer' ? null : scope === 'project' ? `${projectKeyPrefix(projectId)}${key}` : key;
            const remote = useMachineStorage(link, endpointId, extensionNow.manifest.id, remoteKey, initial, storageFailed);
            const writeLocal = (next: Value | ((last: Value) => Value)): void => {
                const last = readExtensionStorage(full);
                const value = typeof next === 'function' ? (next as (last: Value) => Value)(last === undefined ? initial : (last as Value)) : next;

                if (!writeExtensionStorage(full, value)) {
                    storageFailed(`storage ${key}: this computer refused to keep it`);
                }
            };

            return scope === 'computer' ? [local, whileLive(writeLocal)] : [remote[0], whileLive(remote[1])];
        },
        useProject() {
            return projectInfoOf(useProject((state) => state.current));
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
        useEditorSelection() {
            hookPermission(useExtension(), 'useEditorSelection');

            return useSelectionInFront();
        },
        useSetting<Value>(key: string): Value {
            const extensionNow = useExtension();
            const fields = useContributions((state) => state.extensionSchemas.find((schema) => schema.id === extensionNow.manifest.id)?.fields);
            const field = fields?.find((each) => each.key === key);
            const { link, endpointId } = useServerStorage(extensionNow.manifest.id);
            const onMachine = field?.scope === 'machine';
            const local = useExtensionStorage(settingKey(extensionNow.manifest.id, key), field?.default);
            const [remote] = useMachineStorage(
                link,
                endpointId,
                extensionNow.manifest.id,
                onMachine ? machineSettingKey(key) : null,
                field?.default,
                storageFailed
            );

            return (onMachine ? remote : local) as Value;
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
            const View = documentViews().file;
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
        Markdown({ text }: { text: string }) {
            const View = documentViews().markdown;
            const folder = useProject((state) => state.current?.folder ?? null);

            return (
                <Suspense fallback={<span data-render-pending="the markdown" />}>
                    <View text={text} folder={folder} read={readDocumentFile} />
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
            return useNodeInViewport(node.id);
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
            return useDocument((state) => state.views)
                .filter((view) => !isHiddenView(view))
                .map(extensionViewInfo);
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
        useEvent<Name extends keyof PublicClient.ClientEvents>(name: Name, listener: (event: PublicClient.ClientEvents[Name]) => void) {
            const extensionNow = useReader(extension);
            // Read when the event comes, since following it anew for a listener written inline would tell of the open project on every draw.
            const heard = useEffectEvent((event: PublicClient.ClientEvents[Name]): void =>
                tell(`useEvent ${name}`, () => listener(readableBy(extensionNow, event)))
            );

            useEffect(() => {
                const refusal = eventRefusal(extensionNow, name);

                if (refusal !== null) {
                    reportFailure(`useEvent ${name}`)(refusal);

                    return undefined;
                }

                return onExtensionEvent(id, name, (event) => heard(event));
            }, [extensionNow, name]);
        },
        // Stopped with the extension too, or one turned off or built again keeps listening.
        onEvent<Name extends keyof PublicClient.ClientEvents>(name: Name, listener: (event: PublicClient.ClientEvents[Name]) => void): () => void {
            const refusal = eventRefusal(extension, name);

            if (refusal !== null) {
                reportFailure(`onEvent ${name}`)(refusal);

                return () => undefined;
            }
            return hold(onExtensionEvent(id, name, (event) => tell(`onEvent ${name}`, () => listener(readableBy(extension, event)))));
        },
        useAgents() {
            hookPermission(useExtension(), 'useAgents');

            return useProjectAgents();
        },
        storage: {
            computer: {
                // A promise like every other store, though this computer answers at once.
                get: <Value,>(key: string) =>
                    settle('storage.computer.get', () => {
                        assertStorageKey('storage.computer.get', key);

                        return readExtensionStorage(computerKey(id, key)) as Value | undefined;
                    }),
                set: <Value,>(key: string, value: Value) =>
                    settle('storage.computer.set', () => {
                        assertStorageKey('storage.computer.set', key);

                        if (!writeExtensionStorage(computerKey(id, key), value)) {
                            throw new Refused('limit', `storage ${key}: this computer refused to keep it`);
                        }
                    }),
                delete: (key: string) =>
                    settle('storage.computer.delete', () => {
                        assertStorageKey('storage.computer.delete', key);
                        removeExtensionStorage(computerKey(id, key));
                    }),
                keys: () => settle('storage.computer.keys', () => computerKeys(id)),
                watch(key: string, listener: () => void): () => void {
                    assertStorageKey('storage.computer.watch', key);

                    return hold(watchExtensionStorage(computerKey(id, key), () => tell('storage.computer.watch', listener)));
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
                work: { title: ExtensionText; nodes?: { id: string }[]; toast?: boolean },
                run: (signal: AbortSignal, toast?: PublicClient.BusyToast) => Value | Promise<Value>
            ) {
                assertLive();

                const tracked = { actionId: null, title: say(work.title), nodeIds: (work.nodes ?? []).map((node) => node.id) };

                if (work.toast !== true) {
                    return trackRun(tracked, (signal) => run(signal));
                }

                const toast = openBusyToast(say(work.title), say);
                busyToasts.set(toast.handle, toast);
                const close = hold(toast.close);

                try {
                    return await trackRun(tracked, (signal) => run(signal, toast.handle));
                } finally {
                    close();
                }
            },
            notify: whileLive((text: ExtensionText, options?: { tone?: 'neutral' | 'error'; action?: { title: ExtensionText; run: () => void } }) => {
                useToasts.getState().show({
                    kind: options?.tone === 'error' ? 'error' : 'success',
                    title: say(text),
                    ...(options?.action === undefined ? {} : { action: { label: say(options.action.title), run: options.action.run } })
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
            render<Props = {}>(target: PublicClient.RenderTarget<Props>, options: PublicClient.RenderOptions) {
                assertShape(renderProblem(target, options));

                // The document itself needs no shell, so a browser makes an HTML one as well.
                return settle('host.render', () => untilAborted(options.signal, () => exportTarget('render', target, options, options.format, renderDelivery)));
            },
            print<Props = {}>(target: PublicClient.RenderTarget<Props>, options?: PublicClient.PrintOptions) {
                assertShape(printProblem(target, options));

                // Taken as for a PDF, since the same render window prints it; what the person did in the dialog is the answer.
                // Light unless asked otherwise: a dark window would fill every sheet with ink.
                return settle('host.print', async () => {
                    let printed = true;
                    const delivery = (): Delivery =>
                        printDelivery(() => {
                            printed = false;
                        });

                    await exportTarget('print', target, { ...options, theme: options?.theme ?? 'light' }, 'pdf', delivery);

                    return printed;
                });
            },
            openSettings: whileLive(() => {
                const own = useContributions.getState().settingsSections.some((section) => section.id === id);

                useUi.getState().setSettings({ open: true, section: own ? id : 'extensions' });
            }),
            confirm: async ({ title, body, danger }: { title: ExtensionText; body: ExtensionText; danger?: boolean }) =>
                (await ask({ title: say(title), body: say(body), ...(danger === undefined ? {} : { danger }) })) !== null,
            prompt: ({ title, placeholder, initial, masked }: { title: ExtensionText; placeholder?: ExtensionText; initial?: string; masked?: boolean }) =>
                ask({
                    title: say(title),
                    field: {
                        ...(placeholder === undefined ? {} : { placeholder: say(placeholder) }),
                        ...(initial === undefined ? {} : { initial }),
                        ...(masked === true ? { masked } : {})
                    }
                }),
            async pick<Item>({ title, items, label }: { title: ExtensionText; items: readonly Item[]; label: (item: Item) => ExtensionText }) {
                // As they were when it asked, whatever the extension does with its array while the person thinks.
                const asked = [...items];
                const answer = await ask({ title: say(title), choices: asked.map((item) => say(label(item))) });

                return answer === null ? null : (asked[Number(answer)] ?? null);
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
        currentProject() {
            const { current } = useProject.getState();

            return current === null ? null : projectInfoOf(current);
        },
        inProject: ({ id: projectId }) => projectAreasOf(callHost, projectId),
        ExtensionError,
        ...projectAreas(callHost)
        // Held to the public types, so a change to one side breaks the check rather than an extension.
    } satisfies typeof PublicClient;

    return withKnownOptions('client', api);
}
