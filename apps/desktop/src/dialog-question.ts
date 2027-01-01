/* A question for the system's message box. The first button is the yes, unless the question lists its answers. */
export interface DialogQuestion {
    type: 'question';
    buttons: string[];
    defaultId: number;
    cancelId: number;
    message: string;
    detail: string;
}
