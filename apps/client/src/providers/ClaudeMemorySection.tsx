import { Switch } from '@adecore/ui';
import { SettingsRow } from '@adecore/ui/settings';
import { useTranslation } from 'react-i18next';
import { useMachineSetting } from '@/machine-ui/machine-setting';
import { SettingsSection } from '@/machines/SettingsSection';
import { useEndpoints, type Endpoint } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { useEndpointConnection } from '@/transport/status';

/* Nothing for a machine that never said how the switch stands, which is one without it. */
export function ClaudeMemorySection({ endpointId }: { endpointId: string }) {
    const endpoint = useEndpoints((state) => state.endpoints.find((entry) => entry.id === endpointId));
    const shared = useServers((state) => state.byEndpoint[endpointId]?.shareClaudeMemory);

    return endpoint === undefined || shared === undefined ? null : <MemorySwitch endpoint={endpoint} shared={shared} />;
}

function MemorySwitch({ endpoint, shared }: { endpoint: Endpoint; shared: boolean }) {
    const { t } = useTranslation('settings');
    const connected = useEndpointConnection(endpoint.id).status === 'open';
    const { busy, save } = useMachineSetting(endpoint);

    return (
        <SettingsSection title={t('providers.claudeMemory.title')} scope="machine">
            <SettingsRow
                searchId="providers.claudeMemory"
                label={t('providers.claudeMemory.label')}
                description={connected ? t('providers.claudeMemory.description') : t('machine.notAnswering')}
                control={
                    <Switch
                        checked={shared}
                        onCheckedChange={(checked) => void save({ shareClaudeMemory: checked })}
                        label={t('providers.claudeMemory.label')}
                        disabled={busy || !connected}
                    />
                }
            />
        </SettingsSection>
    );
}
