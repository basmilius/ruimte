import { describe, expect, test } from 'bun:test';
import { HandlerTable } from './handler-table';

describe('the handlers a client fans a stream out to', () => {
    test('every listener of one id hears it and no listener of another does', () => {
        const table = new HandlerTable<string>();
        const heard: string[] = [];
        table.listen('a', (value) => heard.push(`one ${value}`));
        table.listen('a', (value) => heard.push(`two ${value}`));
        table.listen('b', (value) => heard.push(`other ${value}`));

        table.fanOut('a', 'frame');

        expect(heard).toEqual(['one frame', 'two frame']);
    });

    test('a listener that stops hears nothing more, and an id nobody listens to is quiet', () => {
        const table = new HandlerTable<string>();
        const heard: string[] = [];
        const stop = table.listen('a', (value) => heard.push(value));

        table.fanOut('a', 'first');
        stop();
        table.fanOut('a', 'second');
        table.fanOut('nobody', 'third');

        expect(heard).toEqual(['first']);
    });

    test('a listener that stops or starts another while it runs does not change who hears this frame', () => {
        const table = new HandlerTable<string>();
        const heard: string[] = [];
        const stop = table.listen('a', (value) => {
            heard.push(`first ${value}`);
            stop();
            table.listen('a', (later) => heard.push(`third ${later}`));
        });
        table.listen('a', (value) => heard.push(`second ${value}`));

        table.fanOut('a', 'one');
        expect(heard).toEqual(['first one', 'second one']);

        table.fanOut('a', 'two');
        expect(heard).toEqual(['first one', 'second one', 'second two', 'third two']);
    });
});
