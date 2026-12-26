import { Button, EmptyState, Icon, Menu, PromptDialog, Segmented, Separator, ZoomControls, useNow } from '@adecore/ui';
import { formatAgo } from '@adecore/ui/format';
import type { ChatAttachmentUpload, FsEntry } from '@ruimte/contracts';
import { ChevronDown, FileCode2, MessageSquarePlus, MousePointer2, PenLine, Send, SquareMousePointer, Trash2, TriangleAlert } from 'lucide-react';
import { useContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import type { Camera } from '@/canvas-model/math';
import { useFolderWatch } from '@/controllers/fs-watch';
import { createBoardCamera } from '@/design/board-camera';
import { editsAfter, editsCss, editsOf, withEdits, withTweakValues, type DesignEdits } from '@/design/design-file';
import { bakePrompt, commentsPrompt, drawPrompt, textEditPrompt, type DesignComment } from '@/design/design-messages';
import {
    changeReaches,
    designFiles,
    designScope,
    listingOf,
    pageMtime,
    pageName,
    pagesByChange,
    scopedListingAfter,
    type ScopedListing
} from '@/design/design-page';
import {
    DESIGN_METHODS,
    designMessage,
    designPageMessage,
    tweaksOf,
    type DesignElement,
    type DesignTool,
    type Tweaks,
    type TweakValue
} from '@/design/design-protocol';
import { listDesignFolder, readDesignAsset, readDesignText, rewriteDesignFile } from '@/design/design-read';
import { runtimeAssets } from '@/design/design-runtime';
import { DesignCommentPopover } from '@/design/DesignCommentPopover';
import { DesignDrawLayer } from '@/design/DesignDrawLayer';
import { DesignEditPanel } from '@/design/DesignEditPanel';
import { DesignPageFrame } from '@/design/DesignPageFrame';
import { DesignTweaks } from '@/design/DesignTweaks';
import { useEndpointId } from '@/state/current-endpoint';
import { designPageKey, useDesignChat, type PageFollow } from '@/state/design-chat';
import { useToasts } from '@/state/toasts';
import { CellViewContext } from '@/state/workspace-stores';
import { isSpaceDown, subscribeSpacePan } from '@/surface/canvas/space-pan';
import { focusCellOfView } from '@/surface/guest-focus';
import { NodeNotice } from '@/surface/nodes/NodeNotice';
import { DesignScene } from '@/ui/EmptyScenes';
import { useTransport } from '@/workspace/context';

const MINUTE_MS = 60_000;
const NO_COMMENTS: readonly DesignComment[] = [];

const TOOL_ICONS = { view: MousePointer2, comment: MessageSquarePlus, edit: SquareMousePointer, draw: PenLine } as const;

function pinsOf(comments: readonly DesignComment[]): { selector: string; number: number }[] {
    return comments.map((comment, index) => ({ selector: comment.element.selector, number: index + 1 }));
}

/*
 * The tweaks of a page that opened again: a value a person set and did not save stays over what the
 * page declares, as long as the page still declares that tweak with a value of its kind.
 */
function heldTweakValues(declared: Tweaks | null, held: Readonly<Record<string, TweakValue>>): { values: Record<string, TweakValue>; changed: boolean } {
    if (declared === null) {
        return { values: {}, changed: false };
    }

    let changed = false;

    const values = Object.fromEntries(
        Object.entries(declared).map(([name, tweak]) => {
            const value = held[name];

            if (value === undefined || typeof value !== typeof tweak.value) {
                return [name, tweak.value];
            }

            changed ||= value !== tweak.value;

            return [name, value];
        })
    );

    return { values, changed };
}

interface StageProps {
    designId: string;
    chatId: string;
    folder: string;
    watched: string;
    /* The one page a card on a canvas shows, which offers no other; absent, the bar picks among them all. */
    pinned?: string;
    /* How the stage takes a page the chat makes; `every` when absent. */
    follow?: PageFollow;
    /* Escape pressed in the page while nothing is picked, which the frame keeps from the window. */
    onEscape?: () => void;
}

/*
 * The pages of the folder over one sandboxed frame, the frame the visuals of a chat run in, with the
 * runtime of the page drawing the canvas, the outlines and the pins. A write in the folder reads the
 * list again and a write of the page in front opens it again, with the camera a person left it at and
 * the tweaks and edits not saved yet. What the tools
 * gather goes to the chat in front as an ordinary message; only Edit and Tweaks write the file.
 */
export function DesignStage({ designId, chatId, folder, watched, pinned, follow = 'every', onEscape }: StageProps) {
    const { t } = useTranslation('shell');
    const endpointId = useEndpointId();
    const transport = useTransport();
    const cellView = useContext(CellViewContext);
    const [scoped, setScoped] = useState<ScopedListing | null>(null);
    const scope = designScope(endpointId, folder);
    // The listing of another folder is none: the pages kept through a failed read are those of this folder only.
    const readListing = listingOf(scoped, scope);
    const listing = readListing ?? { entries: null, problem: null };
    const listed = readListing !== null;
    const shownPage = useDesignChat((state) => state.pages[designId] ?? null);
    const chosen = pinned ?? shownPage;
    const showPage = useDesignChat((state) => state.showPage);
    const pickPage = useDesignChat((state) => state.pickPage);
    const followNewPage = useDesignChat((state) => state.followNewPage);
    const [version, setVersion] = useState(0);
    const [reloads, setReloads] = useState(0);
    const [tool, setTool] = useState<DesignTool>('view');
    const [zoom, setZoom] = useState(1);
    const [canvas, setCanvas] = useState(false);
    const [tweaks, setTweaks] = useState<Tweaks | null>(null);
    const [values, setValues] = useState<Record<string, TweakValue>>({});
    const [picked, setPicked] = useState<DesignElement | null>(null);
    const [queued, setQueued] = useState<Readonly<Record<string, readonly DesignComment[]>>>({});
    const [sendingComments, setSendingComments] = useState(false);
    const [edits, setEdits] = useState<DesignEdits>({});
    const [heldFor, setHeldFor] = useState<string | null>(null);
    const [deleting, setDeleting] = useState<string | null>(null);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [board] = useState(() => createBoardCamera());
    const spaceDown = useSyncExternalStore(subscribeSpacePan, isSpaceDown, () => false);
    const now = useNow(MINUTE_MS);
    const frameBox = useRef<HTMLDivElement>(null);
    const located = useRef<((elements: DesignElement[]) => void) | null>(null);
    const assets = useRef<{ opened: string; read: (path: string) => Promise<Blob | null> } | null>(null);
    const known = useRef<{ folder: string; pages: Set<string> } | null>(null);

    const { entries, problem } = listing;
    const files = entries === null ? null : designFiles(entries);
    const found = entries !== null;

    // A pinned page that went shows nothing rather than another page under its card; without a choice the page last worked on opens.
    const recent = entries === null ? [] : pagesByChange(entries).map((file) => ({ file, changed: pageMtime(entries, file) ?? 0 }));
    const latest = recent[0]?.file ?? null;
    const active = chosen !== null && files?.includes(chosen) ? chosen : pinned === undefined ? latest : null;
    const mtime = active === null || entries === null ? null : pageMtime(entries, active);
    const opened = `${active}:${mtime}:${reloads}`;
    // Comments wait on the page they were made on, also while another page is in front.
    const comments = (active === null ? undefined : queued[designPageKey(designId, active)]) ?? NO_COMMENTS;

    // The folder may not be there yet, so the project's watch is the one that sees the chat make it.
    useFolderWatch(endpointId, watched);

    // A page that came since the last listing is the one the chat just made, unless a person still has work queued on the page in front.
    const onListed = useEffectEvent((found: FsEntry[] | null): void => {
        // No listing is a folder not made yet, or a read that failed: the pages known stay, or every one of them would
        // arrive at the next listing.
        if (found === null) {
            if (known.current?.folder !== folder) {
                known.current = { folder, pages: new Set() };
            }

            return;
        }

        const pages = pagesByChange(found);
        const before = known.current?.folder === folder ? known.current.pages : null;
        const arrived = before === null ? undefined : pages.find((file) => !before.has(file));
        const unsent = comments.length > 0 || Object.keys(edits).length > 0 || Object.entries(values).some(([name, value]) => tweaks?.[name]?.value !== value);

        known.current = { folder, pages: new Set(pages) };

        if (arrived !== undefined && pinned === undefined && !unsent) {
            followNewPage(designId, arrived, follow);
        }
    });

    useEffect(() => {
        let current = true;

        void listDesignFolder(endpointId, folder).then((read) => {
            if (current) {
                setScoped((before) => scopedListingAfter(before, scope, read));
                onListed(read.kind === 'listed' ? read.entries : null);
            }
        });

        return () => {
            current = false;
        };
    }, [endpointId, folder, scope, version]);

    useEffect(
        () =>
            transport.on('fs.changed', (payload) => {
                if (payload.paths.some((changed) => changeReaches(changed, folder, found))) {
                    setVersion((previous) => previous + 1);
                }
            }),
        [transport, folder, found]
    );

    // What a person picked, tweaked or edited and did not save belongs to the page it was done on.
    if (heldFor !== active) {
        setHeldFor(active);
        setPicked(null);
        setValues({});
        setEdits({});
    }

    // The bar of the view acts on the page the stage shows, also when no person picked one.
    useEffect(() => {
        if (pinned === undefined && listed) {
            showPage(designId, active);
        }
    }, [pinned, listed, designId, active, showPage]);

    const frameWindow = (): Window | null => frameBox.current?.querySelector('iframe')?.contentWindow ?? null;

    const send = (method: (typeof DESIGN_METHODS)[keyof typeof DESIGN_METHODS], params?: object): void => {
        frameWindow()?.postMessage(designMessage(method, params), '*');
    };

    const failed = (error: unknown): void => {
        useToasts.getState().show({ kind: 'error', title: t('design.failedAction'), description: error instanceof Error ? error.message : String(error) });
    };

    const tell = async (prompt: string, attachments?: ChatAttachmentUpload[]): Promise<boolean> => {
        try {
            await perform('chat.send', { chatId, prompt, ...(attachments === undefined ? {} : { attachments }) });
            return true;
        } catch (error) {
            failed(error);
            return false;
        }
    };

    // Read at every message, so the listener always acts on the page, tool and chat of this render.
    const onPageMessage = useEffectEvent((event: MessageEvent): void => {
        const frame = frameWindow();

        if (frame === null || event.source !== frame || active === null) {
            return;
        }

        const message = designPageMessage(event.data);

        if (message === null) {
            return;
        }

        switch (message.method) {
            case DESIGN_METHODS.ready: {
                const declared = tweaksOf(message.params.tweaks);
                const kept = useDesignChat.getState().cameras[designPageKey(designId, active)];
                const held = heldTweakValues(declared, values);
                setCanvas(message.params.canvas);
                setTweaks(declared);
                setValues(held.values);
                setPicked(null);
                setZoom(kept?.zoom ?? 1);
                // A page drawn again knows nothing yet: the tool, the pins, what a person changed and did not save, and the camera go to it once more.
                frame.postMessage(designMessage(DESIGN_METHODS.tool, { tool }), '*');
                frame.postMessage(designMessage(DESIGN_METHODS.pins, { pins: pinsOf(comments) }), '*');
                if (held.changed) {
                    frame.postMessage(designMessage(DESIGN_METHODS.tweaks, { values: held.values }), '*');
                }
                for (const [selector, styles] of Object.entries(edits)) {
                    frame.postMessage(designMessage(DESIGN_METHODS.style, { selector, styles }), '*');
                }

                const opening = kept ?? message.params.camera;

                if (message.params.canvas && opening !== undefined) {
                    frame.postMessage(designMessage(DESIGN_METHODS.space, { down: isSpaceDown() }), '*');
                    // A copy, so the camera the stage still holds for this page counts as a change and reaches the page.
                    board.store.getState().setCamera({ ...opening });
                }

                return;
            }
            case DESIGN_METHODS.camera:
                board.store.getState().setCamera(message.params);
                return;
            case DESIGN_METHODS.wheel:
                board.wheel(message.params, { x: message.params.x, y: message.params.y });
                return;
            case DESIGN_METHODS.pan:
                board.pan(message.params.dx, message.params.dy);
                return;
            case DESIGN_METHODS.press:
                if (cellView !== null) {
                    // The composer beside the page takes the keyboard as its cell gains the focus, and the press meant the page.
                    flushSync(() => focusCellOfView(cellView));
                    frameBox.current?.querySelector('iframe')?.focus();
                }

                return;
            case DESIGN_METHODS.pick:
                setPicked(message.params.element);
                return;
            case DESIGN_METHODS.escape:
                if (picked !== null) {
                    setPicked(null);
                    send(DESIGN_METHODS.clear);
                } else {
                    onEscape?.();
                }

                return;
            case DESIGN_METHODS.text:
                void tell(textEditPrompt(active, message.params.element, message.params.before, message.params.after));
                return;
            case DESIGN_METHODS.located:
                located.current?.(message.params.elements);
                located.current = null;
                return;
            case DESIGN_METHODS.asset: {
                const { path } = message.params;

                // Bounded per page the frame opened, which may ask as often as it likes.
                if (assets.current?.opened !== opened) {
                    assets.current = { opened, read: runtimeAssets((file) => readDesignAsset(endpointId, folder, file)) };
                }

                void assets.current.read(path).then((bytes) => frame.postMessage(designMessage(DESIGN_METHODS.asset, { path, bytes }), '*'));
                return;
            }
        }
    });

    useEffect(() => {
        const listen = (event: MessageEvent): void => onPageMessage(event);

        window.addEventListener('message', listen);

        return () => window.removeEventListener('message', listen);
    }, []);

    useEffect(() => {
        send(DESIGN_METHODS.pins, { pins: pinsOf(comments) });
    }, [comments]);

    // The board's camera moves here, from the page's wheel and drags or a camera it reports, and the page draws it.
    const onCamera = useEffectEvent((camera: Camera): void => {
        send(DESIGN_METHODS.camera, camera);
        setZoom(camera.zoom);

        if (active !== null) {
            useDesignChat.getState().keepCamera(designPageKey(designId, active), camera);
        }
    });

    useEffect(() => {
        const unsubscribe = board.store.subscribe((state, previous) => {
            if (state.camera !== previous.camera) {
                onCamera(state.camera);
            }
        });

        return () => {
            unsubscribe();
            board.dispose();
        };
    }, [board]);

    // Space held while the keyboard is outside the page pans a drag inside it, as it does on a canvas.
    useEffect(() => {
        send(DESIGN_METHODS.space, { down: spaceDown });
    }, [spaceDown]);

    const pickTool = (next: DesignTool): void => {
        setTool(next);
        setPicked(null);
        send(DESIGN_METHODS.tool, { tool: next });
    };

    const zoomTo = (next: number): void => {
        const box = frameBox.current;

        board.store.getState().zoomTo(next, box === null ? undefined : { x: box.clientWidth / 2, y: box.clientHeight / 2 });
    };

    const dismiss = (): void => {
        setPicked(null);
        send(DESIGN_METHODS.clear);
    };

    const queueComments = (file: string, change: (waiting: readonly DesignComment[]) => readonly DesignComment[]): void => {
        const key = designPageKey(designId, file);

        setQueued((previous) => ({ ...previous, [key]: change(previous[key] ?? NO_COMMENTS) }));
    };

    const sendComments = async (): Promise<void> => {
        if (active === null) {
            return;
        }

        setSendingComments(true);

        if (await tell(commentsPrompt(active, comments))) {
            queueComments(active, (waiting) => waiting.filter((comment) => !comments.includes(comment)));
        }

        setSendingComments(false);
    };

    const saveEdits = async (): Promise<void> => {
        if (active === null) {
            return;
        }

        try {
            await rewriteDesignFile(endpointId, folder, active, (html) => withEdits(html, edits));
            setEdits((previous) => editsAfter(previous, edits));
        } catch (error) {
            failed(error);
        }
    };

    const discardEdits = (): void => {
        setEdits({});
        dismiss();
        setReloads((previous) => previous + 1);
    };

    const bake = async (): Promise<void> => {
        if (active === null) {
            return;
        }

        try {
            const read = await readDesignText(endpointId, folder, active);
            const css = editsCss(editsOf(read.text));

            if (css !== '') {
                await tell(bakePrompt(active, css));
            }
        } catch (error) {
            failed(error);
        }
    };

    const saveTweaks = async (): Promise<void> => {
        if (active === null) {
            return;
        }

        try {
            await rewriteDesignFile(endpointId, folder, active, (html) => withTweakValues(html, values));
        } catch (error) {
            failed(error);
        }
    };

    const locate = (rect: { x: number; y: number; width: number; height: number }): Promise<DesignElement[]> =>
        new Promise((resolve) => {
            located.current = resolve;
            send(DESIGN_METHODS.locate, rect);
            // A page that does not answer still lets the drawing go, about nothing in particular.
            window.setTimeout(() => {
                if (located.current === resolve) {
                    located.current = null;
                    resolve([]);
                }
            }, 800);
        });

    const sendDrawing = async (image: ChatAttachmentUpload, rect: { x: number; y: number; width: number; height: number }, note: string): Promise<boolean> =>
        active !== null && tell(drawPrompt(active, await locate(rect), note), [image]);

    // The listing reads again once the page went, and the stage moves on to the page last worked on.
    const deletePage = async (): Promise<void> => {
        if (deleting === null) {
            return;
        }

        setDeleteBusy(true);
        try {
            await perform('file.delete', { paths: [`${folder}/${deleting}`] });
            setDeleting(null);
        } catch (error) {
            failed(error);
        } finally {
            setDeleteBusy(false);
        }
    };

    const readAgain = (): void => setVersion((previous) => previous + 1);

    if (!listed) {
        return (
            <EmptyState busy className="grow">
                {t('design.loading')}
            </EmptyState>
        );
    }

    if (files === null || files.length === 0 || active === null) {
        // A folder that could not be read is not an empty design: it says so and offers another read.
        if (problem !== null) {
            return (
                <EmptyState
                    icon={TriangleAlert}
                    className="grow select-text"
                    action={
                        <Button size="sm" variant="secondary" onClick={readAgain}>
                            {t('design.readAgain')}
                        </Button>
                    }
                >
                    {t('design.listFailed', { reason: problem })}
                </EmptyState>
            );
        }

        return (
            <EmptyState scene={<DesignScene />} title={t('design.emptyTitle')} className="grow">
                {t('design.emptyHint')}
            </EmptyState>
        );
    }

    // A comment or edit under way takes Escape before whatever holds the stage, such as the overlay of an agent's design.
    const letGo = (event: KeyboardEvent): void => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing && picked !== null) {
            event.stopPropagation();
            dismiss();
        }
    };

    return (
        <div className="flex min-h-0 grow flex-col" onKeyDown={letGo}>
            {/* Built like the bar of a cell, so its last control stands under the cell's own. */}
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-surface bg-clip-padding pr-1.5 pl-2 text-xs">
                {pinned === undefined && (
                    // Drawn like a switcher, the page last worked on first, with a row of its own per page so each carries its delete beside it.
                    <Menu.Root>
                        <Menu.Trigger aria-label={`${t('design.pages')}: ${pageName(active)}`} className="project-switcher-trigger">
                            <Icon icon={FileCode2} size={14} className="shrink-0 text-text-muted" />
                            <span className="truncate text-sm font-medium text-text">{pageName(active)}</span>
                            <Icon icon={ChevronDown} size={14} className="shrink-0 text-text-muted" />
                        </Menu.Trigger>
                        <Menu.Popup className="min-w-60">
                            {recent.map(({ file, changed }) => (
                                <Menu.Row key={file} aria-label={pageName(file)}>
                                    <Menu.Item className="min-w-0 grow" label={pageName(file)} onClick={() => pickPage(designId, file)}>
                                        <Icon icon={FileCode2} size={14} className="shrink-0 text-text-muted" />
                                        <span className="flex min-w-0 grow flex-col">
                                            <span className="truncate">{pageName(file)}</span>
                                            <span className="truncate text-xs text-text-faint">
                                                {t('design.pageChanged', { ago: formatAgo(now - changed) })}
                                            </span>
                                        </span>
                                    </Menu.Item>
                                    <Menu.RowAction
                                        icon={Trash2}
                                        label={t('design.deletePage.action', { name: pageName(file) })}
                                        onClick={() => setDeleting(file)}
                                    />
                                </Menu.Row>
                            ))}
                        </Menu.Popup>
                    </Menu.Root>
                )}
                {comments.length > 0 && (
                    <Button size="sm" variant="secondary" disabled={sendingComments} onClick={() => void sendComments()}>
                        <Icon icon={Send} size={14} />
                        {t('design.comment.sendAll', { count: comments.length })}
                    </Button>
                )}
                <span className="grow" />
                <Segmented
                    iconOnly
                    size="sm"
                    label={t('design.tools.label')}
                    value={tool}
                    onValueChange={pickTool}
                    options={(Object.keys(TOOL_ICONS) as DesignTool[]).map((id) => ({ id, label: t(`design.tools.${id}`), icon: TOOL_ICONS[id] }))}
                />
                <DesignTweaks
                    tweaks={tweaks}
                    values={values}
                    onChange={(name, value) => {
                        const next = { ...values, [name]: value };
                        setValues(next);
                        send(DESIGN_METHODS.tweaks, { values: next });
                    }}
                    onSave={() => void saveTweaks()}
                />
                {canvas && (
                    <>
                        <Separator />
                        <ZoomControls size="sm" side="bottom" zoom={zoom} onZoomChange={zoomTo} onFitAll={() => send(DESIGN_METHODS.zoom, { action: 'fit' })} />
                    </>
                )}
            </div>
            <div ref={frameBox} className="relative min-h-0 grow overflow-hidden">
                {/* Keyed on the page and when it was written: the frame takes a page only as it opens, so another page or a write of this one opens it again, and nothing else in the folder does. */}
                <DesignPageFrame key={opened} endpointId={endpointId} designId={designId} folder={folder} file={active} />
                {problem !== null && (
                    <NodeNotice tone="error" onRetry={readAgain}>
                        {t('design.listFailed', { reason: problem })}
                    </NodeNotice>
                )}
                {tool === 'comment' && picked !== null && (
                    <DesignCommentPopover
                        element={picked}
                        onCancel={dismiss}
                        onQueue={(text) => {
                            queueComments(active, (waiting) => [...waiting, { element: picked, text }]);
                            dismiss();
                        }}
                    />
                )}
                {tool === 'edit' && (
                    <DesignEditPanel
                        element={picked}
                        pending={Object.keys(edits).length > 0}
                        onStyle={(property, value) => {
                            if (picked === null) {
                                return;
                            }
                            setEdits((previous) => ({ ...previous, [picked.selector]: { ...previous[picked.selector], [property]: value } }));
                            send(DESIGN_METHODS.style, { selector: picked.selector, styles: { [property]: value } });
                        }}
                        onSave={() => void saveEdits()}
                        onDiscard={discardEdits}
                        onBake={() => void bake()}
                    />
                )}
                {tool === 'draw' && <DesignDrawLayer onSend={sendDrawing} />}
            </div>
            <PromptDialog
                open={deleting !== null}
                title={t('design.deletePage.title', { name: deleting === null ? '' : pageName(deleting) })}
                description={t('design.deletePage.description')}
                confirmLabel={t('design.deletePage.confirm')}
                danger
                busy={deleteBusy}
                onConfirm={() => void deletePage()}
                onOpenChange={() => setDeleting(null)}
            />
        </div>
    );
}
