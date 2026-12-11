import { ContextMenu, Icon, ScrollArea } from '@adecore/ui';
import { ArrowRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { moveTargetsOf, pickOf } from '@/canvas/move-pick';
import { askMoveToNewCanvas, moveToCanvas } from '@/canvas/move-to';
import { useCanvasStore } from '@/state/canvas';
import { useDocument } from '@/state/document';

/*
 * Move to, for every menu of the canvas: a node's, a text's, a line's and the background's. A menu
 * mounts what it holds only while it is open, so the pick and its canvas are read once, at the
 * right-click, and a second canvas on screen or a later click changes neither.
 */
export function MoveToSubmenu({ clickedId }: { clickedId?: string }) {
    const { t } = useTranslation('canvas');
    const store = useCanvasStore();
    const [pick] = useState(() => pickOf(store, clickedId));
    const views = useDocument((s) => s.views);
    const sourceViewId = pick.store.getState().viewId;

    if (pick.ids.length === 0 || sourceViewId === null) {
        return null;
    }

    const targets = moveTargetsOf(views, sourceViewId);

    return (
        <ContextMenu.SubmenuRoot>
            <ContextMenu.SubmenuTrigger>
                <Icon icon={ArrowRight} size={14} /> {t('move.to', { count: pick.ids.length })}
            </ContextMenu.SubmenuTrigger>
            {/* A project may hold many canvases; only they scroll, so New canvas stays in sight. */}
            <ContextMenu.Popup className="flex min-w-48 flex-col overflow-hidden">
                <ContextMenu.Item onClick={() => askMoveToNewCanvas(pick)}>
                    <Icon icon={Plus} size={14} /> {t('move.newCanvas')}
                </ContextMenu.Item>
                {targets.length > 0 && <ContextMenu.Separator />}
                {targets.length > 0 && (
                    <ScrollArea viewportClassName="overscroll-contain">
                        {targets.map((target) => (
                            <ContextMenu.Item key={target.id} onClick={() => void moveToCanvas(pick, target)}>
                                <span className="grow truncate">{target.name}</span>
                            </ContextMenu.Item>
                        ))}
                    </ScrollArea>
                )}
            </ContextMenu.Popup>
        </ContextMenu.SubmenuRoot>
    );
}
