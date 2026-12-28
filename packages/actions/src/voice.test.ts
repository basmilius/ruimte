import { describe, expect, test } from 'bun:test';
import {
    ACTION_DEFINITIONS,
    ACTION_DOMAINS,
    ACTION_NAMES,
    DAEMON_VOICE_ONLY,
    VOICE_CONTROL_TOOL,
    VOICE_TOOL_ACTIONS,
    voiceToolsFor,
    voiceToolsForActions,
    type VoiceToolDefinition
} from './index.ts';

const reached = [...VOICE_TOOL_ACTIONS.values()].flat();
const allTools = voiceToolsFor(ACTION_DOMAINS);
const reachable = allTools.flatMap((definition) => (definition.parameters.properties.action?.enum as string[] | undefined) ?? []);

function toolNamed(name: string): VoiceToolDefinition {
    return allTools.find((definition) => definition.name === name)!;
}

describe('Voice tools', () => {
    test('reach every action Voice may run, each through one tool', () => {
        const voiceActions = ACTION_NAMES.filter((name) => ACTION_DEFINITIONS[name].actors.includes('voice') && !DAEMON_VOICE_ONLY.includes(name));
        expect([...reached].sort()).toEqual([...voiceActions].sort());
        expect(new Set(reached).size).toBe(reached.length);
    });

    test('list exactly the actions each tool reaches', () => {
        for (const { name, parameters } of allTools.filter((definition) => definition.name !== VOICE_CONTROL_TOOL)) {
            expect(parameters.properties.action?.enum).toEqual([...(VOICE_TOOL_ACTIONS.get(name) ?? [])]);
        }
    });

    test('are strict: every field required, no extra fields, no keyword outside the strict subset', () => {
        for (const definition of allTools) {
            expect(definition.strict).toBe(true);
            expect(definition.parameters.additionalProperties).toBe(false);
            expect(definition.parameters.required).toEqual(Object.keys(definition.parameters.properties));
            expect(JSON.stringify(definition)).not.toMatch(/"(\$schema|minLength|maxLength)"/);
        }
    });

    test('a field one action of a tool leaves out may be null', () => {
        expect(toolNamed('manage_views').parameters.properties.viewId).toEqual({ type: ['string', 'null'] });
        expect(toolNamed('manage_canvas').parameters.properties.viewId).toEqual({ type: 'string' });
    });

    test('leave out what only an agent may give', () => {
        const canvas = toolNamed('manage_canvas');
        for (const field of ['source', 'cwd', 'beside', 'label', 'resume']) {
            expect(canvas.parameters.properties).not.toHaveProperty(field);
        }
        expect(canvas.parameters.properties.kind?.enum).not.toContain('drawing');
        const views = toolNamed('manage_views');
        for (const field of ['after', 'device', 'resume', 'cwd']) {
            expect(views.parameters.properties).not.toHaveProperty(field);
        }
        expect(views.parameters.properties.kind?.enum).not.toContain('device');
        expect(views.parameters.properties.action?.enum).not.toContain('view.move');
        expect(JSON.stringify(allTools)).not.toContain('"actors"');
    });

    test('git leaves out what only a person decides: history, resolutions, removal and how a diverged branch comes together', () => {
        const git = toolNamed('manage_git');
        for (const field of ['run', 'stageAll', 'stashFirst', 'force', 'remove', 'stopAgent', 'into', 'commitFirst', 'onto', 'content', 'take', 'hash']) {
            expect(git.parameters.properties).not.toHaveProperty(field);
        }
        const actions = git.parameters.properties.action?.enum as string[];
        for (const action of ['git.rebase', 'git.resolveConflict', 'git.proposeResolution', 'worktree.remove']) {
            expect(actions).not.toContain(action);
        }
        expect(git.parameters.properties.step?.enum).toEqual(['abort', null]);
        expect(git.parameters.properties.strategy?.enum).toEqual(['merge', 'squash', null]);
    });

    test('chats, terminals and plans leave out what only a person decides: the permission mode, unlocking and what the composer attaches', () => {
        for (const action of ['plan.unlock', 'plan.setStatus']) {
            expect(reachable).not.toContain(action);
        }
        for (const field of ['runtimeMode', 'selection', 'asView', 'filesAfterTurn']) {
            expect(toolNamed('run_sessions').parameters.properties).not.toHaveProperty(field);
        }
        for (const field of ['force', 'mentions', 'skills', 'attachments']) {
            expect(toolNamed('communicate').parameters.properties).not.toHaveProperty(field);
        }
        expect(toolNamed('manage_plans').parameters.properties).not.toHaveProperty('next');
        expect(toolNamed('run_sessions').parameters.properties.answers).toMatchObject({
            type: ['array', 'null'],
            items: { type: 'object', required: ['questionId', 'answer'], additionalProperties: false }
        });
    });

    test('files, content and pages leave out what only a person does: saving a file, pasting whole elements and search limits', () => {
        for (const action of ['drawing.export', 'diagram.export', 'browser.screenshot']) {
            expect(reachable).not.toContain(action);
        }
        expect(toolNamed('browse_files').parameters.properties).not.toHaveProperty('limit');
        expect(toolNamed('edit_content').parameters.properties).not.toHaveProperty('copies');
        expect(toolNamed('edit_content').parameters.properties.format?.enum).toEqual(['png', 'svg', 'elements', 'json', null]);
        expect(Object.keys(toolNamed('browse_pages').parameters.properties).sort()).toEqual(['action', 'hard', 'nodeId', 'url']);
        // A nested object is as strict as the tool around it: every field there, each one nullable.
        // A copy, since Bun's `toMatchObject` writes an asymmetric matcher inside an array into the object it checks.
        expect(structuredClone(toolNamed('edit_content').parameters.properties.style)).toMatchObject({
            anyOf: [{ type: 'object', additionalProperties: false, required: expect.arrayContaining(['stroke', 'textSize']) }, { type: 'null' }]
        });
        expect(toolNamed('edit_content').parameters.properties.elements).toMatchObject({
            type: ['array', 'null'],
            items: { type: 'object', additionalProperties: false, required: ['kind', 'x', 'y', 'w', 'h', 'text', 'color'] }
        });
    });

    test('a subset carries the tools of its domains in catalog order, and always the control tool', () => {
        expect(voiceToolsFor([]).map((tool) => tool.name)).toEqual([VOICE_CONTROL_TOOL]);
        expect(voiceToolsFor(['machine', 'workspace']).map((tool) => tool.name)).toEqual(['inspect_workspace', 'inspect_machine', VOICE_CONTROL_TOOL]);
        expect(allTools.map((definition) => definition.name)).toEqual([...VOICE_TOOL_ACTIONS.keys(), VOICE_CONTROL_TOOL]);
    });

    test('a person-only field stays out, and so does an action only a person or an agent runs', () => {
        const projects = toolNamed('manage_projects');
        expect(Object.keys(projects.parameters.properties)).not.toContain('image');
        expect(projects.parameters.properties.action?.enum).not.toContain('project.delete');
        expect(toolNamed('inspect_machine').parameters.properties.action?.enum).not.toContain('process.signal');
    });
});

