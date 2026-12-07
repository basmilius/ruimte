import { backgroundTaskName, backgroundTaskTime, type ChatThreadBackgroundTask } from '@adecore/agents-react/chat';
import { BackgroundCommand } from '@adecore/agents-react/chat/ui';
import { useChatRow } from '@adecore/agents-react/state';
import { Icon, IconButton, useTickingText } from '@adecore/ui';
import { nodeColorOf } from '@ruimte/contracts';
import clsx from 'clsx';
import { Activity, SquareTerminal, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { accentColor, accentHeaderStyle, accentShades } from '@/canvas-model/accents';
import { hideBackgroundBeside, useBackgroundBeside } from '@/chat/background/background-beside-state';
import { besideKey, useWorkflowColumnEnd } from '@/chat/workflow/workflow-beside-state';
import { useCanvas } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { COLUMN_W, GUTTER, OPEN_H, STACK_GAP } from '@/surface/canvas/beside-metrics';
import { FRAME, frameStyle, HEADER, HEADER_MIDDLE } from '@/surface/canvas/derived-card-look';
import { DerivedSet, type DerivedCard } from '@/surface/canvas/DerivedSet';

const NO_TASKS: readonly ChatThreadBackgroundTask[] = [];

const TIME = 'shrink-0 text-xs text-text-muted tabular-nums';

/*
 * The background commands a person put beside a chat node, each a card with the end of its output, in the column to
 * the node's right under any workflow cards. A card stays once its command ended, with the last output it read.
 */
export function BackgroundBeside({ id, z }: { id: string; z: number }) {
    const node = useCanvas((s) => s.nodes[id]);
    const viewId = useCanvas((s) => s.viewId);
    const key = besideKey(useEndpointId(), viewId ?? '', id);
    const tasks = useBackgroundBeside(key);
    const columnEnd = useWorkflowColumnEnd(key);
    const running = useChatRow(id, (row) => row?.info.background) ?? NO_TASKS;

    if (node === undefined || viewId === null || tasks.length === 0) {
        return null;
    }

    const accent = accentColor(nodeColorOf(node));
    const x = node.x + node.w + GUTTER;
    const top = columnEnd === null ? node.y : columnEnd + STACK_GAP;

    const cards = tasks.map((task, index): DerivedCard => ({
        key: `background:${task.id}`,
        rect: { x, y: top + index * (OPEN_H + STACK_GAP), w: COLUMN_W, h: OPEN_H },
        linkedFrom: 'node',
        label: backgroundTaskName(task),
        lineDown: HEADER_MIDDLE,
        content: (
            <BackgroundCard
                chatId={id}
                task={task}
                running={running.some((candidate) => candidate.id === task.id)}
                accent={accent}
                onClose={() => hideBackgroundBeside(key, task.id)}
            />
        )
    }));

    return <DerivedSet owner={id} z={z} cards={cards} lineDown={HEADER_MIDDLE} {...(accent === undefined ? {} : { stroke: accentShades(accent).line })} />;
}

function BackgroundCard({
    chatId,
    task,
    running,
    accent,
    onClose
}: {
    chatId: string;
    task: ChatThreadBackgroundTask;
    running: boolean;
    accent: string | undefined;
    onClose: () => void;
}) {
    const { t } = useTranslation('canvas');

    return (
        <div className={clsx(FRAME, 'bg-surface')} style={frameStyle(accent)}>
            <header className={HEADER} style={accent === undefined ? undefined : accentHeaderStyle(accent)}>
                <Icon icon={task.kind === 'shell' ? SquareTerminal : Activity} size={14} className="shrink-0 text-text-faint" />
                <span className="min-w-0 grow truncate">{backgroundTaskName(task)}</span>
                {running ? <Elapsed task={task} /> : <span className={TIME}>{t('backgroundBeside.ended')}</span>}
                <IconButton icon={X} size="sm" label={t('backgroundBeside.close')} onClick={onClose} />
            </header>
            <BackgroundCommand chatId={chatId} task={task} running={running} header={false} fill className="min-h-0 grow p-2.5" />
        </div>
    );
}

function Elapsed({ task }: { task: ChatThreadBackgroundTask }) {
    const ref = useTickingText(() => backgroundTaskTime(task, Date.now()));

    return <span ref={ref} className={TIME} />;
}
