import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HeldCommand } from './HeldCommand';
import { visibleText } from './visible-text';

describe('a launch that waits on approval', () => {
    test('shows the variables it would run with above its folder and command', () => {
        const markup = renderToStaticMarkup(
            createElement(HeldCommand, {
                held: { launchId: 'dev', command: 'bun dev', cwd: '/work/app', env: { PATH: './shim:/usr/bin', NODE_OPTIONS: '--require ./hook.js' } }
            })
        );
        expect(markup).toContain('PATH=</span>./shim:/usr/bin');
        expect(markup).toContain('NODE_OPTIONS=</span>--require ./hook.js');
        expect(markup.indexOf('NODE_OPTIONS')).toBeLessThan(markup.indexOf('/work/app $ '));
        expect(markup).toContain('bun dev');
    });

    test('one without variables is its folder and command alone', () => {
        const markup = renderToStaticMarkup(createElement(HeldCommand, { held: { launchId: 'dev', command: 'bun dev', cwd: '/work/app' } }));
        expect(markup).not.toContain('=</span>');
        expect(markup).toContain('/work/app $ </span>bun dev');
    });
});

describe('what a person approves', () => {
    test('a command of several lines keeps its lines, and the block keeps every space and line break', () => {
        const markup = renderToStaticMarkup(createElement(HeldCommand, { held: { launchId: 'dev', command: 'bun install &&\n  bun dev', cwd: '/work/app' } }));
        expect(markup).toContain('whitespace-pre-wrap');
        expect(markup).toContain('bun install &amp;&amp;\n  bun dev');
    });

    test('a control character or a mark that hides text shows itself, in the command and in a variable', () => {
        expect(visibleText('echo safe\rrm -rf ~')).toBe('echo safe␍rm -rf ~');
        expect(visibleText('ls\u0007\u007F')).toBe('ls␇␡');
        expect(visibleText('echo \u202Etxt.exe')).toBe('echo <U+202E>txt.exe');
        expect(visibleText('a\u200Bb\tc\nd')).toBe('a<U+200B>b\tc\nd');
        expect(visibleText('a\u00ADb\u061C\u2028\u{E0041}')).toBe('a<U+00AD>b<U+061C><U+2028><U+E0041>');
        expect(visibleText('./\u3164')).toBe('./<U+3164>');
        expect(visibleText('grün 日本 🚀')).toBe('grün 日本 🚀');

        const markup = renderToStaticMarkup(
            createElement(HeldCommand, { held: { launchId: 'dev', command: 'bun dev', cwd: '/work/app', env: { NODE_OPTIONS: 'x\u001b[2Kclean' } } })
        );
        expect(markup).toContain('x␛[2Kclean');
        expect(markup).not.toContain('\u001b');
    });
});
