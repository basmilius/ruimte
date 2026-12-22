import { z } from 'zod';

/*
 * What a text beside it reads in other languages, by language. The text itself is the English one, so a client that
 * knows nothing of this field, and one in a language it lacks, still shows words.
 */
export const TranslationsSchema = z.record(z.string().min(1).max(20), z.string().max(400));
export type Translations = z.infer<typeof TranslationsSchema>;
