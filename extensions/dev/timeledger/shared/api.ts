/** The hours of one branch of a project on one day, in whole minutes. */
export interface LedgerRow {
    project: string;
    projectName: string;
    /** Null for work outside a branch, such as in a folder without git. */
    branch: string | null;
    day: string;
    /** What Timeledger counted. */
    counted: number;
    /** What stands in the ledger: `counted` with the person's correction. */
    minutes: number;
    corrected: boolean;
    /** An agent works on it now. */
    running: boolean;
}

export interface LedgerWeek {
    /** Its Monday. */
    from: string;
    today: string;
    rows: LedgerRow[];
}

export interface LedgerTotals {
    all: number;
    week: number;
    today: number;
    running: boolean;
}

export interface LedgerEvents {
    'ledger.changed': undefined;
}
