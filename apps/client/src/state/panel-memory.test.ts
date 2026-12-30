import { afterEach, expect, test } from 'bun:test';
import { forgetMachinePanels, forgetProjectPanels, PanelMemory, panelKey } from './panel-memory';

const memory = new PanelMemory<string>(10, (value) => value.length);

afterEach(() => {
    memory.forget(() => true);
});

test('the longest unwritten go once everything together is over the limit', () => {
    memory.put('one', '1234');
    memory.put('two', '1234');
    memory.put('one', '12345');
    memory.put('three', '1234');

    expect([memory.get('one'), memory.get('two'), memory.get('three')]).toEqual(['12345', undefined, '1234']);
});

test('a value over the limit by itself is not kept and pushes nothing else out', () => {
    memory.put('one', '1234');
    memory.put('two', '1234');
    memory.put('two', '12345678901');

    expect([memory.get('one'), memory.get('two')]).toEqual(['1234', undefined]);
});

test('a closed project and a forgotten machine take only what is theirs', () => {
    const atlas = panelKey('here', 'atlas', '/work');
    const atlasTwo = panelKey('here', 'atlas-2', '/work');
    const there = panelKey('there', 'atlas', '/work');
    memory.put(atlas, 'a');
    memory.put(atlasTwo, 'b');
    memory.put(there, 'c');

    forgetProjectPanels('here', 'atlas');
    expect([memory.get(atlas), memory.get(atlasTwo), memory.get(there)]).toEqual([undefined, 'b', 'c']);

    forgetMachinePanels('there');
    expect([memory.get(atlasTwo), memory.get(there)]).toEqual(['b', undefined]);
});
