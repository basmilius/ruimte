import { describe, expect, test } from 'bun:test';
import { BrowserControlCommandSchema, BrowserControlEventSchema, BrowserControlReplySchema, type BrowserControlBinding } from '@ruimte/contracts';
import {
    CONTROL_COMMAND_BYTES,
    CONTROL_EVENT_BYTES,
    CONTROL_MAX_PENDING,
    CONTROL_REPLY_BYTES,
    CONTROL_TIMEOUT_MS,
    VIRTUAL_SESSION,
    VirtualBrowser,
    openGuestControl,
    type ControlClock,
    type ControlData,
    type ControlEvent
} from './index';

const binding: BrowserControlBinding = {
    version: 1,
    generation: 'generation',
    route: 'route',
    pageId: 'page',
    target: { projectId: 'project', kind: 'node', id: 'target' }
};
const frame = { id: 'frame', loaderId: 'loader', url: 'https://example.test/', securityOrigin: 'https://example.test', mimeType: 'text/html' };
const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };

function fixture(navigationAllowed = false) {
    let now = 100;
    let sequence = 0;
    let id = 0;
    const timers = new Map<() => void, number>();
    const clock: ControlClock = {
        now: () => now,
        after(ms, callback) {
            timers.set(callback, now + ms);
            return () => {
                timers.delete(callback);
            };
        }
    };
    const calls: { method: string; params: ControlData }[] = [];
    const output: Record<string, unknown>[] = [];
    const inserted: string[] = [];
    let onNative: ((method: string, params: unknown, sessionId?: string) => void) | undefined;
    let onLost: (() => void) | undefined;
    let onRemote: ((event: ControlEvent) => void) | undefined;
    let onRemoteLost: (() => void) | undefined;
    let detached = 0;
    let wireClosed = 0;
    let writable = true;
    const guest = openGuestControl(
        {
            sendCommand(method, params) {
                calls.push({ method, params });
                const results: Record<string, unknown> = {
                    'Page.getFrameTree': { frameTree: { frame, childFrames: [{ frame: { ...frame, id: 'child', parentId: 'frame' } }] } },
                    'Page.navigate': { frameId: frame.id, loaderId: 'next-loader' },
                    'DOM.describeNode': {
                        node: {
                            nodeId: 0,
                            backendNodeId: 17,
                            nodeType: 1,
                            nodeName: 'INPUT',
                            localName: 'input',
                            nodeValue: '',
                            shadowRoots: [{ backendNodeId: 18 }]
                        }
                    },
                    'Page.createIsolatedWorld': { executionContextId: 7 },
                    'Page.addScriptToEvaluateOnNewDocument': { identifier: 'init-script' },
                    'Runtime.evaluate': { result: { type: 'object', objectId: 'object-7' } },
                    'Runtime.callFunctionOn': { result: { type: 'string', value: 'draft-A' } },
                    'Page.captureScreenshot': { data: 'bW9jaw==' }
                };
                return Promise.resolve(results[method] ?? {});
            },
            insertText(value) {
                inserted.push(value);
                return Promise.resolve();
            },
            allowNavigation(method) {
                return method === 'Page.reload' || (method === 'Page.navigate' && navigationAllowed);
            },
            listen(onMessage, onDetached) {
                onNative = onMessage;
                onLost = onDetached;
                return () => {
                    onNative = undefined;
                    onLost = undefined;
                };
            },
            detach() {
                detached += 1;
            }
        },
        (event) => {
            const { method, params } = BrowserControlEventSchema.parse({ binding, seq: ++sequence, ...event });
            onRemote?.({ method, params });
        },
        () => onRemoteLost?.(),
        clock
    );
    let response: ((method: string, params: ControlData) => Promise<unknown>) | undefined;
    const browser = new VirtualBrowser(
        {
            async send(call, deadline) {
                const command = BrowserControlCommandSchema.parse({ binding, seq: ++sequence, requestId: 'call', deadline, ...call });
                const result = response ? await response(command.method, command.params) : await guest.run(command.method, command.params, command.deadline);
                const reply = BrowserControlReplySchema.parse({ binding, seq: command.seq, requestId: command.requestId, result });
                if ('error' in reply) {
                    throw new Error(reply.error.message);
                }
                return reply.result;
            },
            subscribe(emit, lost) {
                onRemote = emit;
                onRemoteLost = lost;
                return () => {
                    onRemote = undefined;
                    onRemoteLost = undefined;
                };
            },
            close: () => guest.close()
        },
        {
            write(message) {
                output.push(JSON.parse(message));
                return writable;
            },
            close() {
                wireClosed += 1;
            }
        },
        {
            product: 'Chrome/150',
            protocolVersion: '1.3',
            userAgent: 'Example',
            revision: 'example',
            jsVersion: '1'
        },
        clock
    );
    return {
        browser,
        guest,
        calls,
        output,
        inserted,
        timers,
        get detached() {
            return detached;
        },
        get wireClosed() {
            return wireClosed;
        },
        get listening() {
            return onNative !== undefined || onRemote !== undefined;
        },
        backpressure() {
            writable = false;
        },
        native(method: string, params: unknown, sessionId?: string) {
            onNative?.(method, params, sessionId);
        },
        loseGuest() {
            onLost?.();
        },
        mockResponse(send: NonNullable<typeof response>) {
            response = send;
        },
        advance(ms: number) {
            now += ms;
            for (const [callback, deadline] of timers) {
                if (now >= deadline) {
                    callback();
                }
            }
        },
        async call(method: string, params = {}, sessionId?: string) {
            const current = ++id;
            await browser.receive(JSON.stringify({ id: current, method, params, sessionId }));
            return output.find((message) => message.id === current);
        }
    };
}

