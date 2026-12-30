import { Icon, Tooltip, useNow } from '@adecore/ui';
import type { ProcessAlert } from '@ruimte/contracts';
import clsx from 'clsx';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { alertDetail, alertText } from '@/processes/format';
import { useUi } from '@/state/ui';

const MINUTE_MS = 60_000;
/* A test run can leave a worker per core behind, and the panel lists them all. */
const LISTED = 4;

type NamedAlert = ProcessAlert & { agent?: string };

interface MarkProps {
    alerts: readonly NamedAlert[];
    className?: string;
}

/*
 * The mark a node with a process warning wears. It opens the processes panel, where the warning
 * carries its button; the mark itself never acts on a process.
 */
export function ProcessAlertMark({ alerts, className }: MarkProps) {
    return alerts.length === 0 ? null : <AlertMark alerts={alerts} className={className} opens />;
}

/* The same mark in a row that has a press of its own, so it only tells. */
export function ProcessAlertIcon({ alerts }: Pick<MarkProps, 'alerts'>) {
    return alerts.length === 0 ? null : <AlertMark alerts={alerts} />;
}

/* Only a node with a warning keeps a clock, which moves the elapsed time in its label once a minute. */
function AlertMark({ alerts, className, opens = false }: MarkProps & { opens?: boolean }) {
    const now = useNow(MINUTE_MS);
    const look = clsx('inline-flex shrink-0 items-center text-status-needs-you', className);
    const name = alerts.map((alert) => (alert.agent === undefined ? alertText(alert, now) : `${alert.agent}: ${alertText(alert, now)}`)).join('. ');
    const icon = <Icon icon={TriangleAlert} size={12} />;

    return (
        <Tooltip label={<AlertList alerts={alerts} now={now} />}>
            {opens ? (
                <span
                    role="button"
                    tabIndex={-1}
                    aria-label={name}
                    className={look}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        useUi.getState().setPanel({ open: true, kind: 'processes' });
                    }}
                >
                    {icon}
                </span>
            ) : (
                <span role="img" aria-label={name} className={look}>
                    {icon}
                </span>
            )}
        </Tooltip>
    );
}

function AlertList({ alerts, now }: { alerts: readonly NamedAlert[]; now: number }) {
    const { t } = useTranslation('processes');
    const hidden = alerts.length - LISTED;

    return (
        <span className="flex flex-col gap-1.5">
            {alerts.slice(0, LISTED).map((alert) => {
                const detail = alertDetail(alert, now);

                return (
                    <span key={alert.id} className="flex flex-col">
                        {alert.agent !== undefined && <span className="text-text-muted">{alert.agent}</span>}
                        <span>{alertText(alert, now)}</span>
                        {detail !== null && <span className="text-text-muted">{detail}</span>}
                    </span>
                );
            })}
            {hidden > 0 && <span className="text-text-muted">{t('alert.more', { count: hidden })}</span>}
            <span className="text-text-muted">{t('alert.whereToAct')}</span>
        </span>
    );
}
