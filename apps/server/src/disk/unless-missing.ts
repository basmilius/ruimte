import { isNotFound } from '@adecore/utils/errors';

/* What a read answers, or `missing` for a path that is not there. Any other failure reaches the caller. */
export async function unlessMissing<T>(read: Promise<T>, missing: T): Promise<T> {
    try {
        return await read;
    } catch (e) {
        if (isNotFound(e)) {
            return missing;
        }
        throw e;
    }
}