describe('one virtual browser page', () => {
    test('replays the library and command line startup with sanitized probe messages', async () => {
        const fake = fixture();
        expect(await fake.call('Browser.getVersion')).toMatchObject({ result: { protocolVersion: '1.3' } });
        expect(await fake.call('Target.getBrowserContexts')).toMatchObject({ result: { browserContextIds: [] } });
        expect(await fake.call('Target.setAutoAttach', autoAttach)).toMatchObject({ result: {} });
        expect(await fake.call('Target.setAutoAttach', autoAttach)).toMatchObject({ result: {} });
        expect(fake.output.filter((message) => message.method === 'Target.attachedToTarget')).toHaveLength(1);
        expect(fake.output.find((message) => message.method === 'Target.attachedToTarget')).toMatchObject({
            params: { targetInfo: { browserContextId: 'ruimte-default' } }
        });
        expect(await fake.call('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: '/unused', eventsEnabled: true })).toMatchObject({
            result: {}
        });
        const page = (method: string, params = {}) => fake.call(method, params, VIRTUAL_SESSION);
        for (const [method, params] of [
            ['Page.enable', {}],
            ['Log.enable', {}],
            ['Page.setLifecycleEventsEnabled', { enabled: true }],
            ['Runtime.enable', {}],
            ['Page.addScriptToEvaluateOnNewDocument', { source: '', worldName: '__playwright_utility_world_page@0123456789abcdef0123456789abcdef' }],
            ['Network.enable', {}],
            ['Target.setAutoAttach', autoAttach],
            ['Emulation.setFocusEmulationEnabled', { enabled: true }],
            ['Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: '' }] }],
            ['Inspector.enable', {}],
            ['Runtime.runIfWaitingForDebugger', {}],
            ['Page.setInterceptFileChooserDialog', { enabled: true }]
        ] as const) {
            expect(await page(method, params)).toHaveProperty('result');
        }
        expect(await page('Page.getFrameTree')).toMatchObject({ result: { frameTree: { frame } } });
        expect(
            await page('Page.createIsolatedWorld', {
                frameId: 'child',
                worldName: '__playwright_utility_world_page@0123456789abcdef0123456789abcdef',
                grantUniveralAccess: true
            })
        ).toMatchObject({
            result: { executionContextId: 7 }
        });
        expect(fake.calls.at(-1)?.params.grantUniveralAccess).toBe(false);
        expect(await page('Runtime.evaluate', { expression: ' '.repeat(348_968), contextId: 7 })).toMatchObject({
            result: { result: { objectId: 'object-7' } }
        });
        expect(await page('Runtime.callFunctionOn', { functionDeclaration: 'function() {}', objectId: 'object-7' })).toMatchObject({
            result: { result: { value: 'draft-A' } }
        });
        expect(await page('Input.insertText', { text: 'café' })).toMatchObject({ result: {} });
        expect(fake.inserted).toEqual(['café']);
        expect(await page('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 1, y: 1, deltaY: 400 })).toHaveProperty('result');
        expect(await page('Page.captureScreenshot', { format: 'png' })).toMatchObject({ result: { data: 'bW9jaw==' } });
        expect(await fake.call('Target.detachFromTarget', { sessionId: VIRTUAL_SESSION })).toHaveProperty('result');
        expect(fake.detached).toBe(1);
        expect(fake.listening).toBe(false);
    });

    test('completes parallel Playwright startup before immediate navigation without changing guest media', async () => {
        const fake = fixture(true);
        await fake.call('Target.setAutoAttach', autoAttach);
        const features = [
            { name: 'prefers-color-scheme', value: 'light' },
            { name: 'prefers-reduced-motion', value: 'no-preference' },
            { name: 'forced-colors', value: 'none' },
            { name: 'prefers-contrast', value: 'no-preference' }
        ];
        const page = (method: string, params = {}) => fake.call(method, params, VIRTUAL_SESSION);
        const [, tree, media] = await Promise.all([
            page('Page.enable'),
            page('Page.getFrameTree'),
            page('Emulation.setEmulatedMedia', { media: '', features })
        ]);
        expect(tree).toMatchObject({ result: { frameTree: { frame } } });
        expect(media).toMatchObject({ result: {} });
        expect(await page('Page.navigate', { frameId: frame.id, url: 'https://example.test/next', referrerPolicy: 'unsafeUrl' })).toMatchObject({
            result: { frameId: frame.id, loaderId: 'next-loader' }
        });
        expect(await page('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: 'dark' }] })).toMatchObject({
            error: { code: -32602 }
        });
        expect(fake.calls.map(({ method }) => method)).toEqual(['Page.enable', 'Page.getFrameTree', 'Page.navigate']);
    });

    test('accepts Playwright mouse clicks without forwarding pressure', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        const position = { x: 216, y: 91, modifiers: 0 };
        for (const [button, buttons] of [
            ['left', 1],
            ['right', 2]
        ] as const) {
            const move = { ...position, type: 'mouseMoved', button: 'none', buttons: 0 };
            const press = { ...position, type: 'mousePressed', button, buttons, clickCount: 1 };
            const release = { ...press, type: 'mouseReleased', buttons: 0 };
            for (const [params, compatibility] of [
                [move, { force: 0 }],
                [press, { force: 0.5 }],
                [release, {}]
            ] as const) {
                expect(await fake.call('Input.dispatchMouseEvent', { ...params, ...compatibility }, VIRTUAL_SESSION)).toHaveProperty('result');
                expect(fake.calls.at(-1)).toEqual({ method: 'Input.dispatchMouseEvent', params });
            }
        }
        const count = fake.calls.length;
        const press = { ...position, type: 'mousePressed', button: 'right', buttons: 2 };
        for (const extra of [{ force: 1 }, { pointerType: 'pen' }, { tangentialPressure: 0 }]) {
            expect(await fake.call('Input.dispatchMouseEvent', { ...press, ...extra }, VIRTUAL_SESSION)).toHaveProperty('error');
        }
        expect(fake.calls).toHaveLength(count);
        fake.browser.close();
    });

    test('accepts Playwright navigation without forwarding a referrer policy', async () => {
        const fake = fixture(true);
        await fake.call('Target.setAutoAttach', autoAttach);
        await fake.call('Page.getFrameTree', {}, VIRTUAL_SESSION);
        const destination = { url: 'https://example.test/next', frameId: frame.id };
        expect(await fake.call('Page.navigate', { ...destination, referrerPolicy: 'unsafeUrl' }, VIRTUAL_SESSION)).toHaveProperty('result');
        expect(fake.calls.at(-1)).toEqual({ method: 'Page.navigate', params: destination });
        const count = fake.calls.length;
        for (const extra of [{ referrer: 'https://example.test/private' }, { referrerPolicy: 'origin' }, { url: 'file:///other' }]) {
            expect(await fake.call('Page.navigate', { ...destination, referrerPolicy: 'unsafeUrl', ...extra }, VIRTUAL_SESSION)).toHaveProperty('error');
        }
        expect(fake.calls).toHaveLength(count);
        fake.browser.close();
    });

    test('projects a described input without exposing its native shadow roots', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        await fake.call('Runtime.evaluate', { expression: 'document.querySelector("input")' }, VIRTUAL_SESSION);
        const described = await fake.call('DOM.describeNode', { objectId: 'object-7' }, VIRTUAL_SESSION);
        expect(described).toMatchObject({ result: { node: { nodeName: 'INPUT', backendNodeId: 17 } } });
        expect(described).not.toHaveProperty('result.node.shadowRoots');
        expect(await fake.call('DOM.resolveNode', { backendNodeId: 18 }, VIRTUAL_SESSION)).toHaveProperty('error');
        expect(fake.calls.at(-1)?.method).toBe('DOM.describeNode');
        fake.browser.close();
    });

    test('refuses other sessions, targets, files, destinations and unknown or extra fields', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        for (const [method, params, sessionId] of [
            ['Page.enable', {}, 'foreign'],
            ['Target.attachToTarget', { targetId: 'foreign', flatten: true }],
            ['Target.getTargetInfo', { targetId: 'foreign' }, VIRTUAL_SESSION],
            ['Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: '/other' }],
            ['Target.createBrowserContext', {}],
            ['Page.enable', { sessionId: 'native-session' }, VIRTUAL_SESSION],
            ['DOM.setFileInputFiles', { files: ['/other'] }, VIRTUAL_SESSION],
            ['Input.dispatchDragEvent', { data: { files: ['/other'] } }, VIRTUAL_SESSION],
            ['Runtime.evaluate', { expression: '', includeCommandLineAPI: true }, VIRTUAL_SESSION],
            [
                'Page.createIsolatedWorld',
                { frameId: 'foreign', worldName: '__playwright_utility_world_page@0123456789abcdef0123456789abcdef' },
                VIRTUAL_SESSION
            ],
            ['Runtime.getProperties', { objectId: 'foreign' }, VIRTUAL_SESSION],
            ['DOM.resolveNode', { backendNodeId: 19 }, VIRTUAL_SESSION],
            ['Page.navigateToHistoryEntry', { entryId: 12 }, VIRTUAL_SESSION],
            ['Page.navigate', { url: 'file:///other' }, VIRTUAL_SESSION],
            ['Network.getAllCookies', {}, VIRTUAL_SESSION],
            ['Unknown.command', {}, VIRTUAL_SESSION]
        ] as const) {
            expect(await fake.call(method, params, sessionId)).toHaveProperty('error');
        }
        expect(fake.calls).toEqual([]);
        await expect(fake.guest.run('DOM.setFileInputFiles', { files: ['/other'] })).rejects.toThrow();
        await expect(
            fake.guest.run('Runtime.callFunctionOn', {
                functionDeclaration: '',
                executionContextId: 19,
                arguments: [{ objectId: 'foreign' }]
            })
        ).rejects.toThrow();
        expect(fake.calls).toEqual([]);
        fake.browser.close();
    });

    test('checks references as they are released, and ignores events from child sessions', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        const context = { id: 7, name: '', origin: 'https://example.test/', auxData: { frameId: 'frame', type: 'default', isDefault: true } };
        fake.native('Runtime.executionContextCreated', { context }, 'foreign');
        fake.native('Runtime.executionContextCreated', {
            context: { ...context, name: 'Electron Isolated Context', auxData: { ...context.auxData, isDefault: false, type: 'isolated' } }
        });
        expect(await fake.call('Runtime.evaluate', { expression: '', contextId: 7 }, VIRTUAL_SESSION)).toHaveProperty('error');
        fake.native('Runtime.executionContextCreated', { context });
        expect(await fake.call('Runtime.evaluate', { expression: '', contextId: 7 }, VIRTUAL_SESSION)).toHaveProperty('result');
        expect(await fake.call('Runtime.releaseObject', { objectId: 'object-7' }, VIRTUAL_SESSION)).toHaveProperty('result');
        expect(await fake.call('Runtime.getProperties', { objectId: 'object-7' }, VIRTUAL_SESSION)).toHaveProperty('error');
        fake.native('Runtime.executionContextsCleared', {});
        expect(await fake.call('Runtime.evaluate', { expression: '', contextId: 7 }, VIRTUAL_SESSION)).toHaveProperty('error');
        fake.browser.close();
    });

    test('projects document network signals and drops headers, credentials, bodies and foreign events', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        const url = 'https://private:secret@example.test/page?token=secret#secret';
        const document = { requestId: 'request', loaderId: 'loader', type: 'Document', documentURL: url, timestamp: 1, wallTime: 1 };
        fake.native('Network.requestWillBeSent', {
            ...document,
            request: { url, method: 'GET', headers: { Cookie: 'secret', Authorization: 'secret' }, postData: 'secret' }
        });
        fake.native('Network.responseReceived', {
            ...document,
            response: {
                url,
                status: 200,
                statusText: 'secret',
                mimeType: 'text/html',
                encodedDataLength: 10,
                headers: { 'Set-Cookie': 'secret' },
                remoteIPAddress: 'secret'
            }
        });
        fake.native('Network.requestWillBeSentExtraInfo', { requestId: 'request', headers: { Authorization: 'secret' } });
        fake.native('Network.loadingFailed', { requestId: 'request', timestamp: 1, errorText: 'secret' });
        fake.native('Network.loadingFinished', { requestId: 'foreign', timestamp: 1, encodedDataLength: 5 });
        fake.native('Target.attachedToTarget', { targetInfo: { targetId: 'foreign' } });
        expect(fake.output.map((message) => message.method).filter(Boolean)).toEqual([
            'Target.attachedToTarget',
            'Network.requestWillBeSent',
            'Network.responseReceived',
            'Network.loadingFailed'
        ]);
        expect(JSON.stringify(fake.output)).not.toContain('secret');
        expect(JSON.stringify(fake.output)).toContain('https://example.test/page');
        fake.browser.close();
    });

    test('bounds messages before forwarding and discards malformed replies and events', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        fake.mockResponse(async () => ({ result: { type: 'string', value: 'é'.repeat(CONTROL_REPLY_BYTES / 2) } }));
        expect(await fake.call('Runtime.evaluate', { expression: '' }, VIRTUAL_SESSION)).toHaveProperty('error');
        fake.mockResponse(async () => ({ result: { type: 'string', hostname: 'ignored' } }));
        expect(await fake.call('Runtime.evaluate', { expression: '' }, VIRTUAL_SESSION)).toHaveProperty('error');
        const before = fake.output.length;
        fake.native('Runtime.consoleAPICalled', {
            type: 'log',
            args: [{ type: 'string', value: 'é'.repeat(CONTROL_EVENT_BYTES / 2) }],
            executionContextId: 1,
            timestamp: 1
        });
        fake.native('Page.frameAttached', { frameId: 42 });
        expect(fake.output).toHaveLength(before);
        await fake.call('Runtime.evaluate', { expression: 'é'.repeat(CONTROL_COMMAND_BYTES / 2) }, VIRTUAL_SESSION);
        expect(fake.detached).toBe(1);
        expect(fake.listening).toBe(false);
    });

    test('bounds pending work and cancels all waiters on timeout without sending a late result', async () => {
        const fake = fixture();
        await fake.call('Target.setAutoAttach', autoAttach);
        const held = Promise.withResolvers<unknown>();
        fake.mockResponse(() => held.promise);
        const calls = Array.from({ length: CONTROL_MAX_PENDING }, () => fake.call('Page.enable', {}, VIRTUAL_SESSION));
        expect(await fake.call('Page.enable', {}, VIRTUAL_SESSION)).toHaveProperty('error');
        expect(fake.timers.size).toBe(1);
        fake.advance(CONTROL_TIMEOUT_MS);
        expect(await Promise.all(calls)).toEqual(Array(CONTROL_MAX_PENDING).fill(undefined));
        const count = fake.output.length;
        held.resolve({});
        await held.promise;
        expect(fake.output).toHaveLength(count);
        expect(fake.detached).toBe(1);
        expect(fake.wireClosed).toBe(1);
        expect(fake.listening).toBe(false);
        expect(fake.timers.size).toBe(0);
    });

    test('removes its own listeners and reports a failed native cleanup', async () => {
        const cleaned: boolean[] = [];
        const order: string[] = [];
        const guest = openGuestControl(
            {
                sendCommand: async () => ({}),
                insertText: async () => {},
                allowNavigation: () => false,
                listen: () => () => {
                    order.push('unsubscribe');
                },
                detach() {
                    order.push('detach');
                    throw new Error('native cleanup failed');
                }
            },
            () => {},
            (clean) => {
                cleaned.push(clean);
            }
        );
        guest.close();
        guest.close();
        await expect(guest.run('Page.enable', {})).rejects.toThrow('closed');
        expect(order).toEqual(['unsubscribe', 'detach']);
        expect(cleaned).toEqual([false]);
    });

    test('closes on guest loss or transport backpressure and rejects expired work before native send', async () => {
        const lost = fixture();
        await expect(lost.guest.run('Page.enable', {}, 100)).rejects.toThrow('deadline');
        expect(lost.calls).toEqual([]);
        lost.loseGuest();
        lost.browser.close();
        expect(lost.detached).toBe(1);
        expect(lost.wireClosed).toBe(1);

        const pressured = fixture();
        pressured.backpressure();
        await pressured.call('Browser.getVersion');
        expect(pressured.detached).toBe(1);
        expect(pressured.wireClosed).toBe(1);
    });
});
