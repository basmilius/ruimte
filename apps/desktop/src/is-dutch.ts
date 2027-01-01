/* Whether the shell writes its own words in Dutch, for the interface language or a language of the system. */
export function isDutch(language: string | undefined): boolean {
    return language?.toLowerCase().split('-')[0] === 'nl';
}
