import { afterEach, describe, expect, test } from 'bun:test';
import { ChatHostProvider, type ChatActions } from '@adecore/agents-react';
import { renderMessageActions, renderToolActions, renderToolResult } from '@/extensions/chat-seams';
import { contribute } from '@/state/extension-registry';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';

let mounted: Mounted | null = null;
const disposers: (() => void)[] = [];

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    disposers.splice(0).forEach((dispose) => dispose());
});

const READ = { name: 'Read', input: {}, output: 'text', state: 'done' };

describe('what an extension draws in a chat', () => {
    test('takes only the tools it named, and leaves the others to the thread', async () => {
        disposers.push(contribute('toolResults', { id: 'a/read', tools: ['Read'], component: ({ call }) => <span>Drawn: {call.output}</span> }));

        expect(renderToolResult({ ...READ, name: 'Write' })).toBeNull();

        mounted = mount();
        await mounted.render(renderToolResult(READ));

        expect(mounted.host.textContent).toBe('Drawn: text');
    });

    test('gets a cut output only once the whole is read, and again after a failure', async () => {
        disposers.push(contribute('toolResults', { id: 'a/read', tools: ['Read'], component: ({ call }) => <span>Drawn: {call.output}</span> }));
        const reads: ReturnType<typeof Promise.withResolvers<string | null>>[] = [];
        const toolOutput = (): Promise<string | null> => {
            const read = Promise.withResolvers<string | null>();
            reads.push(read);
            return read.promise;
        };
        const host = { actions: { toolOutput } as unknown as ChatActions };
        const cut = { ...READ, id: 'tool-1', outputRef: { id: 'hash', bytes: 9000 } };
        mounted = mount();
        await mounted.render(<ChatHostProvider host={host}>{renderToolResult(cut, 'chat')}</ChatHostProvider>);

        expect(mounted.host.textContent).not.toContain('Drawn');

        reads[0]!.reject(new Error('gone'));
        await until(() => mounted!.host.textContent!.includes('Could not load the full output'));
        expect(mounted.host.querySelector('button')!.textContent).toBe('Try again');
        await clickOn(mounted.host.querySelector('button'));
        reads[1]!.resolve('text and the rest');
        await until(() => mounted!.host.textContent === 'Drawn: text and the rest');
    });

    test('hands an action on a call the whole output, never the beginning', async () => {
        const outputs: unknown[] = [];
        disposers.push(
            contribute('slotEntries', {
                id: 'a/copy',
                kind: 'action',
                title: 'Copy',
                slots: {
                    toolActions: (context) => {
                        outputs.push((context as { tool: { output: string } }).tool.output);
                        return true;
                    }
                },
                run: () => undefined
            })
        );
        const host = { actions: { toolOutput: async () => 'text and the rest' } as unknown as ChatActions };
        const cut = { ...READ, id: 'tool-1', outputRef: { id: 'hash', bytes: 9000 } };
        mounted = mount();
        await mounted.render(<ChatHostProvider host={host}>{renderToolActions(cut, 'chat')}</ChatHostProvider>);
        await until(() => mounted!.host.querySelector('button') !== null);

        expect(new Set(outputs)).toEqual(new Set(['text and the rest']));
    });

    test('adds to a message what asks for that message', async () => {
        disposers.push(
            contribute('slotEntries', {
                id: 'a/quote',
                kind: 'action',
                title: 'Quote',
                slots: { messageActions: (context) => (context as { message: { kind: string } }).message.kind === 'assistant' },
                run: () => undefined
            })
        );
        mounted = mount();
        await mounted.render(renderMessageActions({ chatId: 'chat', id: 'one', kind: 'user', text: 'Hi' }));

        expect(mounted.host.querySelector('button')).toBeNull();

        await mounted.render(renderMessageActions({ chatId: 'chat', id: 'two', kind: 'assistant', text: 'Hello' }));

        expect(mounted.host.querySelector('button')?.getAttribute('aria-label')).toBe('Quote');
    });
});
