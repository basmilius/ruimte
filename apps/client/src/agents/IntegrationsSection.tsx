import { CliMark } from '@adecore/agents-react/providers';
import { FormError, messageOf, Switch } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import type { AgentIntegrationFile } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IntegrationDetails, IntegrationReports } from '@/agents/AgentIntegrationsDialog';
import { INTEGRATION_NAMES, loadIntegrationFiles, useAgentIntegrations, useIntegrationChoice } from '@/controllers/agent-integrations';
import { SettingsSection } from '@/machines/SettingsSection';
import { hasLocalMachine } from '@/state/local-machine';

/* What Ruimte may write into the CLIs' global settings, per CLI, so a terminal shows its agent's status. Only this computer's own machine has it. */
export function IntegrationsSection() {
    const { t } = useTranslation('settings');
    const summary = useAgentIntegrations();
    const [files, setFiles] = useState<AgentIntegrationFile[] | null>(null);
    const [filesFailure, setFilesFailure] = useState<string | null>(null);
    const { reports, busy, error, change } = useIntegrationChoice();
    const listed = summary !== null && hasLocalMachine();

    useEffect(() => {
        if (listed) {
            void loadIntegrationFiles().then(
                (loaded) => {
                    setFiles(loaded);
                    setFilesFailure(null);
                },
                (e: unknown) => {
                    setFiles([]);
                    setFilesFailure(messageOf(e));
                }
            );
        }
    }, [listed, summary]);

    if (!listed) {
        return null;
    }

    return (
        <SettingsSection
            title={t('agents.integrations.title')}
            description={summary.fixed ? `${t('agents.integrations.description')} ${t('agents.integrations.fixed')}` : t('agents.integrations.description')}
            scope="computer"
        >
            {summary.providers.map((entry, index) => (
                <SettingsRow
                    key={entry.provider}
                    searchId={index === 0 ? 'agents.integrations' : undefined}
                    label={INTEGRATION_NAMES[entry.provider] ?? entry.provider}
                    leading={<CliMark kind={entry.provider} size={20} decorative />}
                    control={
                        <Switch
                            checked={entry.state === 'on'}
                            disabled={summary.fixed || busy !== null}
                            onCheckedChange={(checked) => void change(entry.provider, checked)}
                            label={INTEGRATION_NAMES[entry.provider] ?? entry.provider}
                        />
                    }
                >
                    <IntegrationDetails entry={entry} files={files} />
                    {reports[entry.provider] !== undefined && <IntegrationReports reports={reports[entry.provider]!} />}
                    {error?.provider === entry.provider && <FormError>{error.message}</FormError>}
                </SettingsRow>
            ))}
            {filesFailure !== null && (
                <FormError className="px-4.5 py-3 break-words">{t('agents.integrations.filesFailed', { reason: filesFailure })}</FormError>
            )}
        </SettingsSection>
    );
}
