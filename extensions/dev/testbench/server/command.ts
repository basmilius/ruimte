import { escapeRegExp } from './report';
import type { Scope } from './types';

/** Single quotes keep a path whole in sh, zsh, fish and PowerShell alike. */
export function quote(text: string): string {
    return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The regular expression that finds a test by name. What a table fills in, such as `%s`, matches anything. */
export function patternOf(name: string): string {
    return name
        .split(/%[sdifjop#]|\$\{[^}]*\}/)
        .map(escapeRegExp)
        .join('.*');
}

export function commandFor(template: string, nameFlag: string, scope: Scope, report: string): string {
    if (!template.includes('{report}')) {
        throw new Error('error.noReport');
    }

    if (scope.kind !== 'all' && !template.includes('{files}')) {
        throw new Error('error.noFiles');
    }

    if (scope.kind === 'test' && !template.includes('{name}')) {
        throw new Error('error.noName');
    }

    const values: Readonly<Record<string, string>> = {
        files: scope.kind === 'all' ? '' : quote(`./${scope.path}`),
        name: scope.kind === 'test' ? `${nameFlag} ${quote(patternOf(scope.name))}` : '',
        report: quote(report)
    };

    return template
        .replace(/\{(files|name|report)\}/g, (_, key: string) => values[key] ?? '')
        .replace(/ {2,}/g, ' ')
        .trim();
}

export interface RunPaths {
    readonly script: string;
    readonly report: string;
    readonly output: string;
    readonly exit: string;
}

/**
 * The exit code lands in one move after the output, so a file that is there means the run is over. No event tells that a
 * command in a terminal ended.
 */
export function scriptFor(folder: string, command: string, paths: RunPaths): string {
    const part = quote(`${paths.exit}.part`);

    return [
        '#!/bin/sh',
        '{',
        '(',
        `cd ${quote(folder)} || exit 1`,
        command,
        ')',
        `echo $? > ${part}`,
        `} 2>&1 | tee ${quote(paths.output)}`,
        `mv ${part} ${quote(paths.exit)}`,
        ''
    ].join('\n');
}
