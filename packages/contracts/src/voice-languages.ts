/*
 * One list for the picker and the shell's session instruction, so the picker never offers a language
 * the shell refuses. A label is the language's own name; `english` is what the instruction is built with,
 * and `accent` names whose pronunciation Voice takes where a language has more than one.
 */
export const VOICE_LANGUAGES = [
    { id: 'ar', label: 'العربية', english: 'Arabic' },
    { id: 'ca', label: 'Català', english: 'Catalan' },
    { id: 'zh', label: '中文', english: 'Chinese' },
    { id: 'cs', label: 'Čeština', english: 'Czech' },
    { id: 'da', label: 'Dansk', english: 'Danish' },
    // The model drifts toward a Flemish accent for Dutch unless it is told which one.
    { id: 'nl', label: 'Nederlands', english: 'Dutch', accent: 'a speaker from the Netherlands, never a Flemish or Belgian accent' },
    { id: 'en', label: 'English', english: 'English' },
    { id: 'fi', label: 'Suomi', english: 'Finnish' },
    { id: 'fr', label: 'Français', english: 'French' },
    { id: 'de', label: 'Deutsch', english: 'German' },
    { id: 'el', label: 'Ελληνικά', english: 'Greek' },
    { id: 'he', label: 'עברית', english: 'Hebrew' },
    { id: 'hi', label: 'हिन्दी', english: 'Hindi' },
    { id: 'hu', label: 'Magyar', english: 'Hungarian' },
    { id: 'id', label: 'Bahasa Indonesia', english: 'Indonesian' },
    { id: 'it', label: 'Italiano', english: 'Italian' },
    { id: 'ja', label: '日本語', english: 'Japanese' },
    { id: 'ko', label: '한국어', english: 'Korean' },
    { id: 'no', label: 'Norsk', english: 'Norwegian' },
    { id: 'pl', label: 'Polski', english: 'Polish' },
    { id: 'pt', label: 'Português', english: 'Portuguese' },
    { id: 'ro', label: 'Română', english: 'Romanian' },
    { id: 'ru', label: 'Русский', english: 'Russian' },
    { id: 'es', label: 'Español', english: 'Spanish' },
    { id: 'sv', label: 'Svenska', english: 'Swedish' },
    { id: 'th', label: 'ไทย', english: 'Thai' },
    { id: 'tr', label: 'Türkçe', english: 'Turkish' },
    { id: 'uk', label: 'Українська', english: 'Ukrainian' },
    { id: 'vi', label: 'Tiếng Việt', english: 'Vietnamese' }
] as const;

export const LIVE_VOICES = ['marin', 'cedar'] as const;

/* How soon GPT-Live takes a pause for the end of a turn: `low` leaves more time to finish, `high` replies earlier. */
export const SPEECH_EAGERNESS = ['low', 'medium', 'high'] as const;

export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]['id'];
export type LiveVoice = (typeof LIVE_VOICES)[number];
export type SpeechEagerness = (typeof SPEECH_EAGERNESS)[number];

export function isVoiceLanguage(value: unknown): value is VoiceLanguage {
    return VOICE_LANGUAGES.some((language) => language.id === value);
}
export function isLiveVoice(value: unknown): value is LiveVoice {
    return LIVE_VOICES.some((voice) => voice === value);
}

export function isSpeechEagerness(value: unknown): value is SpeechEagerness {
    return SPEECH_EAGERNESS.some((eagerness) => eagerness === value);
}
