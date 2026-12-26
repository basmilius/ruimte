import { messageOf } from '@adecore/ui';
import type { Credential, FromMachine, RequestType, TunnelState } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { transportFor } from '@/transport';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';

export type TunnelChangeType = Extract<RequestType, `tunnel.${string}`>;

export type TunnelChange = (type: TunnelChangeType, payload?: object) => Promise<void>;

/*
 * The tunnels of one machine and the credentials of the clients elsewhere, read again whenever the machine says they
 * moved. Only a window that manages the machine asks for the credentials, since the machine refuses them to any other.
 * Each change is a request that answers with the state it left, so the screen never waits for the event.
 */
export function useTunnels(endpointId: string, manages: boolean) {
    const { t } = useTranslation('settings');
    const status = useEndpointConnection(endpointId).status;
    // Machines before 0.31.0 have no Tunnels.
    const answers = useMachineAnswers(endpointId, 'tunnel.link');
    const [state, setState] = useState<TunnelState | null>(null);
    const [credentials, setCredentials] = useState<FromMachine<Credential>[] | null>(null);
    const [loadFailure, setLoadFailure] = useState<string | null>(null);
    const [credentialsFailure, setCredentialsFailure] = useState<string | null>(null);
    // Apart from the load: the machine also says the state moved for a change it refuses, and the read that follows would clear the reason.
    const [refusal, setRefusal] = useState<string | null>(null);

    const load = (): void => {
        const transport = transportFor(endpointId);

        if (!transport) {
            return;
        }

        transport
            .request('tunnel.state', {})
            .then((next) => {
                setState(next);
                setLoadFailure(null);
            })
            .catch((e: unknown) => setLoadFailure(messageOf(e, t('tunnels.loadFailed'))));

        if (!manages) {
            return;
        }

        transport
            .request('credential.list', {})
            .then((next) => {
                setCredentials(next.credentials);
                setCredentialsFailure(null);
            })
            .catch((e: unknown) => setCredentialsFailure(messageOf(e, t('tunnels.clients.loadFailed'))));
    };

    useEffect(() => {
        if (status !== 'open' || !answers) {
            return;
        }

        load();

        return transportFor(endpointId)?.on('tunnel.changed', load);
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [status, answers, endpointId]);

    /* A request that answers with the new state, or the sentence the machine refused it with, for a dialog to show itself. */
    const attempt = async (type: TunnelChangeType, payload: object = {}): Promise<string | null> => {
        const transport = transportFor(endpointId);

        if (!transport) {
            return null;
        }

        setRefusal(null);

        try {
            setState((await transport.request(type as 'tunnel.install', payload as never)) as TunnelState);

            return null;
        } catch (e) {
            return messageOf(e, t('tunnels.changeFailed'));
        }
    };

    /* A request whose refusal shows under the section. */
    const change = async (type: TunnelChangeType, payload: object = {}): Promise<void> => {
        setRefusal(await attempt(type, payload));
    };

    return { answers, open: status === 'open', state, credentials, credentialsFailure, failure: refusal ?? loadFailure, load, attempt, change };
}
