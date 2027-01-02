import { useTranslation } from 'react-i18next';
import { useEndpointConnection } from '@/transport/status';

/*
 * What a section about a held machine says while the machine cannot answer, or null once it can. Only the first
 * try counts as connecting, so a machine that is down does not switch between the two on every retry.
 */
export function useMachineWait(endpointId: string): string | null {
    const { t } = useTranslation('settings');
    const { status, noLink, attempts } = useEndpointConnection(endpointId);

    if (status === 'open') {
        return null;
    }

    // Without a link the hold is still to come, since an effect takes it after the first render.
    return noLink === true || (status === 'connecting' && attempts === 0) ? t('machine.connecting') : t('machine.notAnswering');
}
