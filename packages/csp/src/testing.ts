/* What a policy says for one directive, or undefined when it does not name it. */
export function directiveOf(policy: string, name: string): string[] | undefined {
    return policy
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .find((parts) => parts[0] === name)
        ?.slice(1);
}
