import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
    projectSidebarViews,
    REQUEST_SCHEMAS,
    sameViewImage,
    viewIconOf,
    viewImageOf,
    withViewIcon,
    withViewImage,
    type ProjectContent,
    type ProjectSummary,
    type ProjectView,
    type RequestType,
    type ViewImage
} from '@ruimte/contracts';
import { act } from 'react';
import { viewDialog } from '@/project/dialogs';
import { askViewSettings } from '@/project/views';
import { useDocument } from '@/state/document';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { useSidebarProjects } from '../project/sidebar-projects';

const UPLOADED = 'c'.repeat(64);
const KEPT: ViewImage = { light: { digest: 'a'.repeat(64), ext: 'png' } };

const background: ProjectSummary = {
    projectId: 'background',
    name: 'Background',
    color: 'blue',
    folder: '/work/background',
    lastOpenedAt: 1,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'B' },
    nameSource: 'chosen'
};

const previousScope = useSettings.getState().sidebarScope;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
// What the fake machine's file holds, so a request it answers moves the same document a save does.
let file: { rev: number; content: Omit<ProjectContent, 'name' | 'color'> & Partial<ProjectContent> };

function startViews(): ProjectView[] {
    return [
        { kind: 'drawing', id: 'sketch', name: 'Sketch', icon: { kind: 'lucide', value: 'rocket' } },
        { kind: 'diagram', id: 'board', name: 'Board', icon: { kind: 'lucide', value: 'star' }, iconImage: KEPT }
    ];
}

function viewOnFile(id: string): ProjectView | undefined {
    return file.content.views.find((view) => view.id === id);
}

// The digest each next upload gets, in order; the machine names it by the bytes, which these tests leave the same.
let uploads: string[] = [];

function answerViewImages(): void {
    uploads = [];
    machine.answer('project.setViewImage', ({ viewId, rev, image }) => {
        if (rev !== file.rev) {
            throw new TransportError('rev-conflict', 'The file moved on');
        }
        const view = viewOnFile(viewId)!;
        const previous = { image: viewImageOf(view), icon: viewIconOf(view) };
        let views = file.content.views;
        let next: ViewImage | null;
        if (image === null) {
            next = null;
        } else if ('restore' in image) {
            if (!sameViewImage(previous.image, image.expect.image) || previous.icon?.value !== image.expect.icon?.value) {
                throw new TransportError('view-image-changed', 'The view wears something else now');
            }
            if (image.icon !== undefined) {
                views = withViewIcon(views, viewId, image.icon) ?? views;
            }
            next = image.restore;
        } else {
            next = { light: { digest: uploads.shift() ?? UPLOADED, ext: 'png' } };
        }
        views = withViewImage(views, viewId, next) ?? views;
        file = { rev: file.rev + 1, content: { ...file.content, views } };
        return { rev: file.rev, image: next, previous };
    });
}

function sidebarRow(id: string): HTMLElement | undefined {
    return [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row]')].find((entry) => entry.dataset.sidebarRow?.endsWith(`view:${id}`));
}

function rowImage(id: string): HTMLImageElement | null {
    return sidebarRow(id)?.querySelector<HTMLImageElement>('img[data-view-image]') ?? null;
}

function dialog(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[role="dialog"]');
}

function button(label: string, within: ParentNode = document): HTMLButtonElement | null {
    return [...within.querySelectorAll<HTMLButtonElement>('button')].find((entry) => entry.textContent?.trim() === label) ?? null;
}

async function openSettings(viewId: string): Promise<void> {
    await act(async () => askViewSettings(viewId));
    await until(() => dialog() !== null);
}

async function chooseFile(bytes: number, type = 'image/png'): Promise<void> {
    const input = dialog()!.querySelector<HTMLInputElement>('input[data-view-image-input]')!;
    const picked = new File([new Uint8Array(bytes)], 'logo.png', { type });
    Object.defineProperty(input, 'files', { configurable: true, value: [picked] });
    await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
}

async function undoFromToast(): Promise<void> {
    await until(() => useToasts.getState().toasts.some((toast) => toast.action !== undefined));
    await act(async () =>
        useToasts
            .getState()
            .toasts.find((toast) => toast.action !== undefined)!
            .action!.run()
    );
}

