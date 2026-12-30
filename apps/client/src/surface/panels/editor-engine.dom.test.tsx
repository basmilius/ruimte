import { afterEach, describe, expect, test } from 'bun:test';
import { pressKey } from '../../../testing/dom';
import { installDesktop, removeDesktop } from '../../../testing/dom-helpers';
import { closedAfterTest } from '../../../testing/test-scope';
import { loadEditorEngine } from './editor-engine';

afterEach(removeDesktop);

async function savesWith(modifiers: Pick<KeyboardEventInit, 'metaKey' | 'ctrlKey'>): Promise<number> {
    const engine = await loadEditorEngine();
    const host = document.createElement('div');
    document.body.append(host);
    const editor = engine.mount(host, { text: '', theme: 'github-dark' });
    let saves = 0;

    editor.onSave(() => saves++);
    closedAfterTest(() => {
        editor.dispose();
        host.remove();
    });
    await pressKey(host.querySelector('textarea')!, 's', modifiers);

    return saves;
}

describe('the one engine of a window', () => {
    test('an editor follows the platform it opens on, whatever the engine loaded under', async () => {
        installDesktop({ platform: 'darwin' });
        expect(await savesWith({ metaKey: true })).toBe(1);
        expect(await savesWith({ ctrlKey: true })).toBe(0);

        installDesktop({ platform: 'linux' });
        expect(await savesWith({ ctrlKey: true })).toBe(1);
        expect(await savesWith({ metaKey: true })).toBe(0);
    });
});
