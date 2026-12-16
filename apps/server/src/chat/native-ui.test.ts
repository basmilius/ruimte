import { expect, test } from 'bun:test';
import { compileUiBlock } from '@adecore/intelligent-ui';
import { evaluateNativeUi, nativeUiJson } from './native-ui';

test('the native bridge refuses deeply nested wire data before schema recursion', () => {
    let value: unknown = {};
    for (let i = 0; i < 200; i++) {
        value = { child: value };
    }
    expect(() => evaluateNativeUi({ block: value })).toThrow('structure budget');
    expect(() => nativeUiJson(' '.repeat(1024 * 1024 + 1))).toThrow('too large');
});

test('the native bridge hands the phone the errors of a block and keeps the warnings for its agent', () => {
    const block = compileUiBlock('<Timeline><Event at="someday">Launch</Event></Timeline><Summary>{1}</Summary>', { id: 'a', final: true, now: () => 0 });
    // The compiler already warned of the time; without that the evaluation says it again.
    block.diagnostics = [];
    block.nodes[1].children[0].expressions.text = { kind: 'future' } as never;
    expect((evaluateNativeUi({ block }).diagnostics as { code: string }[]).map((diagnostic) => diagnostic.code)).toEqual(['invalid_expression']);
});