async function open(features?: readonly RequestType[]): Promise<void> {
    machine = new FakeMachine();
    file = { rev: 1, content: { views: startViews() } };
    workspace = await openFakeWorkspace(machine, { views: startViews() }, { activeViewId: 'sketch', views: {} });
    machine.answer('project.save', ({ baseRev, content }) => {
        file = { rev: baseRev + 1, content };
        return { rev: file.rev } as never;
    });
    machine.answer('project.open', () => ({
        summary: { ...background, projectId: 'project-atlas', name: 'Atlas', folder: '/work/atlas' },
        document: { name: 'Atlas', color: '#000', ...file.content, version: 3 as const, rev: file.rev },
        local: { activeViewId: 'sketch', views: {} }
    }));
    machine.answer('project.sidebar', () => ({
        projects: [{ summary: background, views: projectSidebarViews([{ kind: 'drawing', id: 'far', name: 'Far', iconImage: KEPT }], []) }]
    }));
    answerViewImages();
    if (features !== undefined) {
        machine.answersOnly(features);
    }
    machine.emit('project.summary', { summary: background });
    useSettings.setState({ sidebarScope: 'all-open' });
    page = mount();
    await page.renderApp();
    await until(() => sidebarRow('sketch') !== undefined);
}

beforeEach(() => {
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
});

afterEach(async () => {
    // The open settings dialog would otherwise sit over the next file's window and take its keys.
    await act(async () => viewDialog.set(null));
    await page?.unmount();
    workspace?.close();
    useToasts.setState({ toasts: [] });
    useSettings.setState({ sidebarScope: previousScope });
    useSidebarProjects.setState({ order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null });
});

