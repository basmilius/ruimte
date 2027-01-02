import { CliMark } from '@adecore/agents-react/providers';
import { Button, Dialog, FormError, ScrollArea, Skeleton } from '@adecore/ui';
import type { AgentIntegration, AgentIntegrationFile, AgentIntegrationReport, AgentIntegrationsSummary, FromMachine } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    agentIntegrationsDialog,
    awaitsChoice,
    INTEGRATION_NAMES,
    isMigrated,
    pendingReview,
    providersToKeep,
    setAgentIntegration,
    useAgentIntegrations,
    useIntegrationChoice,
    withoutSkipped,
    type AgentIntegrationsOpening
} from '@/controllers/agent-integrations';
import { fireAndForget } from '@/transport-api/transport';

const OUTCOME_KEYS = {
    written: 'written',
    unchanged: 'unchanged',
    removed: 'removed',
    deleted: 'deleted',
    none: 'none',
    'kept-edited': 'keptEdited',
    missing: 'missing',
    refused: 'refused',
    failed: 'failed'
} as const;

/* One line per file of what became of it; the reports of a revoke are what a person checks the result by. */
export function IntegrationReports({ reports }: { reports: readonly AgentIntegrationReport[] }) {
    const { t } = useTranslation('settings');
    return (
        <ul className="mt-2 flex flex-col gap-1 text-xs text-text-muted">
            {reports.map((report) => (
                <li key={report.path} className="break-all">
                    <span className="text-text">{t(`agents.integrations.outcome.${OUTCOME_KEYS[report.outcome]}`, { message: report.message ?? '' })}</span>{' '}
                    <span className="font-mono">{report.path}</span>
                </li>
            ))}
        </ul>
    );
}

/*
 * What Ruimte writes for a provider and what stops working without it, as its settings row shows it. `files` is
 * null while the list loads. The consequence of saying no is only news while it is not allowed yet.
 */
