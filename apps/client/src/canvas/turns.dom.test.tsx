import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectNode } from '@ruimte/contracts';
import { act } from 'react';
import { NODES_AT_ONCE } from '@/canvas/turns';
import { canvasOfNode } from '@/state/canvas';
import { openCanvasPage, type CanvasPage } from '../../testing/canvas-page';
import { FakeMachine } from '../../testing/fake-machine';

const TEXT = 'one\ntwo\nthree';

/* Six files in a row; with the camera below, the middle of the screen lies over the third. */
const FILES: ProjectNode[] = Array.from({ length: 6 }, (_, i) => ({
    id: `file-${i}`,
    kind: 'file',
    title: `notes-${i}.txt`,
    path: `notes-${i}.txt`,
    x: i * 500,
    y: 0,
    w: 400,
    h: 300
}));

const MAIN: ProjectCanvasView = { kind: 'canvas', id: 'main', name: 'Main', nodes: FILES, texts: [], edges: [], layouts: [] };

const request = globalThis.requestAnimationFrame;

let machine: FakeMachine;
let canvas: CanvasPage;
let frames: FrameRequestCallback[];

/* The files still showing their name plate, in place of the file. */
function plated(): string[] {
    return FILES.filter((file) => {
        const node = canvas.page.host.querySelector(`[data-node-id="${file.id}"]`);

        return [...(node?.querySelectorAll('[aria-hidden="true"]') ?? [])].some((element) => element.textContent === file.title);
    }).map((file) => file.id);
}

/* Runs what the page asked of the next frame. */
async function nextFrame(): Promise<void> {
    const due = frames.splice(0);

    await act(async () => {
        for (const callback of due) {
            callback(0);
        }
    });
}

beforeEach(async () => {
    frames = [];
    globalThis.requestAnimationFrame = (callback) => frames.push(callback);
    machine = new FakeMachine();
    machine.answer('fs.read', () => ({ kind: 'text', text: TEXT, encoding: 'utf-8', size: TEXT.length, mtime: 1, language: 'text' }) as never);
    canvas = await openCanvasPage(machine, [MAIN], FILES[0]!.id);
    await act(async () => {
        canvasOfNode(FILES[0]!.id)!.getState().setViewport({ w: 1280, h: 800 });
        canvasOfNode(FILES[0]!.id)!.getState().setCamera({ x: 0, y: 0, zoom: 0.5 });
    });
});

afterEach(async () => {
    globalThis.requestAnimationFrame = request;
    await canvas.close();
});

test('a canvas that opens fills its bodies a few per frame, nearest the middle of the screen first', async () => {
    expect(plated()).toHaveLength(FILES.length);

    await nextFrame();

    expect(plated()).toEqual(['file-0', 'file-5']);

    await nextFrame();

    expect(plated()).toEqual([]);
});

/* One more than a canvas opens in one go. */
const NOTES: ProjectNode[] = Array.from({ length: NODES_AT_ONCE + 1 }, (_, i) => ({
    id: `note-${i}`,
    kind: 'note',
    title: `Note ${i}`,
    x: (i % 10) * 100,
    y: Math.floor(i / 10) * 100,
    w: 80,
    h: 80,
    body: ''
}));

/* The nodes drawn so far; one that waits is a sheet without a header. */
function drawn(): string[] {
    return [...canvas.page.host.querySelectorAll<HTMLElement>('[data-node-id]')]
        .filter((node) => node.querySelector('[data-node-header]') !== null)
        .map((node) => node.dataset.nodeId!);
}

async function openNotes(count: number): Promise<void> {
    await canvas.close();
    frames = [];
    canvas = await openCanvasPage(machine, [{ ...MAIN, nodes: NOTES.slice(0, count) }], NOTES[0]!.id);
    await act(async () => {
        canvasOfNode(NOTES[0]!.id)!.getState().setViewport({ w: 1280, h: 800 });
        canvasOfNode(NOTES[0]!.id)!.getState().setCamera({ x: 0, y: 0, zoom: 1 });
    });
}

test('a canvas with many nodes puts every node in its place at once and draws them a few per frame', async () => {
    await openNotes(NOTES.length);

    expect(canvas.page.host.querySelectorAll('[data-node-id]')).toHaveLength(NOTES.length);
    expect(drawn()).toEqual([]);

    await nextFrame();

    expect(drawn()).toHaveLength(12);

    for (let i = 0; i < 3; i += 1) {
        await nextFrame();
    }

    expect(drawn()).toHaveLength(NOTES.length);
});

test('a node a person works in is drawn without waiting for its turn', async () => {
    await openNotes(NOTES.length);
    await act(async () => canvasOfNode('note-40')!.getState().activateNode('note-40'));

    expect(drawn()).toEqual(['note-40']);
});

test('a canvas with few nodes draws them all at once', async () => {
    await openNotes(NODES_AT_ONCE);

    expect(drawn()).toHaveLength(NODES_AT_ONCE);
});
