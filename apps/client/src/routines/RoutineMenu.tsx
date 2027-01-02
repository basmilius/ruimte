import { Icon, Menu, PromptDialog } from '@adecore/ui';
import { isShownCanvasView, type RoutineEntry } from '@ruimte/contracts';
import { LayoutGrid, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SlotMenuItems } from '@/extensions/SlotSurfaces';
import { revealNode } from '@/project/views';
import { openRoutineForm } from '@/routines/form-state';
import { setRoutinePaused, showRoutineOnCanvas } from '@/routines/routine-commands';
import { refreshRoutines } from '@/routines/routine-list';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { nodesOfView } from '@/state/view-nodes';
import { machineTransport } from '@/transport';

interface RoutineMenuItemsProps {
    endpointId: string;
    entry: RoutineEntry;

    /* Left out where a button beside the menu already runs it. */
    onRun?(): void;

    onRemove(): void;
}

/* One list for the "…" menu of a routine and a right-click on its row; `ContextMenu` draws a `Menu.Item` as its own. */
export function RoutineMenuItems({ endpointId, entry, onRun, onRemove }: RoutineMenuItemsProps) {
    const { t } = useTranslation('routines');
    const paused = entry.local.pausedAt !== undefined;
    const own = useProject((s) => s.current?.projectId === entry.projectId);
    const hasCanvas = useDocument((s) => s.views.some(isShownCanvasView));
    const nodeId = useDocument((s) => s.views.flatMap(nodesOfView).find((node) => node.kind === 'routine' && node.routine === entry.routine.id)?.id ?? null);

    return (
        <>
            {onRun !== undefined && (
                <Menu.Item disabled={!entry.approved} onClick={onRun}>
                    <Icon icon={Play} size={14} /> {t('actions.runNow')}
                </Menu.Item>
            )}
            <Menu.Item onClick={() => openRoutineForm({ endpointId, projectId: entry.projectId, editing: entry })}>
                <Icon icon={Pencil} size={14} /> {t('actions.edit')}
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item disabled={!entry.approved} onClick={() => setRoutinePaused(endpointId, entry, !paused)}>
                <Icon icon={paused ? Play : Pause} size={14} /> {paused ? t('actions.resume') : t('actions.pause')}
            </Menu.Item>
            {own && nodeId !== null ? (
                <Menu.Item onClick={() => revealNode(nodeId)}>
                    <Icon icon={LayoutGrid} size={14} /> {t('detail.openOnCanvas')}
                </Menu.Item>
            ) : (
                own &&
                hasCanvas && (
                    <Menu.Item onClick={() => void showRoutineOnCanvas(entry)}>
                        <Icon icon={LayoutGrid} size={14} /> {t('detail.showOnCanvas')}
                    </Menu.Item>
                )
            )}
            <SlotMenuItems kit={Menu} place="routineMenu" context={{ routine: { id: entry.routine.id } }} />
            <Menu.Separator />
            <Menu.Item className="text-status-error" onClick={onRemove}>
                <Icon icon={Trash2} size={14} /> {t('actions.remove')}
            </Menu.Item>
        </>
    );
}

interface RemoveRoutineDialogProps {
    endpointId: string;
    entry: RoutineEntry;

    /* The revision of the routine's project the removal is written against. */
    rev: number;

    open: boolean;
    onClose(): void;
    onRemoved?(): void;
}

export function RemoveRoutineDialog({ endpointId, entry, rev, open, onClose, onRemoved }: RemoveRoutineDialogProps) {
    const { t } = useTranslation('routines');

    const remove = async (): Promise<void> => {
        await machineTransport(endpointId).request('routine.remove', { projectId: entry.projectId, routineId: entry.routine.id, baseRev: rev });
        onRemoved?.();
        refreshRoutines(endpointId);
    };

    return (
        <PromptDialog
            open={open}
            title={t('remove.title', { title: entry.routine.title })}
            description={t('remove.description')}
            confirmLabel={t('remove.confirm')}
            confirmIcon={Trash2}
            danger
            fallbackMessage={t('remove.failed')}
            onConfirm={remove}
            onOpenChange={onClose}
        />
    );
}
