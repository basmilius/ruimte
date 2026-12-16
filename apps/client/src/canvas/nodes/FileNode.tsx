import { FileIcon, Icon } from '@adecore/ui';
import { resolveStoredPath } from '@ruimte/contracts';
import { Camera } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FileSurface } from '@/files/FileSurface';
import { htmlSnapshots, useHtmlSnapshots } from '@/files/html-snapshots';
import { basenameOf } from '@/paths/file-path';
import { useCanvas } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { FileNodeGateContext } from '@/surface/panels/edit-gate';

/*
 * A file node out of sight or too small to read: the last picture of its preview, marked as one, or
 * else its mark and its name, with no read behind it, so ten file nodes are not ten editors running
 * for nobody. An editor that goes leaves its draft behind.
 */
export function FilePlate({ id }: { id: string }) {
    const { t } = useTranslation('canvas');
    const path = useCanvas((s) => s.nodes[id]?.path ?? null);
    const folder = useProject((s) => s.current?.folder ?? null);
    const endpointId = useEndpointId();
    const resolved = path === null ? null : resolveStoredPath(folder, path);
    const key = resolved === null ? null : endpointKey(endpointId, resolved);
    const imageUrl = useHtmlSnapshots((s) => (key === null ? null : (s.byKey[key] ?? null)));

    useEffect(() => {
        if (key !== null && imageUrl !== null) {
            htmlSnapshots.touch(key);
        }
    }, [key, imageUrl]);

    if (imageUrl !== null) {
        return (
            <div className="relative h-full w-full overflow-hidden bg-surface-sunken" role="img" aria-label={t('file.picture')}>
                <img src={imageUrl} alt="" className="h-full w-full object-cover object-top" draggable={false} />
                <div className="absolute right-3 bottom-3 flex items-center justify-center rounded-full border border-border bg-surface-raised p-2 text-text-muted">
                    <Icon icon={Camera} size={24} />
                </div>
            </div>
        );
    }

    return (
        <div className="flex h-full w-full items-center justify-center gap-2 px-4 text-text-faint" aria-hidden="true">
            {path !== null && <FileIcon path={path} size={20} />}
            <span className="truncate text-sm">{path === null ? t('file.none') : basenameOf(path)}</span>
        </div>
    );
}

/*
 * A file on the canvas. The node holds a path and nothing else: the bytes belong to the file
 * system, and an edit belongs to the one draft of that file every surface shares
 * (`state/text-drafts.ts`), so two nodes on one file never write over each other.
 */
export function FileNode({ id, focused }: { id: string; focused: boolean }) {
    const path = useCanvas((s) => s.nodes[id]?.path ?? null);
    const gate = { focused };
    return (
        <FileNodeGateContext.Provider value={gate}>
            <FileSurface path={path} on="node" nodeId={id} />
        </FileNodeGateContext.Provider>
    );
}
