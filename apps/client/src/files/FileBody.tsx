import { Button, EmptyState } from '@adecore/ui';
import { FileWarning } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFolderWatch } from '@/controllers/fs-watch';
import { ExtensionFileViewer } from '@/extensions/ExtensionFileViewer';
import { useFileViewer } from '@/extensions/use-file-viewer';
import { CodeFile, EDIT_MAX_BYTES } from '@/files/CodeFile';
import { FileActionsContext } from '@/files/file-actions';
import type { FileSurfaceKind } from '@/files/FileActionItems';
import { FileTextMenu, FileToolbar } from '@/files/FileToolbar';
import { HtmlFile } from '@/files/HtmlFile';
import { LargeFile } from '@/files/LargeFile';
import { drawsAsCode, renderFile } from '@/files/renderers';
import { useFileRead, type FileRead } from '@/files/use-file-read';
import { useNativeHtmlPreview } from '@/files/use-native-html-preview';
import { useMountCount } from '@/measure/mounts';
import { dirnameOf } from '@/paths/file-path';
import { useEndpointId } from '@/state/current-endpoint';
import { isHtmlName } from '@/surface/panels/file-kind';
import { useMachineAnswers } from '@/transport/features';
import { TEXT_MAX_BYTES } from '@/transport/large-text';

/* The two states no renderer draws still carry the bar, so a file that will not read can be
   revealed, copied or put somewhere else, which is exactly what a path that went missing needs. */
function WithoutRenderer({ toolbarExtra, children }: { toolbarExtra?: ReactNode; children: ReactNode }) {
    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <FileToolbar>{toolbarExtra}</FileToolbar>
            <FileTextMenu className="grid min-h-0 grow place-items-center">{children}</FileTextMenu>
        </div>
    );
}

interface FileBodyProps {
    path: string;
    name: string;
    on: FileSurfaceKind;
    tabKey?: string;
    nodeId?: string;
}

/*
 * One file on whatever surface shows it. A page the webview loads from the disk itself is not read here: a canvas
 * full of reports would fetch and parse megabytes of text nobody looks at, and each page would wait for its own.
 */
export function FileBody(props: FileBodyProps) {
    useMountCount('file');
    const native = useNativeHtmlPreview();
    const viewer = useFileViewer(props.path);

    return native && viewer === undefined && isHtmlName(props.name) ? <NativeHtmlBody {...props} /> : <ReadFileBody {...props} />;
}

function NativeHtmlBody({ path, name, on, tabKey, nodeId }: FileBodyProps) {
    const [round, setRound] = useState(0);
    const actions = { path, name, on, tabKey, nodeId, refresh: () => setRound((count) => count + 1) };

    // The preview reloads on a change of the file, which the machine reports only for a folder someone watches.
    useFolderWatch(useEndpointId(), dirnameOf(path));

    return (
        <FileActionsContext.Provider value={actions}>
            <HtmlFile
                key={round}
                path={path}
                name={name}
                read={null}
                sourceWithoutRead={(toolbarExtra) => <HtmlSource path={path} name={name} toolbarExtra={toolbarExtra} />}
            />
        </FileActionsContext.Provider>
    );
}

/* The source of a page, read once a person asks for it. */
function HtmlSource({ path, name, toolbarExtra }: { path: string; name: string; toolbarExtra: ReactNode }) {
    const { t } = useTranslation('panels');
    const { state, retry } = useFileRead(path);

    if (state.status === 'ready' && state.read.kind === 'text') {
        return <CodeFile path={path} read={state.read} toolbarExtra={toolbarExtra} />;
    }

    // A page whose bytes are no text, or too many, has no source to show, and the way back to its preview stays.
    return (
        <WithoutRenderer toolbarExtra={toolbarExtra}>
            {state.status === 'ready' ? (
                <EmptyState icon={FileWarning}>{t('file.readFailed')}</EmptyState>
            ) : (
                <ReadState state={state} name={name} retry={retry} />
            )}
        </WithoutRenderer>
    );
}

/* What stands in place of a file that is on its way, or did not come. */
function ReadState({ state, name, retry }: { state: Exclude<FileRead, { status: 'ready' }>; name: string; retry: () => void }) {
    const { t } = useTranslation('panels');

    if (state.status === 'loading') {
        return <EmptyState busy>{t('file.reading', { name })}</EmptyState>;
    }

    return (
        <EmptyState
            className="select-text"
            icon={FileWarning}
            action={
                <Button variant="secondary" size="sm" onClick={retry}>
                    {t('common:action.retry')}
                </Button>
            }
        >
            {state.message}
        </EmptyState>
    );
}

/*
 * One file, read and drawn. The read lives here and not in the renderers, so every surface that
 * shows a file (a preview tab, a node on the canvas, a view of its own) has one loading state and
 * one error state, and a renderer only ever sees a file that is there.
 */
function ReadFileBody({ path, name, on, tabKey, nodeId }: FileBodyProps) {
    const inParts = useMachineAnswers(useEndpointId(), 'fs.lineIndex');
    // A table, a page or an extension's viewer needs the whole text; lines that nobody edits do not.
    const needsWhole = useFileViewer(path) !== undefined || !drawsAsCode(name);
    const { state, retry } = useFileRead(path, inParts && !needsWhole ? EDIT_MAX_BYTES : TEXT_MAX_BYTES);
    const actions = { path, name, on, tabKey, nodeId, refresh: retry };

    const body = (): ReactNode => {
        if (state.status !== 'ready') {
            return (
                <WithoutRenderer>
                    <ReadState state={state} name={name} retry={retry} />
                </WithoutRenderer>
            );
        }
        const { read } = state;
        if (inParts && read.kind === 'too-large' && read.mtime !== undefined) {
            return <LargeFile key={path} path={path} name={name} size={read.size} mtime={read.mtime} />;
        }
        return (
            <ExtensionFileViewer path={path} name={name} text={read.kind === 'text' ? read.text : null}>
                {renderFile({ path, name, read })}
            </ExtensionFileViewer>
        );
    };

    return <FileActionsContext.Provider value={actions}>{body()}</FileActionsContext.Provider>;
}
