/* What a spoken name is held against: one candidate a name may pick, with the id an action takes. */
export interface VoiceNamed {
    id: string;
    name: string;
}

export type VoiceNameMatch<Target> = { status: 'found'; value: Target } | { status: 'missing' } | { status: 'ambiguous'; candidates: Target[] };

export interface VoiceNamesResolved<Target> {
    found: Target[];
    ambiguous: { name: string; candidates: Target[] }[];
    missing: string[];
}

/*
 * Accents, case and punctuation are what speech recognition gets wrong first, so they never decide a
 * match. A name of nothing but symbols, such as an emoji, stays as it is, since that is all that tells
 * it apart.
 */
export function normalizedName(value: string): string {
    const words = value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        // NFD also takes apart a Japanese ガ and every Korean syllable, which are letters of their own.
        .normalize('NFC')
        .toLocaleLowerCase()
        .replace(/[^\p{Alphabetic}\p{N}]+/gu, ' ')
        .trim();

    return words === '' ? value.trim() : words;
}

/* An exact name wins over a partial one, and more than one of either is the person's to choose. */
export function matchName<Target extends VoiceNamed>(
    name: string,
    targets: readonly Target[],
    label: (target: Target) => string = (target) => target.name
): VoiceNameMatch<Target> {
    const wanted = normalizedName(name);

    if (wanted === '') {
        return { status: 'missing' };
    }

    const named = targets.map((target) => ({ target, name: normalizedName(label(target)) })).filter((entry) => entry.name !== '');
    const exact = named.filter((entry) => entry.name === wanted).map((entry) => entry.target);
    if (exact.length === 1) {
        return { status: 'found', value: exact[0]! };
    }
    if (exact.length > 1) {
        return { status: 'ambiguous', candidates: exact };
    }
    const partial = named.filter((entry) => entry.name.includes(wanted) || wanted.includes(entry.name)).map((entry) => entry.target);
    if (partial.length === 1) {
        return { status: 'found', value: partial[0]! };
    }
    return partial.length > 1 ? { status: 'ambiguous', candidates: partial } : { status: 'missing' };
}

/* Every name on its own; a target two names found is found once. */
export function resolveNames<Target extends VoiceNamed>(names: readonly string[], match: (name: string) => VoiceNameMatch<Target>): VoiceNamesResolved<Target> {
    const found = new Map<string, Target>();
    const ambiguous: VoiceNamesResolved<Target>['ambiguous'] = [];
    const missing: string[] = [];
    for (const name of names) {
        const matched = match(name);
        if (matched.status === 'found') {
            found.set(matched.value.id, matched.value);
        } else if (matched.status === 'ambiguous') {
            ambiguous.push({ name, candidates: matched.candidates });
        } else {
            missing.push(name);
        }
    }
    return { found: [...found.values()], ambiguous, missing };
}
