import { expect, test } from 'bun:test';
import { silenceShadowedCallback } from './claude-warnings.ts';

test('drops the shadowed callback warning and passes every other warning on unchanged', () => {
    const emitted: unknown[][] = [];
    const target = { emitWarning: (...data: unknown[]) => void emitted.push(data) };
    const error = new Error('A warning as an error');

    silenceShadowedCallback(target);
    target.emitWarning('canUseTool will not be invoked', { code: 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED' });
    target.emitWarning('Another SDK warning', { type: 'DeprecationWarning', code: 'CLAUDE_SDK_SETTINGS_ARGV_DEPRECATED' });
    target.emitWarning('An old call', 'DeprecationWarning', 'DEP0001');
    target.emitWarning('No code');
    target.emitWarning(error);

    expect(emitted).toEqual([
        ['Another SDK warning', { type: 'DeprecationWarning', code: 'CLAUDE_SDK_SETTINGS_ARGV_DEPRECATED' }],
        ['An old call', 'DeprecationWarning', 'DEP0001'],
        ['No code'],
        [error]
    ]);
});
