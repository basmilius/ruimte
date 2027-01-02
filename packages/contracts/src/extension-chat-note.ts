const NOTE = /^The extension "(.+)" set this chat to (.+)$/;

/* The line a chat keeps when an extension changed its model or effort; `settings` is what it runs on now, as the composer names it. */
export function extensionSetChatNote(extension: string, settings: string): string {
    return `The extension "${extension}" set this chat to ${settings}`;
}

/* What such a line says, for a client that words it in the person's language; null for any other note, an older one included. */
export function readExtensionSetChatNote(text: string): { extension: string; settings: string } | null {
    const [, extension, settings] = NOTE.exec(text) ?? [];

    return extension === undefined || settings === undefined ? null : { extension, settings };
}