describe('the image of a view', () => {
    test('chosen in its settings, goes to the machine and shows in the list and the dialog, and undo takes it back', async () => {
        await open();
        await openSettings('sketch');
        expect(dialog()!.textContent).toContain('Picked here');

        await clickOn(button('Choose image…', dialog()!));
        await chooseFile(1024);

        await until(() => machine.requests('project.setViewImage').length === 1);
        const [sent] = machine.requests('project.setViewImage');
        expect(sent).toMatchObject({ projectId: 'project-atlas', viewId: 'sketch', variant: 'light', image: { mime: 'image/png' } });
        await until(() => rowImage('sketch')?.dataset.viewImage === UPLOADED);
        expect(rowImage('sketch')!.getAttribute('src')).toContain(`/projects/project-atlas/views/sketch/icon?v=${UPLOADED}`);
        // Beside its row, the view's cell wears it too.
        const outsideTheList = [...page.host.querySelectorAll(`img[data-view-image="${UPLOADED}"]`)].filter((image) => !image.closest('[data-sidebar-row]'));
        expect(outsideTheList.length).toBeGreaterThan(0);
        expect(dialog()!.textContent).toContain('An image');
        expect(dialog()!.querySelector(`img[data-view-image="${UPLOADED}"]`)).not.toBeNull();
        // The symbol stays underneath, for when the image goes.
        expect(viewIconOf(useDocument.getState().views.find((view) => view.id === 'sketch')!)).toEqual({ kind: 'lucide', value: 'rocket' });

        await undoFromToast();

        await until(() => machine.requests('project.setViewImage').length === 2);
        expect(machine.requests('project.setViewImage')[1]!.image).toEqual({
            restore: null,
            expect: { image: { light: { digest: UPLOADED, ext: 'png' } }, icon: { kind: 'lucide', value: 'rocket' } }
        });
        await until(() => rowImage('sketch') === null);
        expect(sidebarRow('sketch')!.querySelector('svg.lucide-rocket')).not.toBeNull();
    });

    test('larger than 256 KB is refused in the dialog before anything is sent', async () => {
        await open();
        await openSettings('sketch');

        await chooseFile(256 * 1024 + 1);

        await until(() => dialog()!.textContent?.includes('That image is larger than 256 KB') === true);
        expect(machine.requests('project.setViewImage')).toHaveLength(0);
    });

    test('removed, gives the symbol the view kept back', async () => {
        await open();
        await until(() => rowImage('board') !== null);
        await openSettings('board');

        await clickOn(button('Remove image', dialog()!));

        await until(() => rowImage('board') === null);
        expect(machine.requests('project.setViewImage')[0]).toMatchObject({ viewId: 'board', image: null });
        expect(sidebarRow('board')!.querySelector('svg.lucide-star')).not.toBeNull();
        expect(button('Remove image', dialog()!)).toBeNull();
    });

    test('a symbol picked takes the image away at once, and undo puts back the image and the symbol under it', async () => {
        await open();
        await openSettings('board');

        await clickOn(dialog()!.querySelector('button[aria-labelledby]'));
        const rocket = (): Element | null => document.querySelector('[role="radio"] svg.lucide-rocket')?.closest('[role="radio"]') ?? null;
        await until(() => rocket() !== null);
        await clickOn(rocket());

        await until(() => viewImageOf(useDocument.getState().views.find((view) => view.id === 'board')!) === null);
        expect(dialog()!.textContent).toContain('Picked here');

        // The undo writes the symbol out first, so the machine holds it to what the file has then.
        await undoFromToast();

        await until(() => machine.requests('project.setViewImage').length === 1);
        expect(machine.requests('project.setViewImage')[0]!.image).toEqual({
            restore: KEPT,
            icon: { kind: 'lucide', value: 'star' },
            expect: { image: null, icon: { kind: 'lucide', value: 'rocket' } }
        });
        await until(() => rowImage('board')?.dataset.viewImage === KEPT.light.digest);

        // With the image gone again, the star from before the pick is what shows, not the rocket.
        await until(() => button('Remove image', dialog()!) !== null);
        await clickOn(button('Remove image', dialog()!));
        await until(() => rowImage('board') === null);
        expect(sidebarRow('board')!.querySelector('svg.lucide-star')).not.toBeNull();
    });

    test("undo after a write another client got in first puts back that client's image, not the one this screen had", async () => {
        const theirs: ViewImage = { light: { digest: 'b'.repeat(64), ext: 'png' } };
        await open();
        await until(() => rowImage('board')?.dataset.viewImage === KEPT.light.digest);
        // Another client gives Board its image B; this window still shows A when it uploads C.
        file = { rev: file.rev + 1, content: { ...file.content, views: withViewImage(file.content.views, 'board', theirs)! } };
        await openSettings('board');

        await chooseFile(1024);
        await until(() => rowImage('board')?.dataset.viewImage === UPLOADED);
        // The first try met the other write, and the second went over it.
        expect(machine.requests('project.setViewImage')).toHaveLength(2);

        await undoFromToast();

        await until(() => machine.requests('project.setViewImage').length === 3);
        expect(machine.requests('project.setViewImage')[2]!.image).toEqual({
            restore: theirs,
            expect: { image: { light: { digest: UPLOADED, ext: 'png' } }, icon: { kind: 'lucide', value: 'star' } }
        });
        await until(() => rowImage('board')?.dataset.viewImage === theirs.light.digest);
    });

    test('an undo another client got ahead of says so and leaves the view as it is', async () => {
        await open();
        await openSettings('sketch');
        await chooseFile(1024);
        await until(() => rowImage('sketch') !== null);
        // Another client takes the image away meanwhile.
        file = { rev: file.rev + 1, content: { ...file.content, views: withViewImage(file.content.views, 'sketch', null)! } };

        await undoFromToast();

        await until(() => useToasts.getState().toasts.some((toast) => toast.kind === 'error' && toast.title === 'Could not put the image back'));
        expect(viewImageOf(viewOnFile('sketch')!)).toBeNull();
    });

    test('of a view in another project shows in its row, from that project', async () => {
        await open();

        await until(() => rowImage('far') !== null);
        expect(rowImage('far')!.getAttribute('src')).toContain(`/projects/background/views/far/icon?v=${KEPT.light.digest}`);
    });

    test('a machine from before view images gets no buttons and is asked for no image', async () => {
        await open(Object.keys(REQUEST_SCHEMAS).filter((type) => type !== 'project.setViewImage') as RequestType[]);
        await until(() => sidebarRow('board') !== undefined);
        expect(rowImage('board')).toBeNull();
        expect(page.host.querySelector('[data-view-image-pending]')).toBeNull();
        expect(sidebarRow('board')!.querySelector('svg.lucide-star')).not.toBeNull();
        await openSettings('sketch');

        expect(button('Choose image…', dialog()!)).toBeNull();
        expect(dialog()!.querySelector('input[data-view-image-input]')).toBeNull();
    });
});
