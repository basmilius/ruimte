import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FsReadBinary } from '@ruimte/contracts';
import { act } from 'react';
import { fileSource } from '@/surface/panels/file-source';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { windowWorkspace } from '@/workspace/window';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { ImageFile } from './ImageFile';
import { MediaFile } from './MediaFile';

let workspace: FakeWorkspace;
let page: Mounted;
let canPlayType: typeof HTMLMediaElement.prototype.canPlayType;

function read(mime: string, mtime: number): FsReadBinary {
    return { kind: 'binary', mime, size: 10, mtime };
}

async function draw(mtime: number, kind: 'image' | 'video'): Promise<void> {
    await page.render(
        <ConnectionProvider connection={windowWorkspace()!.connection}>
            {kind === 'image' ? (
                <ImageFile source={fileSource('/work/atlas/a.png')} name="a.png" read={read('image/png', mtime)} />
            ) : (
                <MediaFile kind="video" source={fileSource('/work/atlas/a.mp4')} name="a.mp4" read={read('video/mp4', mtime)} />
            )}
        </ConnectionProvider>
    );
}

beforeEach(async () => {
    canPlayType = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = () => 'maybe';
    workspace = await openFakeWorkspace(new FakeMachine(), { views: [] }, { activeViewId: null, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    HTMLMediaElement.prototype.canPlayType = canPlayType;
});

describe('a picture or video that failed to load', () => {
    test.each([
        ['image', 'img'],
        ['video', 'video']
    ] as const)('loads again once the %s file changes', async (kind, element) => {
        await draw(1, kind);
        await until(() => page.host.querySelector(element) !== null);
        await act(async () => {
            page.host.querySelector(element)!.dispatchEvent(new Event('error'));
        });
        expect(page.host.querySelector(element)).toBeNull();

        await draw(2, kind);
        await until(() => page.host.querySelector(element) !== null);
    });
});
