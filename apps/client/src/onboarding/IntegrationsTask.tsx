import { Button } from '@adecore/ui';
import type { AgentIntegrationsSummary, FromMachine } from '@ruimte/contracts';
import { SlidersHorizontal } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { IntegrationChoices } from '@/agents/AgentIntegrationsDialog';
import { askingProviders, putOffAgentIntegrations, useIntegrationChoice } from '@/controllers/agent-integrations';
import { TaskNote, TaskPane } from '@/onboarding/TaskPane';

interface IntegrationsTaskProps {
    summary: FromMachine<AgentIntegrationsSummary>;
    next: { label: string; go(): void };
    /* The person answered for a CLI, whose result belongs on screen also when that was the last one. */
    onAnswer(): void;
}

export function IntegrationsTask({ summary, next, onAnswer }: IntegrationsTaskProps) {
    const { t } = useTranslation(['onboarding', 'settings']);
    const choice = useIntegrationChoice();
    const pending = askingProviders(summary).length > 0;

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
            <IntegrationChoices summary={summary} choice={{ ...choice, change }} />
        </TaskPane>
    );
}
