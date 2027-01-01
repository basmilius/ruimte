import { limitView } from '@adecore/agents-react/chat';
import { Icon, Pill, Tooltip, useNow } from '@adecore/ui';
import { formatMoment, useFormatLocale } from '@adecore/ui/format';
import type { AgentStatus } from '@ruimte/contracts';
import { CirclePause, CircleX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NodeStop } from '@/state/node-stop';
import { UnseenMark } from './UnseenMark';

const MINUTE_MS = 60_000;

/* The time stands on the mark only when the chat goes on by itself then; when a limit merely lifts, the tooltip says so. */
function PausedMark({ stop }: { stop: Extract<NodeStop, { state: 'paused' }> }) {
    'use no memo';
    const now = useNow(MINUTE_MS);
    useFormatLocale();

    const view = limitView({ limit: stop.limit, resumeAt: stop.resumeAt, activeTurnId: null }, now);
    const label = [view?.title, view?.detail].filter(Boolean).join('. ');

    return (
        <Tooltip label={label}>
            <span className="inline-flex shrink-0">
                <Pill size="sm" tone="muted" className="tabular-nums" icon={<Icon icon={CirclePause} size={12} />}>
                    <span className="sr-only">{label}</span>
                    {stop.resumeAt !== undefined && formatMoment(stop.resumeAt, now)}
                </Pill>
            </span>
        </Tooltip>
    );
}

function FailedMark() {
    const { t } = useTranslation('shell');

    return (
        <Tooltip label={t('attention.failedTurn')}>
            <span role="img" aria-label={t('attention.failedTurn')} className="inline-flex shrink-0 items-center text-status-error">
                <Icon icon={CircleX} size={12} />
            </span>
        </Tooltip>
    );
}

/* What the last turn of a chat stopped on, in the place where a finished one has its check. */
export function StopMark({ stop }: { stop: NodeStop }) {
    return stop.state === 'paused' ? <PausedMark stop={stop} /> : <FailedMark />;
}

/* How the last turn of a node ended. An error its status names already has a mark of its own, and is never a finished turn. */
export function EndMark({ status, stop, finished }: { status: AgentStatus | null | undefined; stop: NodeStop | null | undefined; finished: boolean }) {
    if (stop) {
        return stop.state === 'failed' && status === 'error' ? null : <StopMark stop={stop} />;
    }

    return finished && status !== 'error' ? <UnseenMark /> : null;
}
