import { ErrorBoundary } from '@adecore/ui';
import { isCanvasView, type ProjectView } from '@ruimte/contracts';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Canvas } from '@/canvas/Canvas';
import { FileViewer } from '@/files/FileViewer';
import { moveChatDialog } from '@/project/dialogs';
import { newChatOn } from '@/project/new-chat';
import { viewKindRegistry } from '@/registry/view-kinds';
import { ProjectStartScreen } from '@/shell/ProjectStartScreen';
import { SplitGrid } from '@/shell/SplitGrid';
import { useDiagram } from '@/state/diagram';
import { useDocument } from '@/state/document';
import { useDrawing } from '@/state/drawing';
import { useFiles } from '@/state/files';
import { isScratchProject, useProject } from '@/state/project';
import { auxWindowId } from '@/state/window-target';
import { isLooseView, type CellView } from '@/surface/cell-view';
import { AuxPending } from '@/view-windows/AuxPending';

function StandaloneView({ view }: { view: ProjectView }) {
    const kinds = viewKindRegistry.useAll();
    // `bodyFocused` is one flag for the whole grid, so without the cell every chat and terminal would grab it.
    const focused = useDocument((s) => s.bodyFocused && s.activeViewId === view.id);
    return (
        <div
            className="absolute inset-0 bg-surface"
            // A press anywhere in the body is the way back in, the way clicking a node's body is.
            onPointerDownCapture={() => useDocument.getState().setBodyFocused(true)}
        >
            {kinds.map((kind) => (
                <Fragment key={kind.id}>{kind.render(view, focused)}</Fragment>
            ))}
        </div>
    );
}

/* A loose view keeps its file controls in the cell toolbar and its editor in the stable view host. */
function FilesSurface({ tabKey }: { tabKey: string }) {
    const { t } = useTranslation('shell');
    const focusRequest = useFiles((s) => s.focusRequest);
    const handled = useRef<number | null>(null);
    const bodyRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (focusRequest === null || focusRequest.key !== tabKey || handled.current === focusRequest.nonce) {
            return;
        }
        handled.current = focusRequest.nonce;
        /* A frame later, not now: the palette that opened this file is still closing, and a dialog
           puts focus back where it found it on its way out. */
        const frame = requestAnimationFrame(() => bodyRef.current?.focus());
        return () => window.cancelAnimationFrame(frame);
    }, [focusRequest, tabKey]);

    return (
        <div
            ref={bodyRef}
            tabIndex={-1}
            className="absolute inset-0 flex flex-col bg-surface outline-none"
            onPointerDownCapture={() => useDocument.getState().setBodyFocused(true)}
        >
            {/* The tabs stay in the bar above, so another file is one click away from a broken one. */}
            <ErrorBoundary label={t('filesView.failed')} resetKeys={[tabKey]} className="flex min-h-0 grow flex-col">
                <FileViewer tabKey={tabKey} />
            </ErrorBoundary>
        </div>
    );
}

/* SplitView keeps this view mounted while tabs, pane positions and maximization change. */
export function ViewSurface({ view }: { view: CellView }) {
    const { t } = useTranslation('shell');
    const rev = useProject((s) => s.rev);
    // Only the view that draws one follows it, or every cell would draw again with each stroke in another.
    const drawing = useDrawing((s) => (view.kind === 'drawing' ? s.elements : null));
    const diagram = useDiagram((s) => (view.kind === 'diagram' ? s.content : null));
    return (
        <ErrorBoundary key={view.id} label={t('viewHost.failed')} resetKeys={[view.id, rev, drawing, diagram]}>
            {isLooseView(view) ? <FilesSurface tabKey={view.id} /> : isCanvasView(view) ? <Canvas /> : <StandaloneView view={view} />}
        </ErrorBoundary>
    );
}

/*
 * The Chats project starts its first chat automatically. A deliberately closed layout must leave
 * the start screen instead of reopening a chat immediately.
 */
function ChatsStart() {
    const endpointId = useProject((s) => s.currentEndpointId);
    // A move takes the last chat out of Chats before the window follows it, and a new chat would pull the window back.
    const moving = moveChatDialog.useRequest() !== null;
    const asked = useRef(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (endpointId === null || asked.current || moving) {
            return;
        }
        asked.current = true;
        void newChatOn(endpointId).then((shown) => setFailed(!shown));
    }, [endpointId, moving]);

    return failed ? <ProjectStartScreen /> : <div className="absolute inset-0 bg-surface" />;
}

export function ViewHost() {
    const { t } = useTranslation('shell');
    /* The layout answers this, not the list of views: a project whose only cell holds the files has
       no view of its own and still has something on screen. */
    const empty = useDocument((s) => s.layout === null);
    const projectId = useProject((s) => s.current?.projectId);
    const scratch = useProject((s) => isScratchProject(s.current));
    const closed = useDocument((s) => s.emptyLayout);
    // An auxiliary window without a view waits for one or is about to close, and starts nothing of the project.
    if (empty && auxWindowId() !== null) {
        return <AuxPending />;
    }
    return empty ? (
        <ErrorBoundary label={t('projectStart.failed')} resetKeys={[projectId]}>
            {scratch && !closed ? <ChatsStart key={projectId} /> : <ProjectStartScreen />}
        </ErrorBoundary>
    ) : (
        <SplitGrid />
    );
}
