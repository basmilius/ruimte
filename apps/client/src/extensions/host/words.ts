import { extensionText, manifestInWords, parseExtensionWords, wordsOver, type ExtensionText, type ExtensionWords } from '@ruimte/contracts';
import i18next from 'i18next';
import type { LoadedExtension } from '@/extensions/host/client-api';

/* The words an extension speaks now, which its entry and every call after it read without waiting. */
interface Spoken {
    language: string;
    words: ExtensionWords;
}

// How long the words may take, past which an extension runs with its keys rather than not at all.
const WORDS_DEADLINE_MS = 15_000;
const cache = new Map<string, Promise<ExtensionWords>>();
const spoken = new WeakMap<LoadedExtension, Spoken>();

/* What the words of an extension are read from: its files on the app's origin, or the client's own build. */
export type WordSource = Pick<LoadedExtension, 'manifest' | 'base' | 'words'>;

/* The words of one language over English. Kept per version, since a pack never changes in place. */
export function wordsOf(extension: WordSource, language: string): Promise<ExtensionWords> {
    // A built-in without words of its own has no address to ask for any either.
    const own = extension.words ?? (extension.base === '' ? {} : undefined);
    const key = own === undefined ? `${extension.base}${language}` : `${extension.manifest.id}\n${language}`;
    let words = cache.get(key);

    if (words === undefined) {
        const read = (name: string): Promise<ExtensionWords> =>
            own === undefined
                ? fetch(`${extension.base}locales/${name}.json`, { signal: AbortSignal.timeout(WORDS_DEADLINE_MS) })
                      .then(async (answer) => (answer.ok ? parseExtensionWords(await answer.text()) : {}))
                      .catch(() => {
                          // Read again by whoever asks next, since a file that did not come this time may come then.
                          cache.delete(key);

                          return {};
                      })
                : (own[name]?.().then(
                      ({ default: loaded }) => loaded as ExtensionWords,
                      () => ({})
                  ) ?? Promise.resolve({}));

        words = Promise.all([read('en'), language === 'en' ? {} : read(language)]).then(([english, other]) => wordsOver(english, other));
        cache.set(key, words);
    }

    return words;
}

/* Reads the words of the language in front, before the entry of the extension runs and again once a person picks another. */
export async function speak(extension: LoadedExtension): Promise<void> {
    const language = i18next.language ?? 'en';
    const words = await wordsOf(extension, language);

    // A person may have picked another meanwhile, whose own call says those.
    if (language === (i18next.language ?? 'en')) {
        spoken.set(extension, { language, words });
    }
}

/* A text of the extension in the language it speaks now. */
export function said(extension: LoadedExtension, text: ExtensionText, onMissing?: (key: string) => void): string {
    const { language, words } = spoken.get(extension) ?? { language: 'en', words: {} };

    return extensionText(words, language, text, onMissing);
}

/* What its manifest says of it in the language it speaks now. */
export function saidDescription(extension: LoadedExtension): string {
    return manifestInWords(extension.manifest, spoken.get(extension)?.words ?? {}).description ?? '';
}
