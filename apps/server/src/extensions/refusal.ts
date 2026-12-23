import { CodedError } from '@adecore/agents';
import { extensionErrorCodeOf, isArgumentErrorCode, type ExtensionErrorCode, type Translations } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import type { Refusal } from './policy.ts';

/* `invalid-input` is the one code an extension hears as a throw: it gave an argument of the wrong shape. */
type ExtensionRefusalCode = ExtensionErrorCode | 'invalid-input';

export class ExtensionRefusal extends CodedError<ExtensionRefusalCode> {
    /* What the extension itself said, in every language it said it in. Absent for a refusal the machine worded. */
    said?: { title: string; titles?: Translations };
}

/* Throws what the policy refused, or goes on when it refused nothing. */
export function refuse(refusal: Refusal | null): void {
    if (refusal !== null) {
        throw new ExtensionRefusal(refusal.code, refusal.message);
    }
}

/* Any failure on its way to an extension, with the code it reads. A plain error is `failed` with its own message. */
export function extensionFailureOf(e: unknown): { code: ExtensionRefusalCode; message: string } {
    if (e instanceof CodedError) {
        return { code: isArgumentErrorCode(e.code) ? 'invalid-input' : extensionErrorCodeOf(e.code), message: e.message };
    }

    return { code: 'failed', message: errorText(e) };
}

export function asExtensionRefusal(e: unknown): ExtensionRefusal {
    if (e instanceof ExtensionRefusal) {
        return e;
    }

    const { code, message } = extensionFailureOf(e);

    return new ExtensionRefusal(code, message);
}

export function unknownProject(projectId: string): ExtensionRefusal {
    return new ExtensionRefusal('not-found', `No project ${projectId} on this machine`);
}
