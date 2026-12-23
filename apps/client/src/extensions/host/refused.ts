import type { ExtensionErrorCode } from '@ruimte/contracts';

/* Ends a call of the API with a Result of this code. Only the host throws it, and only the host catches it. */
export class Refused extends Error {
    readonly code: ExtensionErrorCode;

    constructor(code: ExtensionErrorCode, message: string) {
        super(message);
        this.code = code;
    }
}
