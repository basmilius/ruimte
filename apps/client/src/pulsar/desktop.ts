import type { LoginCallback } from '@ruimte/desktop-bridge';
import { z } from 'zod';
import { desktop } from '@/desktop/bridge';
import type { KeyValueStorage } from '@/state/stored-json';
import type { LoginRedirect } from './login';
import { RestoredSessionSchema, SessionViewSchema, type SessionKeeper } from './session';

const LoginCallbackSchema: z.ZodType<LoginCallback> = z.object({ code: z.string().nullable(), state: z.string().nullable(), error: z.string().nullable() });

export interface PulsarPlatform {
    keeper: SessionKeeper;
    addressBook(): Promise<string>;
    /* A login that comes back while this page waits for it: the desktop shell's loopback listener. */
    redirect?: LoginRedirect;
    /* A login that leaves this page and comes back to it on `redirectUri`: the web client. */
    web?: { redirectUri: string; storage: KeyValueStorage };
}

/*
 * The desktop shell as that platform: its loopback listener, the system browser, and its vault for the
 * refresh token. Null in a plain browser, which has neither a listener nor a place a page cannot read,
 * so signing in is not offered there. Every answer is parsed, since it crossed a process boundary.
 */
export function desktopPulsar(): PulsarPlatform | null {
    const bridge = desktop();
    const pulsar = bridge?.pulsar;
    if (!bridge || !pulsar) {
        return null;
    }
    return {
        addressBook: () => pulsar.addressBook(),
        redirect: {
            listen: () => pulsar.listen(),
            open: (url) => bridge.openExternal(url),
            callback: async () => LoginCallbackSchema.parse(await pulsar.callback()),
            cancel: () => pulsar.cancel()
        },
        keeper: {
            exchange: async (payload) => SessionViewSchema.parse(await pulsar.exchange(payload)),
            refresh: async () => SessionViewSchema.nullable().parse(await pulsar.refresh()),
            restore: async () => RestoredSessionSchema.nullable().parse(await pulsar.restore()),
            signOut: () => pulsar.signOut()
        }
    };
}
