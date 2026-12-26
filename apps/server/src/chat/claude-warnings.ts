interface WarningProcess {
    emitWarning: typeof process.emitWarning;
}

const SHADOWED_CALLBACK = 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED';

/*
 * The Claude Agent SDK warns at every start of a chat in Full access, or with tools allowed up front, that
 * `canUseTool` will not be invoked. It still is, for a question, a plan, an ask rule and a chat that leaves
 * Full access, so the callback stays and only this code is dropped.
 */
export function silenceShadowedCallback(target: WarningProcess = process): void {
    const original = target.emitWarning.bind(target) as (...data: unknown[]) => void;

    target.emitWarning = (...data: unknown[]) => {
        const options = data[1];

        if (typeof options === 'object' && options !== null && 'code' in options && options.code === SHADOWED_CALLBACK) {
            return;
        }

        original(...data);
    };
}
