import { BROWSER_CONTROL_COMMAND_MAX_BYTES, BROWSER_CONTROL_EVENT_MAX_BYTES, BROWSER_CONTROL_REPLY_MAX_BYTES } from '@ruimte/contracts';

export const CONTROL_TIMEOUT_MS = 15_000;
export const CONTROL_MAX_PENDING = 32;

// The route, binding, identifiers and wire metadata must fit around the payload.
export const CONTROL_COMMAND_BYTES = BROWSER_CONTROL_COMMAND_MAX_BYTES - 4096;
export const CONTROL_REPLY_BYTES = BROWSER_CONTROL_REPLY_MAX_BYTES - 4096;
export const CONTROL_EVENT_BYTES = BROWSER_CONTROL_EVENT_MAX_BYTES - 4096;
const encoder = new TextEncoder();

export function fits(value: unknown, limit: number): boolean {
    let remaining = limit;
    let properties = 0;
    const pending = [{ value, depth: 0 }];
    while (pending.length > 0) {
        const entry = pending.pop()!;
        const item = entry.value;
        if (--remaining < 0 || entry.depth > 48) {
            return false;
        }
        if (typeof item === 'string') {
            remaining -= item.length;
        } else if (item !== null && typeof item === 'object') {
            const prototype = Object.getPrototypeOf(item);
            if (Array.isArray(item)) {
                if (prototype !== Array.prototype || item.length > Math.min(remaining, 32_768)) {
                    return false;
                }
            } else if (prototype !== Object.prototype && prototype !== null) {
                return false;
            }
            for (const name in item) {
                if (!Object.hasOwn(item, name) || name === '__proto__') {
                    return false;
                }
                const property = Object.getOwnPropertyDescriptor(item, name);
                remaining -= name.length + 1;
                if (!property || !('value' in property) || remaining < 0 || ++properties > 32_768) {
                    return false;
                }
                pending.push({ value: property.value, depth: entry.depth + 1 });
            }
        } else if (typeof item === 'number' ? !Number.isFinite(item) : item !== null && item !== undefined && typeof item !== 'boolean') {
            return false;
        }
    }
    return remaining >= 0 && encoder.encode(JSON.stringify(value)).byteLength <= limit;
}

export function stringFits(value: string, limit: number): boolean {
    return value.length <= limit && encoder.encode(value).byteLength <= limit;
}
