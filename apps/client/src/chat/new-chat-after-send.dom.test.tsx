import { afterEach, describe, expect, test } from 'bun:test';
import { readChatPreferences, rememberChatPreferences } from '@adecore/agents-react/chat';
import type { ModelSelection, ProjectView, RuntimeMode } from '@ruimte/contracts';
import { act } from 'react';
import { openNewChatAfterSend } from '@/chat/new-chat-after-send';
import { currentEndpointId } from '@/state/current-endpoint';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const LEAD: ProjectView = { kind: 'chat', id: 'chat-lead', name: 'Lead', node: {} };

const DEFAULT_MODEL: ModelSelection = { model: 'default-model', options: {} };
const LEAD_MODEL: ModelSelection = { model: 'lead-model', options: {} };

const { runtimeMode: previousMode, selectionByProvider: previousSelections, lastProvider: previousProvider } = readChatPreferences();

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

const modes = new Map<string, RuntimeMode>();

afterEach(async () => {
    rememberChatPreferences({ runtimeMode: previousMode, selectionByProvider: previousSelections, lastProvider: previousProvider });
    await page.unmount();
    workspace.close();
    modes.clear();
});

describe('a new chat opened from a chat with Mod+Alt+Enter', () => {
    test("runs in that chat's mode as its own and leaves the default alone", async () => {
        rememberChatPreferences({ runtimeMode: 'supervised' });
        modes.set(LEAD.id, 'auto-accept-edits');
        machine = new FakeMachine();
        machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
        const made = (chatId: string, runtimeMode: RuntimeMode | undefined): void => {
            if (!modes.has(chatId) && runtimeMode !== undefined) {
                modes.set(chatId, runtimeMode);
            }
        };

        machine.answer('chat.create', ({ chatId, runtimeMode }) => {
            made(chatId, runtimeMode);
            return {} as never;
        });
        machine.answer('chat.attach', ({ chatId, create }) => {
            made(chatId, create?.runtimeMode);
            return { info: chatInfoOf(chatId, { runtimeMode: modes.get(chatId) ?? 'supervised' }), items: [], seq: 0 } as never;
        });
        machine.answer('chat.configure', ({ chatId, runtimeMode }) => {
            if (runtimeMode !== undefined) {
                modes.set(chatId, runtimeMode);
            }
            return chatInfoOf(chatId, { runtimeMode: modes.get(chatId) ?? 'supervised' }) as never;
        });
        workspace = await openFakeWorkspace(machine, { views: [LEAD] }, { activeViewId: LEAD.id, views: {} });
        page = mount();
        await page.renderApp();
        await until(() => machine.requests('chat.attach').some((request) => request.chatId === LEAD.id));

        await act(async () => openNewChatAfterSend(currentEndpointId(), LEAD.id));
        const opened = (): string | undefined => machine.chatsMade().find((request) => request.chatId !== LEAD.id)?.chatId;
        await until(() => opened() !== undefined && modes.get(opened()!) === 'auto-accept-edits');

        expect(modes.get(opened()!)).toBe('auto-accept-edits');
        expect(readChatPreferences().runtimeMode).toBe('supervised');
    });

    test("runs on that chat's model as its own and leaves the default model alone", async () => {
        rememberChatPreferences({ selectionByProvider: { claude: DEFAULT_MODEL }, lastProvider: 'claude' });
        machine = new FakeMachine();
        machine.answer('project.save', ({ baseRev }) => ({ rev: baseRev + 1 }) as never);
        machine.answer('chat.create', () => ({}) as never);
        machine.answer('chat.attach', ({ chatId, create }) => {
            const selection = chatId === LEAD.id ? LEAD_MODEL : (create?.selection ?? DEFAULT_MODEL);
            return { info: chatInfoOf(chatId, { selection }), items: [], seq: 0 } as never;
        });
        machine.answer('chat.configure', ({ chatId, selection }) => chatInfoOf(chatId, { selection: selection ?? DEFAULT_MODEL }) as never);
        workspace = await openFakeWorkspace(machine, { views: [LEAD] }, { activeViewId: LEAD.id, views: {} });
        page = mount();
        await page.renderApp();
        await until(() => machine.requests('chat.attach').some((request) => request.chatId === LEAD.id));

        await act(async () => openNewChatAfterSend(currentEndpointId(), LEAD.id));
        const opened = (): string | undefined => machine.chatsMade().find((request) => request.chatId !== LEAD.id)?.chatId;
        const modelOf = (chatId: string): string | undefined =>
            machine.requests('chat.configure').findLast((request) => request.chatId === chatId)?.selection?.model ??
            machine.chatsMade().find((request) => request.chatId === chatId)?.selection?.model;
        await until(() => opened() !== undefined && modelOf(opened()!) === LEAD_MODEL.model);

        expect(modelOf(opened()!)).toBe(LEAD_MODEL.model);
        expect(readChatPreferences().selectionByProvider.claude).toEqual(DEFAULT_MODEL);
    });
});
