import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { join } from 'node:path';
import { chats, useServer, useSetting, views } from '@ruimte/extension/client';
import { createTestHost, createTestServer, refusal, type TestHostOptions, type TestServer, type TestServerOptions } from '@ruimte/extension/testing';
import { createElement } from 'react';
import type { Api } from './kit/server';

/* What the test host and the test server do for a test beyond the API, which the contract suite has no place for. */

const SHOP = { id: 'shop', name: 'Shop', folder: '/work/shop' };
const BLOG = { id: 'blog', name: 'Blog', folder: '/work/blog' };
const PERMISSIONS = { 'projects.read': 'Lists', 'git.read': 'Reads', clock: 'Ticks', 'context.read': 'Lists', 'views.write': 'Makes' };

function statusOn(branch: string) {
    return { repository: true, live: true, root: '.', branch, upstream: null, ahead: 0, behind: 0, files: [], truncated: false };
}

function serverWith(options: TestServerOptions = {}): Promise<TestServer<Api>> {
    return createTestServer<Api>({ entry: join(import.meta.dir, 'kit/server.ts'), manifest: { permissions: PERMISSIONS }, project: SHOP, ...options });
}

function hostWith(options: TestHostOptions = {}) {
    return createTestHost({ entry: join(import.meta.dir, 'kit/client.ts'), manifest: { permissions: PERMISSIONS }, project: SHOP, ...options });
}

function Count() {
    const server = useServer<Api>({ reloadOn: ['count.changed'] });
    const count = server.count.use();

    return createElement('p', null, count.ok ? `count ${count.value}` : count.error.message);
}

afterEach(() => {
    setSystemTime();
});

describe('a test host on a test server', () => {
    test('hears what server/ emits, whoever had it say so', async () => {
        const server = await serverWith();
        const host = await hostWith({ answers: { server } });
        const screen = await host.render(Count);

        expect(screen.text()).toBe('count 0');

        await server.call('add');
        await screen.until(() => screen.text() === 'count 1');
    });

    test('shares its project, so a view the client makes is there for server/', async () => {
        const server = await serverWith();

        await hostWith({ answers: { server } });
        await views.create({ kind: 'canvas', name: 'Sprint' });

        expect(await server.call('viewNames', SHOP.id)).toMatchObject({ value: expect.arrayContaining(['Sprint']) });
        expect(server.views().map(({ name }) => name)).toContain('Sprint');
    });

    test('knows a chat by the project, so one it does not have takes no message', async () => {
        await hostWith({
            manifest: { permissions: { 'chats.send': 'Sends' } },
            project: { ...SHOP, nodes: [{ id: 'chat-1', kind: 'chat' }] },
            answers: { 'chats.send': () => undefined }
        });

        expect(await chats.send({ id: 'chat-gone' }, 'Hi')).toMatchObject({ error: { code: 'not-found', message: 'No chat chat-gone in this project' } });
        expect(await chats.send({ id: 'chat-1' }, 'Hi')).toMatchObject({ ok: true });
    });

    test('calls as the project in front of it', async () => {
        const server = await serverWith({ projects: [BLOG] });
        const host = await hostWith({ answers: { server } });
        const InFront = () => {
            const project = useServer<Api>().inFront.use();

            return createElement('p', null, project.ok ? project.value : project.error.message);
        };

        expect((await host.render(InFront)).text()).toBe('shop');

        host.openProject({ id: BLOG.id });

        expect((await host.render(InFront)).text()).toBe('blog');
    });
});

describe('a test server', () => {
    test('has more than one project, each with answers of its own', async () => {
        const server = await serverWith({
            project: { ...SHOP, answers: { 'git.status': () => statusOn('main') } },
            projects: [{ ...BLOG, answers: { 'git.status': () => statusOn('draft') } }]
        });

        expect(await server.call('projectNames')).toEqual({ ok: true, value: ['Shop', 'Blog'] });
        expect(await server.call('branch', 'shop')).toEqual({ ok: true, value: 'main' });
        expect(await server.call('branch', 'blog')).toEqual({ ok: true, value: 'draft' });
        expect(await server.call('branch', 'gone')).toMatchObject({ ok: false, error: { code: 'not-found' } });
        expect(await server.call('opened')).toEqual({ ok: true, value: ['shop', 'blog'] });
    });

    test('starts server/ again over what it kept', async () => {
        const server = await serverWith();

        await server.call('add');
        await server.restart();

        expect(await server.call('runs')).toEqual({ ok: true, value: 2 });
        expect(await server.call('count')).toEqual({ ok: true, value: 1 });
        // Its memory is that of the new run.
        expect(await server.call('opened')).toEqual({ ok: true, value: ['shop'] });
    });

    test('fails a write of storage until it is told to stop', async () => {
        const server = await serverWith();

        server.failStorage(refusal('failed', 'The disk is full'));

        expect(await server.call('add')).toMatchObject({ ok: false, error: { message: 'The disk is full' } });
        expect(server.emitted).toEqual([]);

        server.failStorage(null);

        expect(await server.call('add')).toMatchObject({ ok: true });
    });

    test('moves Date along with each task that falls due, and not the tasks while the computer sleeps', async () => {
        setSystemTime(new Date('2026-12-21T09:00:00Z'));

        const server = await serverWith();

        await server.clock.advance('25m');

        expect(await server.call('ticks')).toEqual({ ok: true, value: ['09:10', '09:20'] });

        server.clock.sleep('8h');
        await server.clock.advance('5m');

        expect(await server.call('ticks')).toEqual({ ok: true, value: ['09:10', '09:20', '17:30'] });
    });
});

describe('a screen', () => {
    const button = (label: string) => createElement('button', { key: label, type: 'button' }, label);

    test('presses the button with exactly the name, and names the candidates when no name decides', async () => {
        const pressed: string[] = [];
        const host = await hostWith();
        const screen = await host.render(() =>
            createElement('div', { onClick: (event: { target: HTMLElement }) => pressed.push(event.target.textContent ?? '') }, [
                button('Save as'),
                button('Save'),
                button('Save all')
            ])
        );

        await screen.click('Save');

        expect(pressed).toEqual(['Save']);
        await expect(screen.click('Save a')).rejects.toThrow('2 elements here go by Save a: <button> Save as, <button> Save all');
    });

    test("leaves React's act flag as the test had it, also after two presses at once", async () => {
        const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        const before = scope.IS_REACT_ACT_ENVIRONMENT;
        const pressed: string[] = [];
        const host = await hostWith();
        const screen = await host.render(() =>
            createElement('div', { onClick: (event: { target: HTMLElement }) => pressed.push(event.target.textContent ?? '') }, [button('One'), button('Two')])
        );

        await Promise.all([screen.click('One'), screen.click('Two')]);

        expect(pressed).toEqual(['One', 'Two']);
        expect(scope.IS_REACT_ACT_ENVIRONMENT).toBe(before);
    });

    test('draws the page of settings, whose fields change what the extension reads', async () => {
        const host = await hostWith();
        const reader = await host.render(() => createElement('p', null, `${useSetting<boolean>('loud')} ${useSetting<string>('color')}`));
        const settings = await host.renderSettings();

        await settings.click('Loud');
        await settings.type('Color', 'Blue');
        await settings.type('Time', '10:30');

        expect(reader.text()).toBe('true blue');
        expect(host.settings).toEqual({ loud: true, color: 'blue', time: '10:30' });
    });
});
