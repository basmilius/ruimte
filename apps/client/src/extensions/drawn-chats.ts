import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import { useInstalledExtensions } from '@/extensions/installed';
import { extensionsInSafeMode } from '@/extensions/safe-mode';
import { memoByIdentity } from '@/state/identity-memo';

function drawsAll(): boolean {
    return true;
}

function drawsNone(): boolean {
    return false;
}

/* One function per state of the list, so every chat that asks is told the same and can share what it makes of it. */
const drawsRunning = memoByIdentity((installed: readonly InstalledClientExtension[], failures: Readonly<Record<string, string>>) => {
    const running = new Set(
        installed.filter((entry) => entry.enabled && entry.hasClient && !Object.hasOwn(failures, entry.manifest.id)).map((entry) => entry.manifest.id)
    );

    return (extensionId: string): boolean => running.has(extensionId);
});

/*
 * Which extensions draw their own chats in this window. A chat whose extension is gone, off, without a client part,
 * failed to load or held back by safe mode is listed like any other, so a person still reaches what was said in it.
 * Until the list came, each one still draws.
 */
export function chatDrawers(
    installed: readonly InstalledClientExtension[],
    listed: boolean,
    safeMode: boolean,
    failures: Readonly<Record<string, string>>
): (extensionId: string) => boolean {
    if (safeMode) {
        return drawsNone;
    }

    if (!listed) {
        return drawsAll;
    }

    return drawsRunning(installed, failures);
}

export function useChatDrawers(): (extensionId: string) => boolean {
    const installed = useInstalledExtensions((state) => state.installed);
    const listed = useInstalledExtensions((state) => state.listed === true);
    const failures = useInstalledExtensions((state) => state.failures);

    return chatDrawers(installed, listed, extensionsInSafeMode(), failures);
}
