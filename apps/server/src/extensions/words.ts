import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Translations } from '@ruimte/contracts';
import { extensionText, isExtensionText, parseExtensionWords, wordsOver, type ExtensionWords } from '@ruimte/contracts/extension-client';
import { errorText } from '../error-text.ts';

/* The `locales/` of an extension: its words by language, each over English. */
export type Locales = ReadonlyMap<string, ExtensionWords>;

/* A text as the wire carries it: in English, and in each other language that says it differently. */
interface Told {
    text: string;
    translations?: Translations;
}

// The most characters of the title of a definition, and of what a slash command says it does.
export const TITLE_LENGTH = 80;
export const COMMAND_DESCRIPTION_LENGTH = 200;

const LOCALE_FILE = /^([a-zA-Z-]{2,20})\.json$/;

/* Reads every language of the folder. One that is no JSON object is told to `onProblem` and holds no words. */
export function readLocales(folder: string, onProblem: (problem: string) => void = () => undefined): Locales {
    const read = new Map<string, ExtensionWords>();
    let names: string[] = [];

    try {
        names = readdirSync(join(folder, 'locales'));
    } catch {
        // Most extensions have no words to translate.
    }

    for (const name of names) {
        const language = LOCALE_FILE.exec(name)?.[1];

        if (language === undefined) {
            continue;
        }

        try {
            read.set(language, parseExtensionWords(readFileSync(join(folder, 'locales', name), 'utf8')));
        } catch (e) {
            onProblem(`locales/${name}: ${errorText(e)}`);
        }
    }

    const english = read.get('en') ?? {};

    return new Map([['en', english], ...[...read].map(([language, own]) => [language, language === 'en' ? own : wordsOver(english, own)] as const)]);
}

/*
 * A text of a define call in every language of the extension, each at most `limit` characters. It crossed untyped, so
 * one that is no text or reads as nothing falls back to `name`, and `onProblem` hears why.
 */
export function toldIn(locales: Locales, text: unknown, name: string, limit: number, onProblem: (problem: string) => void): Told {
    if (!isExtensionText(text)) {
        onProblem(`${name} has no title: a text is a string or { t: 'key' }`);

        return { text: name };
    }

    const say = (language: string, onMissing?: (key: string) => void): string => {
        const said = extensionText(locales.get(language) ?? {}, language, text, onMissing).trim();

        if (said.length > limit) {
            onProblem(`The text of ${name} is ${said.length} characters in ${language}; Ruimte shows the first ${limit}`);
        }

        return said.slice(0, limit).trim() || name;
    };
    const english = say('en', (key) => onProblem(`locales: there is no word ${key}`));

    if (typeof text === 'string') {
        return { text: english };
    }

    const translations = Object.fromEntries(
        [...locales.keys()].flatMap((language) => {
            const said = say(language);

            return said === english ? [] : [[language, said]];
        })
    );

    return Object.keys(translations).length === 0 ? { text: english } : { text: english, translations };
}
