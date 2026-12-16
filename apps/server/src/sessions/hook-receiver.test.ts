import { describe, expect, test } from 'bun:test';
import { handleHookRequest } from './hook-receiver.ts';
import type { HookResult } from './manager.ts';

function target(result: HookResult) {
    const calls: Array<{ kind: string; token: string; body: unknown }> = [];
    return {
        calls,
        knows: () => result !== 'unknown-token',
        async applyHook(kind: 'claude' | 'codex', token: string, body: unknown): Promise<HookResult> {
            calls.push({ kind, token, body });
            return result;
        }
    };
}

function post(path: string, body: string, token?: string) {
    return new Request(`http://127.0.0.1${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body
    });
}

describe('handleHookRequest', () => {
    test('routes a valid POST to the session behind the token', async () => {
        const t = target('applied');
        const response = await handleHookRequest(post('/hooks/claude', '{"hook_event_name":"Stop"}', 'tok'), '/hooks/claude', t);
        expect(response.status).toBe(204);
        expect(t.calls).toEqual([{ kind: 'claude', token: 'tok', body: { hook_event_name: 'Stop' } }]);
    });

    test('rejects a missing token, an unknown token and a body that is not JSON', async () => {
        expect((await handleHookRequest(post('/hooks/claude', '{}'), '/hooks/claude', target('applied'))).status).toBe(401);
        expect((await handleHookRequest(post('/hooks/claude', '{}', 'x'), '/hooks/claude', target('unknown-token'))).status).toBe(401);
        expect((await handleHookRequest(post('/hooks/codex', 'nope', 'x'), '/hooks/codex', target('applied'))).status).toBe(400);
    });

    test('turns away a made-up token before it reads a byte of a chunked body', async () => {
        let pulls = 0;
        const body = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    pulls++;
                    controller.enqueue(new Uint8Array(1024 * 1024));
                    if (pulls === 4) {
                        controller.close();
                    }
                }
            },
            { highWaterMark: 0 }
        );
        const request = new Request('http://127.0.0.1/hooks/claude', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer made-up' },
            body
        });
        const unknown = target('unknown-token');

        expect(request.headers.get('content-length')).toBeNull();
        expect((await handleHookRequest(request, '/hooks/claude', unknown)).status).toBe(401);
        expect(pulls).toBe(0);
        expect(request.bodyUsed).toBe(false);
        expect(unknown.calls).toEqual([]);
    });

    test('stops reading a chunked body of a known token once it passes the limit', async () => {
        let pulls = 0;
        const body = new ReadableStream<Uint8Array>(
            {
                pull(controller) {
                    pulls++;
                    controller.enqueue(new Uint8Array(1024 * 1024).fill(32));
                    if (pulls === 8) {
                        controller.close();
                    }
                }
            },
            { highWaterMark: 0 }
        );
        const request = new Request('http://127.0.0.1/hooks/claude', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
            body
        });
        const known = target('applied');

        expect((await handleHookRequest(request, '/hooks/claude', known)).status).toBe(413);
        expect(pulls).toBeLessThan(8);
        expect(known.calls).toEqual([]);
    });

    test('turns away a CLI whose hooks the daemon has no normalizer for', async () => {
        const apple = target('applied');
        expect((await handleHookRequest(post('/hooks/apple', '{}', 'x'), '/hooks/apple', apple)).status).toBe(404);
        expect((await handleHookRequest(post('/hooks/gemini', '{}', 'x'), '/hooks/gemini', apple)).status).toBe(404);
        expect(apple.calls).toEqual([]);
    });

    test('stays empty without links and on other events', async () => {
        const hint = () => 'hint';
        const none = () => null;
        const prompt = '{"hook_event_name":"UserPromptSubmit"}';
        expect((await handleHookRequest(post('/hooks/claude', prompt, 'tok'), '/hooks/claude', target('applied'), none)).status).toBe(204);
        expect((await handleHookRequest(post('/hooks/claude', prompt, 'tok'), '/hooks/claude', target('applied'))).status).toBe(204);
        expect((await handleHookRequest(post('/hooks/claude', '{"hook_event_name":"Stop"}', 'tok'), '/hooks/claude', target('applied'), hint)).status).toBe(
            204
        );
    });

    test.each(['claude', 'codex'])('answers a %s prompt or start hook with the context hint for its token, event and kind', async (kind) => {
        const asked: string[] = [];
        const hint = (token: string, event: string, named: string) => {
            asked.push(`${token} ${event} ${named}`);
            return `${named} ${event}`;
        };
        const path = `/hooks/${kind}`;
        const prompt = await handleHookRequest(post(path, '{"hook_event_name":"UserPromptSubmit"}', 'tok'), path, target('applied'), hint);
        expect(await prompt.json()).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: `${kind} UserPromptSubmit` } });
        const start = await handleHookRequest(post(path, '{"hook_event_name":"SessionStart"}', 'tok'), path, target('applied'), hint);
        expect(await start.json()).toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `${kind} SessionStart` } });
        expect((await handleHookRequest(post(path, '{"hook_event_name":"Stop"}', 'tok'), path, target('applied'), hint)).status).toBe(204);
        expect(asked).toEqual([`tok UserPromptSubmit ${kind}`, `tok SessionStart ${kind}`]);
    });

    test('only POST', async () => {
        const response = await handleHookRequest(new Request('http://127.0.0.1/hooks/claude'), '/hooks/claude', target('applied'));
        expect(response.status).toBe(405);
    });

    test('answers a permission request with nothing, so the CLI asks in its own prompt', async () => {
        const ask = '{"hook_event_name":"PermissionRequest","tool_name":"Bash","tool_input":{"command":"rm -rf build"}}';
        const response = await handleHookRequest(post('/hooks/claude', ask, 'tok'), '/hooks/claude', target('applied'));
        expect(response.status).toBe(204);
        expect(await response.text()).toBe('');
    });
});
