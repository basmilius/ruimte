/*
 * An argument as it stood when the call was made. An extension may change its object while a person reads a question or the
 * machine answers, and the call would go on with something nobody checked or agreed to. Only plain objects and arrays are
 * copied: bytes are too large to copy for every call, and whoever keeps them past an await takes its own copy.
 */
export function heldCopy<Value>(value: Value): Value {
    if (Array.isArray(value)) {
        return value.map(heldCopy) as Value;
    }

    if (typeof value !== 'object' || value === null || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
        return value;
    }

    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, heldCopy(each)])) as Value;
}
