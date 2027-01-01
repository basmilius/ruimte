import { Icon, Tooltip, useNow } from '@adecore/ui';
import clsx from 'clsx';
import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { alertDetail, alertsDescription, alertText, listedAlerts } from '@/processes/format';
import { useUi } from '@/state/ui';
import type { SidebarAlert } from '@/surface/sidebar-rows';

const MINUTE_MS = 60_000;

interface MarkProps {
    alerts: readonly SidebarAlert[];
    className?: string;
}

/*
 * The mark a node with a process warning wears. It opens the processes panel, where the warning
 * carries its button; the mark itself never acts on a process.
 */
export function ProcessAlertMark({ alerts, className }: MarkProps) {
    return alerts.length === 0 ? null : <AlertMark alerts={alerts} className={className} opens />;
}

/*
 * The same mark in a row that has a press of its own, so it only tells. The keyboard never gets to it,
 * so the row takes the element under `descriptionId` as its description.
 */
export function ProcessAlertIcon({ alerts, descriptionId }: Pick<MarkProps, 'alerts'> & { descriptionId: string }) {
    return alerts.length === 0 ? null : <AlertMark alerts={alerts} descriptionId={descriptionId} />;
}

/* Only a node with a warning keeps a clock, which moves the elapsed time in its label once a minute. */
function AlertMark({ alerts, className, opens = false, descriptionId }: MarkProps & { opens?: boolean; descriptionId?: string }) {
    const { t } = useTranslation('processes');
    const now = useNow(MINUTE_MS);
    const look = clsx('inline-flex shrink-0 items-center text-status-needs-you', className);
    const description = alertsDescription(alerts, now);
    const icon = <Icon icon={TriangleAlert} size={12} />;

    return (
        <>
            <Tooltip label={<AlertList alerts={alerts} now={now} />}>
                {opens ? (
                    <span
                        role="button"
                        tabIndex={-1}
                        aria-label={description}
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
                    <span role="img" aria-label={t('alert.count', { count: alerts.length })} className={look}>
                        {icon}
                    </span>
                )}
            </Tooltip>
            {descriptionId !== undefined && (
                <span id={descriptionId} hidden>
                    {description}
                </span>
            )}
        </>
    );
}

function AlertList({ alerts, now }: { alerts: readonly SidebarAlert[]; now: number }) {
    const { t } = useTranslation('processes');
    const { listed, hidden } = listedAlerts(alerts);

    return (
        <span className="flex flex-col gap-1.5">
            {listed.map((alert) => {
                const detail = alertDetail(alert);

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