describe('Voice tools for a set of actions', () => {
    const actionsOf = (tools: ReturnType<typeof voiceToolsForActions>) =>
        Object.fromEntries(tools.filter((tool) => tool.name !== VOICE_CONTROL_TOOL).map((tool) => [tool.name, tool.parameters.properties.action?.enum]));

    test('carry exactly the actions asked for, a tool per domain in catalog order', () => {
        const tools = voiceToolsForActions(['chat.read', 'target.resolve', 'workspace.inspect', 'chat.inspect'], { control: false });
        expect(tools.map((tool) => tool.name)).toEqual(['inspect_workspace', 'communicate', 'run_sessions']);
        expect(actionsOf(tools)).toEqual({
            inspect_workspace: ['workspace.inspect', 'target.resolve'],
            communicate: ['chat.read'],
            run_sessions: ['chat.inspect']
        });
    });

    test('keep a tool to the fields of its actions, and stay as strict as the domain tools', () => {
        const [communicate] = voiceToolsForActions(['chat.read'], { control: false });
        expect(Object.keys(communicate!.parameters.properties)).toEqual(['action', 'chatId', 'limit']);
        expect(communicate!.strict).toBe(true);
        expect(communicate!.parameters.required).toEqual(Object.keys(communicate!.parameters.properties));
        expect(communicate!.description).toContain('- chat.read(chatId, limit?)');
        expect(communicate!.description).not.toContain('chat.clear');
    });

    test('offer the control tool only when asked', () => {
        expect(voiceToolsForActions(['chat.read'], { control: false }).map((tool) => tool.name)).toEqual(['communicate']);
        expect(voiceToolsForActions(['chat.read'], { control: true }).map((tool) => tool.name)).toEqual(['communicate', VOICE_CONTROL_TOOL]);
        expect(voiceToolsForActions([], { control: false })).toEqual([]);
    });

    test('leave out an action Voice may not run', () => {
        const personOnly = ACTION_NAMES.find((name) => !ACTION_DEFINITIONS[name].actors.includes('voice'))!;
        expect(voiceToolsForActions([personOnly], { control: false })).toEqual([]);
    });

    test('say what the caller gives in place of the words of the catalog', () => {
        const [communicate] = voiceToolsForActions(['chat.read'], {
            control: false,
            words: { domains: { communicate: 'Read an AI Chat.' }, actions: { 'chat.read': 'Reads the last messages.' } }
        });
        expect(communicate!.description).toStartWith('Read an AI Chat. Actions take ids');
        expect(communicate!.description).toContain('- chat.read(chatId, limit?): Reads the last messages.');
    });

    test('give the same tool as the domain tool when every action of the domain is asked for', () => {
        const views = VOICE_TOOL_ACTIONS.get('manage_views')!;
        expect(voiceToolsForActions(views, { control: false })).toEqual([toolNamed('manage_views')]);
    });
});