export function IntegrationDetails({
    entry,
    files
}: {
    entry: Pick<FromMachine<AgentIntegration>, 'provider' | 'state'>;
    files: readonly AgentIntegrationFile[] | null;
}) {
    const { t } = useTranslation('settings');
    const own = files?.filter((file) => file.provider === entry.provider) ?? [];
    return (
        <div className="flex flex-col gap-1 text-xs text-text-muted">
            {files === null && <Skeleton className="h-4 w-48" />}
            {own.length > 0 && (
                <div>
                    <p>{t('agents.integrations.files')}</p>
                    <ul className="mt-0.5 flex flex-col gap-0.5">
                        {own.map((file) => (
                            <li key={file.path} className="font-mono break-all">
                                {file.path}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {entry.state !== 'on' && <p>{t('agents.integrations.off', { provider: INTEGRATION_NAMES[entry.provider] ?? entry.provider })}</p>}
        </div>
    );
}

interface IntegrationChoicesProps {
    summary: FromMachine<AgentIntegrationsSummary> | null;
    choice: ReturnType<typeof useIntegrationChoice>;
    /* Whether the first question takes the focus. */
    focused?: boolean;
}

/* Every CLI Ruimte may change the settings of, each with its question or what became of it. */
export function IntegrationChoices({ summary, choice: { reports, busy, error, change }, focused = false }: IntegrationChoicesProps) {
    const { t } = useTranslation('settings');
    const firstAsked = (summary?.providers ?? []).find((entry) => reports[entry.provider] === undefined && awaitsChoice(entry));

    return (
        <>
            {(summary?.providers ?? []).map((entry) => {
                const own = reports[entry.provider];
                // After a choice the card shows its state; only a file that went wrong is named.
                const failed = own?.filter((report) => report.outcome === 'failed' || report.outcome === 'refused') ?? [];
                const migrated = isMigrated(entry);
                return (
                    <section key={entry.provider} className="rounded-lg border border-border bg-surface bg-clip-padding p-3.5">
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
                            <CliMark kind={entry.provider} size={16} decorative />
                            {INTEGRATION_NAMES[entry.provider] ?? entry.provider}
                        </h3>
                        {migrated && (
                            <p className="mt-1 text-sm text-text-muted">
                                {t('agents.integrations.migrated', { provider: INTEGRATION_NAMES[entry.provider] ?? entry.provider })}
                            </p>
                        )}
                        {/* Antigravity has no hook for work under way or a question. */}
                        <p className="mt-1 text-sm text-text-muted">
                            {t(`agents.integrations.dialog.${entry.provider === 'antigravity' ? 'done' : 'status'}`)}
                        </p>
                        {failed.length > 0 ? (
                            <IntegrationReports reports={failed} />
                        ) : own === undefined && awaitsChoice(entry) ? (
                            <div className="mt-3 flex items-center gap-2">
                                <Button
                                    variant="primary"
                                    autoFocus={focused && entry === firstAsked}
                                    disabled={busy !== null}
                                    onClick={() => void change(entry.provider, true)}
                                >
                                    {t(migrated ? 'agents.integrations.keep' : 'agents.integrations.allow')}
                                </Button>
                                <Button variant="secondary" disabled={busy !== null} onClick={() => void change(entry.provider, false)}>
                                    {t(migrated ? 'agents.integrations.remove' : 'agents.integrations.deny')}
                                </Button>
                            </div>
                        ) : (
                            <p className="mt-2 text-xs text-text-muted">
                                {t(entry.state === 'on' ? 'agents.integrations.state.on' : 'agents.integrations.state.off')}
                            </p>
                        )}
                    </section>
                );
            })}
            {error !== null && <FormError>{error.message}</FormError>}
        </>
    );
}

/*
 * Asks once, per CLI, whether Ruimte may write its status hooks into that CLI's global settings. A
 * fresh machine writes nothing until a person answers; a machine that already carries the hooks
 * shows them once, preselected to stay.
 */
export function AgentIntegrationsDialog() {
    const opening = agentIntegrationsDialog.useRequest();
    // What the popup keeps showing while it animates closed.
    const [shown, setShown] = useState(opening);

    if (opening !== null && opening !== shown) {
        setShown(opening);
    }

    // The key gives every opening its own answers and failures.
    return shown === null ? null : <Consent key={shown.id} open={opening !== null} skipped={shown.skipped} />;
}

function Consent({ open, skipped }: { open: boolean; skipped: AgentIntegrationsOpening['skipped'] }) {
    const { t } = useTranslation(['settings', 'common']);
    const summary = withoutSkipped(useAgentIntegrations(), skipped);
    const choice = useIntegrationChoice();
    const { reports, busy } = choice;
    const answered = Object.keys(reports).length > 0;
    const pending = pendingReview(summary);

    // Answered in another window: nothing is left to ask here, unless this window shows the report of its own answer or waits for it.
    useEffect(() => {
        if (open && !pending && !answered && busy === null) {
            agentIntegrationsDialog.set(null);
        }
    }, [open, pending, answered, busy]);

    // Leaving a migrated row without a choice keeps what it has, which counts as having seen it.
    const close = (): void => {
        for (const provider of providersToKeep(summary, Object.keys(reports), busy)) {
            void fireAndForget('setAgentIntegration', setAgentIntegration(provider, true));
        }
        agentIntegrationsDialog.set(null);
    };

    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup className="flex w-[560px] flex-col p-5">
                <Dialog.Title>{t('settings:agents.integrations.dialog.title')}</Dialog.Title>
                <Dialog.Description className="mt-1">{t('settings:agents.integrations.dialog.description')}</Dialog.Description>
                <ScrollArea className="mt-4 -mx-1" viewportClassName="flex flex-col gap-3 px-1">
                    <IntegrationChoices summary={summary} choice={choice} focused />
                </ScrollArea>
                <Dialog.Footer>
                    <Button disabled={busy !== null} onClick={close}>
                        {t(pending ? 'settings:agents.integrations.notNow' : 'common:action.done')}
                    </Button>
                </Dialog.Footer>
            </Dialog.Popup>
        </Dialog.Root>
    );
}
