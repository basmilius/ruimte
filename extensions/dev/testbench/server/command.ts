import { ExtensionError } from '@ruimte/extension/server';
import { escapeRegExp } from './report';
import type { Scope } from './types';

/** Single quotes keep a path whole in every shell a command runs in. */
function quote(text: string): string {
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
        throw new ExtensionError('refused', { t: 'error.noReport' });
    }

    if (scope.kind !== 'all' && !template.includes('{files}')) {
        throw new ExtensionError('refused', { t: 'error.noFiles' });
    }

    if (scope.kind === 'test' && !template.includes('{name}')) {
        throw new ExtensionError('refused', { t: 'error.noName' });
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
