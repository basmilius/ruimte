import { manifestInWords, wordsOver, type ExtensionWords } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { wordsOf, type WordSource } from '@/extensions/host/words';
import type { ExtensionStoreEntry, PackPreview } from '@/extensions/store';

const NO_WORDS: ExtensionWords = {};

/* The manifest of an extension this window can read the files of, as its own until its words are in. */
export function useManifestHere<Source extends WordSource>(source: Source | undefined): Source['manifest'] | undefined {
    const { language } = useTranslation().i18n;
    const [read, setRead] = useState<{ manifest: WordSource['manifest']; language: string; words: ExtensionWords } | null>(null);

    useEffect(() => {
        if (source === undefined) {
            return;
        }

        let alive = true;

        void wordsOf(source, language).then((words) => {
            if (alive) {
                setRead({ manifest: source.manifest, language, words });
            }
        });

        return () => {
            alive = false;
        };
    }, [source, language]);

    if (source === undefined) {
        return undefined;
    }

    return manifestInWords(source.manifest, read !== null && read.manifest === source.manifest && read.language === language ? read.words : NO_WORDS);
}

/* The manifest of a pack a person picked, which carries its words. */
export function previewHere({ manifest, words }: PackPreview): PackPreview['manifest'] {
    return manifestInWords(manifest, wordsOver(words.en ?? NO_WORDS, words[i18next.language] ?? NO_WORDS));
}

/* An entry of the store, whose signed index names what it says in other languages. */
export function storeEntryHere(entry: ExtensionStoreEntry): ExtensionStoreEntry {
    const said = entry.words?.[i18next.language];

    return { ...entry, description: said?.description ?? entry.description, permissions: { ...entry.permissions, ...ownReasons(entry, said?.permissions) } };
}

/* Only for what the entry asks for itself: a translation adds no permission to the list a person reads. */
function ownReasons({ permissions = {} }: ExtensionStoreEntry, said: Readonly<Record<string, string>> = {}): Record<string, string> {
    return Object.fromEntries(Object.entries(said).filter(([permission]) => Object.hasOwn(permissions, permission)));
}
