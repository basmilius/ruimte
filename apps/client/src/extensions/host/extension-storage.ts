import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import { storedJson, storedKeys, storedText } from '@/state/stored-json';

const PREFIX = 'ruimte.extension.';
const listeners = new Set<() => void>();
// The last text read of each key and what it held, so a value keeps its identity until another text is stored.
const parsed = new Map<string, { text: string; value: unknown }>();

/* Where an extension keeps a key on this computer. */
export function storageKey(id: string, key: string): string {
    return `${PREFIX}${id}.${key}`;
}

export function settingKey(id: string, key: string): string {
    return storageKey(id, `setting.${key}`);
}

function announce(): void {
    // A copy, since a `Set` goes on over what it gains: a watch that starts in another one hears from the next change on.
    for (const listener of [...listeners]) {
        listener();
    }
}

/* Where a key an extension names itself is kept on this computer. */
export function computerKey(id: string, key: string): string {
    return `${PREFIX}${id}.${key}`;
}

/* Every key the extension named that holds a value on this computer, without what a person chose in its settings. */
export function computerKeys(id: string): string[] {
    const prefix = computerKey(id, '');
    const settings = settingKey(id, '');

    return storedKeys(prefix)
        .filter((key) => !key.startsWith(settings))
        .map((key) => key.slice(prefix.length))
        .toSorted();
}

/* False when the browser refused it, so the caller can say the value was not kept. Undefined clears the key, as it does on a machine. */
export function writeExtensionStorage(key: string, value: unknown): boolean {
    if (value === undefined) {
        removeExtensionStorage(key);

        return true;
    }

    const kept = storedJson(key, z.unknown()).write(value);

    announce();

    return kept;
}

export function removeExtensionStorage(key: string): void {
    storedText(key).remove();
    announce();
}

/* `storage` fires in every window but the writer, so a key another window wrote is read again here too. */
function fromOtherWindows(event: StorageEvent): void {
    if (event.key === null || event.key.startsWith(PREFIX)) {
        announce();
    }
}

export function subscribeStorage(listener: () => void): () => void {
    // Without a page there is no other window to hear, only this one's own writes.
    const page = typeof window === 'undefined' ? null : window;

    if (listeners.size === 0) {
        page?.addEventListener('storage', fromOtherWindows);
    }

    listeners.add(listener);

    return () => {
        listeners.delete(listener);

        if (listeners.size === 0) {
            page?.removeEventListener('storage', fromOtherWindows);
        }
    };
}

function jsonOf(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

/* What a key holds now, or undefined for none and for text that is no JSON: the same object for the same stored text. */
export function readExtensionStorage(key: string): unknown {
    const text = storedText(key).read();

    if (text === null) {
        parsed.delete(key);

        return undefined;
    }

    const known = parsed.get(key);

    if (known?.text === text) {
        return known.value;
    }

    const value = jsonOf(text);

    parsed.set(key, { text, value });

    return value;
}

/* Calls back once the key holds another text, from this window or another. */
export function watchExtensionStorage(key: string, listener: () => void): () => void {
    let text = storedText(key).read();

    return subscribeStorage(() => {
        const next = storedText(key).read();

        if (next !== text) {
            text = next;
            listener();
        }
    });
}

export function useExtensionStorage<Value>(key: string, initial: Value): Value {
    const stored = useSyncExternalStore(subscribeStorage, () => readExtensionStorage(key));

    return stored === undefined ? initial : (stored as Value);
}
