import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type RequestType, type ViewImage } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints, type Endpoint } from '@/state/endpoints';
import { useTheme } from '@/state/theme';
import { viewImageResource } from '@/surface/view-image-resource';
import { mount, until, type Mounted } from '../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { ViewGlyph } from './ViewGlyph';

const LIGHT = 'a'.repeat(64);
const DARK = 'b'.repeat(64);

const studio: Endpoint = {
    id: 'studio',
    label: 'Studio',
    httpBaseUrl: 'http://studio.local:4210',
    wsBaseUrl: 'ws://studio.local:4210',
    reachability: 'lan',
    daemonId: 'studio',
    daemonPublicKey: null
};

const image: ViewImage = { light: { digest: LIGHT, ext: 'png' } };
const both: ViewImage = { light: { digest: LIGHT, ext: 'png' }, dark: { digest: DARK, ext: 'svg' } };
const previousTheme = useTheme.getState().resolved;

let page: Mounted;
let machine: FakeMachine;
let release: () => void;

beforeEach(() => {
    useEndpoints.getState().add(studio);
    machine = new FakeMachine();
    release = connectFakeMachine(machine, studio.id);
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    release();
    useEndpoints.getState().remove(studio.id);
    useTheme.setState({ resolved: previousTheme });
});

function shownImage(): HTMLImageElement | null {
    return page.host.querySelector<HTMLImageElement>('img[data-view-image]');
}

describe('the variant a view shows', () => {
    test('is the light one in the light theme, and in the dark theme while the view has no dark one', () => {
        const target = { projectId: 'atlas', viewId: 'canvas' };

        expect(viewImageResource(both, target, 'light')).toEqual({ kind: 'viewIcon', ...target, theme: 'light', version: LIGHT });
        expect(viewImageResource(image, target, 'dark')).toEqual({ kind: 'viewIcon', ...target, theme: 'light', version: LIGHT });
    });

    test('is the dark one in the dark theme where the view has it', () => {
        expect(viewImageResource(both, { projectId: 'atlas', viewId: 'canvas' }, 'dark')).toMatchObject({ theme: 'dark', version: DARK });
    });
});

describe('the glyph of a view with an image', () => {
    test('wears the image over the symbol it kept, from the machine and project it is in', async () => {
        await page.render(
            <ViewGlyph id="canvas" kind="canvas" icon={{ kind: 'lucide', value: 'rocket' }} image={image} projectId="atlas" endpointId={studio.id} />
        );

        await until(() => shownImage() !== null);
        expect(shownImage()!.getAttribute('src')).toBe(`http://studio.local:4210/projects/atlas/views/canvas/icon?v=${LIGHT}&theme=light`);
        expect(page.host.querySelector('svg')).toBeNull();
    });

    test('follows the theme to the dark variant', async () => {
        await act(async () => useTheme.setState({ resolved: 'dark' }));
        await page.render(<ViewGlyph id="canvas" kind="canvas" image={both} projectId="atlas" endpointId={studio.id} />);

        await until(() => shownImage() !== null);
        expect(shownImage()!.dataset.viewImage).toBe(DARK);
        expect(shownImage()!.getAttribute('src')).toContain('theme=dark');
    });

    test('gives the symbol it kept back when the bytes cannot be read', async () => {
        await page.render(
            <ViewGlyph id="canvas" kind="canvas" icon={{ kind: 'lucide', value: 'rocket' }} image={image} projectId="atlas" endpointId={studio.id} />
        );
        await until(() => shownImage() !== null);

        await act(async () => {
            shownImage()!.dispatchEvent(new Event('error'));
        });

        await until(() => shownImage() === null);
        expect(page.host.querySelector('svg.lucide-rocket')).not.toBeNull();
    });

    test('on a machine from before view images wears the symbol it kept and asks for no bytes', async () => {
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'project.setViewImage'));
        await page.render(
            <ViewGlyph id="canvas" kind="canvas" icon={{ kind: 'lucide', value: 'rocket' }} image={image} projectId="atlas" endpointId={studio.id} />
        );

        expect(page.host.querySelector('img')).toBeNull();
        expect(page.host.querySelector('[data-view-image-pending]')).toBeNull();
        expect(page.host.querySelector('svg.lucide-rocket')).not.toBeNull();
    });

    test('without an image looks as it always did', async () => {
        await page.render(<ViewGlyph id="canvas" kind="canvas" icon={{ kind: 'lucide', value: 'rocket' }} projectId="atlas" endpointId={studio.id} />);

        expect(page.host.querySelector('img')).toBeNull();
        expect(page.host.querySelector('svg.lucide-rocket')).not.toBeNull();
    });
});
