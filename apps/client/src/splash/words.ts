import { state as en } from '@/i18n/locales/en/common.json';
import { state as nl } from '@/i18n/locales/nl/common.json';
import { FALLBACK_LANGUAGE, LANGUAGE_SYSTEM, languageFrom, languageOf, type AppLanguage } from '@/state/languages';

const LOADING: Record<AppLanguage, string> = { en: en.loading, nl: nl.loading };

function chosenLanguage(settings: string | null): unknown {
    try {
        return settings === null ? null : JSON.parse(settings)?.language;
    } catch {
        return null;
    }
}

/* What a screen reader hears for the spinner, in the language the app is about to start in. The app has its words only once it runs. */
export function loadingWord(settings: string | null, system: readonly string[]): string {
    const chosen = languageFrom(chosenLanguage(settings));

    return LOADING[chosen === LANGUAGE_SYSTEM ? (languageOf(system) ?? FALLBACK_LANGUAGE) : chosen];
}
