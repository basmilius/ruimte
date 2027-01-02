import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NewChatModeStore } from './new-chat-mode.ts';

let home: string;

beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ruimte-new-chat-mode-'));
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

test('keeps the newest pick over a restart, and not the older one of a client that connects later', () => {
    const store = new NewChatModeStore(home);

    expect(store.get()).toBeUndefined();

    store.told({ runtimeMode: 'auto', changedAt: 20 });
    store.told({ runtimeMode: 'supervised', changedAt: 10 });
    store.told({ changedAt: 30 });
    expect(new NewChatModeStore(home).get()).toBe('auto');

    store.told({ runtimeMode: 'full-access', changedAt: 40 });
    expect(new NewChatModeStore(home).get()).toBe('full-access');
});
