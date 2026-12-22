import { textInLanguage, type Translations } from '@ruimte/contracts';
import i18next from 'i18next';

/* What a machine says a thing of an extension is called, in the language of the app. */
export function titleHere({ title, titles }: { title: string; titles?: Translations | undefined }): string {
    return textInLanguage(title, titles, i18next.language);
}
