import { Button } from '@adecore/ui';
import type { AgentIntegrationsSummary, FromMachine } from '@ruimte/contracts';
import { SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IntegrationChoices } from '@/agents/AgentIntegrationsDialog';
import { integrationsPutOff, pendingReview, putOffAgentIntegrations, useIntegrationChoice, withoutSkipped } from '@/controllers/agent-integrations';
import { TaskNote, TaskPane } from '@/onboarding/TaskPane';

interface IntegrationsTaskProps {
    summary: FromMachine<AgentIntegrationsSummary>;
    next: { label: string; go(): void };
    /* The person answered for a CLI, whose result belongs on screen also when that was the last one. */
    onAnswer(): void;
}

const NONE: ReadonlySet<string> = new Set();

export function IntegrationsTask({ summary, next, onAnswer }: IntegrationsTaskProps) {
    const { t } = useTranslation(['onboarding', 'settings']);
    const choice = useIntegrationChoice();
    // Taken before this task puts off what it shows. A person who comes back with nothing new to answer wants the skipped ones.
    const [skipped] = useState(() => (pendingReview(withoutSkipped(summary, integrationsPutOff())) ? integrationsPutOff() : NONE));
    const shown = withoutSkipped(summary, skipped);
    const pending = pendingReview(shown);

    // Asked here, so the dialog does not ask the same right after the list.
    useEffect(() => putOffAgentIntegrations(summary), [summary]);

    const change = (...answer: Parameters<typeof choice.change>): Promise<void> => {
        onAnswer();

        return choice.change(...answer);
    };

    return (
        <TaskPane
            icon={SlidersHorizontal}
            title={t('tasks.integrations.title')}
            subtitle={t('tasks.integrations.header')}
            footer={
                <>
                    <span className="grow">
                        {pending && (
                            <Button className="-ml-3" disabled={choice.busy !== null} onClick={next.go}>
                                {t('hub.skip')}
                            </Button>
                        )}
                    </span>
                    {!pending && (
                        <Button variant="primary" onClick={next.go}>
                            {next.label}
                        </Button>
                    )}
                </>
            }
        >
            <TaskNote>{t('settings:agents.integrations.dialog.description')}</TaskNote>
            <IntegrationChoices summary={shown} choice={{ ...choice, change }} />
        </TaskPane>
    );
}
