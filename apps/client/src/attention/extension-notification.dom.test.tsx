import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ExtensionNotificationEvent } from '@ruimte/contracts';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { until } from '../../testing/dom';
import { notifyFromExtension } from './notifications';
import { setSoundPorts } from './sounds';

const REAL = Object.getOwnPropertyDescriptor(window, 'Notification');
const raised: string[] = [];
let restoreSounds: () => void;

beforeEach(() => {
    class FakeNotification {
        static permission = 'granted';
        onclick: (() => void) | null = null;

        constructor(title: string) {
            raised.push(title);
        }

        close(): void {}
    }

    raised.length = 0;
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: FakeNotification });
    restoreSounds = setSoundPorts({ claim: async () => true, play: async () => undefined });
});

afterEach(() => {
    restoreSounds();

    if (REAL === undefined) {
        Reflect.deleteProperty(window, 'Notification');
    } else {
        Object.defineProperty(window, 'Notification', REAL);
    }
});

test('a notification of an extension says it comes from one, also from one that calls itself Ruimte', async () => {
    const notice: ExtensionNotificationEvent = {
        id: 'acme.builds',
        name: 'Ruimte',
        projectId: 'project-1',
        title: 'Sign in again',
        body: 'Your session ended'
    };

    notifyFromExtension(LOCAL_ENDPOINT_ID, notice, new Date(2026, 9, 14, 12).getTime());
    await until(() => raised.length > 0);

    expect(raised).toEqual(['Ruimte (extension): Sign in again']);
});
