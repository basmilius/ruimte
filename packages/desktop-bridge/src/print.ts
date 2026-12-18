export const PRINT_PAGE_SIZES = ['A4', 'A3', 'Letter', 'Legal'] as const;

export type PrintPageSize = (typeof PRINT_PAGE_SIZES)[number];

/* How the window prints itself to a PDF. The page decides what shows in print through its own print styles. */
export interface PrintToPdfOptions {
    pageSize: PrintPageSize;
    landscape: boolean;
    margins: 'default' | 'none';
}
