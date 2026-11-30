import { useLocale, useServer, useServerEvent } from '@ruimte/extension/client';
import { Button, SettingsRow, SettingsSection } from '@ruimte/extension/ui';
import type { TracklineServer } from '../server/index';

/* The Account tab of Trackline's settings: whose account the key is, and a way to let go of it. */
export default function AccountSettings() {
    const { t } = useLocale();
    const server = useServer<TracklineServer>();
    const account = server.account.use();
    const name = account.ok ? account.value : null;

    useServerEvent('issues.changed', () => server.account.reload());

    return (
        <SettingsSection title={t('accountTitle')}>
            <SettingsRow
                label={name === null ? t('accountNone') : t('accountConnected', { name })}
                description={t('accountDescription')}
                control={
                    name === null ? null : (
                        <Button variant="secondary" onClick={() => void server.disconnect()}>
                            {t('accountDisconnect')}
                        </Button>
                    )
                }
            />
        </SettingsSection>
    );
}
