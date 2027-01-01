import { files, host } from '@ruimte/extension/client';

/* What a person picks in the dialog. */
export interface ExportChoice {
    orientation: 'portrait' | 'landscape';
    theme: 'light' | 'dark';
}

/* What came of an export: where the PDF went, nothing for a canceled save dialog, or why it failed. */
export type ExportOutcome = { kind: 'saved'; path: string } | { kind: 'canceled' } | { kind: 'failed'; message: string };

export function isMarkdown(extension: string | undefined): boolean {
    return /^(md|markdown)$/i.test(extension ?? '');
}

/* `notes/plan.md` becomes `notes/plan.pdf`. */
export function pdfPathOf(path: string): string {
    return path.replace(/\.(md|markdown)$/i, '') + '.pdf';
}

// A file open in the editor has the path of its machine, with backslashes on Windows.
function nameOf(path: string): string {
    return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/*
 * Draws the markdown file as it is saved into a PDF on A4 and hands it on: to the save dialog of this computer, or into
 * a file next to the markdown file, which also works where no person can answer a dialog. While it works there is a
 * spinner on `nodes`, and one toast that turns into where the PDF went. Why it failed is for the dialog, which stays open.
 */
export function exportPdf(path: string, choice: ExportChoice, to: 'dialog' | 'beside', nodes: { id: string }[] = []): Promise<ExportOutcome> {
    return host.busy({ title: `Exporting ${nameOf(path)}…`, nodes, toast: true }, async (_signal, toast): Promise<ExportOutcome> => {
        const pdf = await host.render(
            { file: path },
            {
                format: 'pdf',
                theme: choice.theme,
                page: {
                    size: 'A4',
                    orientation: choice.orientation
                },
                title: nameOf(path)
            }
        );

        if (!pdf.ok) {
            toast?.fail('The export failed');

            return { kind: 'failed', message: pdf.error.message };
        }

        const target = pdfPathOf(path);

        if (to === 'beside') {
            const written = await files.writeBytes(target, pdf.value, { replace: true });

            if (!written.ok) {
                toast?.fail('The PDF could not be saved');

                return { kind: 'failed', message: written.error.message };
            }

            toast?.done(`Saved ${nameOf(target)}`);

            return { kind: 'saved', path: target };
        }

        const saved = await host.saveFile({ name: nameOf(target), bytes: pdf.value, mime: 'application/pdf', announce: toast });

        if (!saved.ok) {
            toast?.fail('The PDF could not be saved');

            return { kind: 'failed', message: saved.error.message };
        }

        return saved.value === null ? { kind: 'canceled' } : { kind: 'saved', path: saved.value };
    });
}

/* The kinds of node "Copy as image" shows for. A chat renders to PNG too, but asks `chats.read`, which this manifest leaves out. */
const IMAGE_KINDS = ['file', 'note', 'drawing', 'diagram'];

export function copiesAsImage(kind: string): boolean {
    return IMAGE_KINDS.includes(kind);
}

/*
 * Draws the node whole, in the window's theme at twice its size, and puts the PNG on the clipboard. Answers why when the
 * render or the clipboard said no, such as a terminal or a browser that cannot capture a note.
 */
export function copyAsImage(node: { id: string; title: string }): Promise<string | null> {
    return host.busy({ title: `Copying ${node.title}`, nodes: [{ id: node.id }] }, async (): Promise<string | null> => {
        const png = await host.render({ node: { id: node.id } }, { format: 'png', scale: 2 });

        if (!png.ok) {
            return png.error.message;
        }

        const copied = await host.copy({ png: png.value });

        return copied.ok ? null : copied.error.message;
    });
}
