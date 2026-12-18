/**
 * The text a key press types, or null for a named key such as `Enter`. `key.length` counts UTF-16 units,
 * so an emoji outside the BMP (two units) would pass for a named key; counting code points keeps it.
 */
export function keyText(key: string): string | null {
    return [...key].length === 1 ? key : null;
}
