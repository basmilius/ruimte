import { messageOf } from '@adecore/ui';
import { create } from 'zustand';
import { askHome } from './pages';

/* A question on its way to the Home chat from outside its composer: the first one, or an example. */
export const useAsking = create<{ sending: boolean; failure: string | null }>(() => ({ sending: false, failure: null }));

export async function ask(endpointId: string, text: string): Promise<boolean> {
    if (useAsking.getState().sending) {
        return false;
    }

    useAsking.setState({ sending: true, failure: null });

    try {
        await askHome(endpointId, text);
        useAsking.setState({ sending: false });

        return true;
    } catch (e) {
        useAsking.setState({ sending: false, failure: messageOf(e) });

        return false;
    }
}
