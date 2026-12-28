import { QueryConsole, runScopeOf, type QueryConsoleEditorProps } from '@adecore/database';
import type { Editor } from '@adecore/editor';
import { Button, Icon, Menu, Select, isApplePlatform } from '@adecore/ui';
import { storedPathOf } from '@ruimte/contracts';
import { ChevronDown, Database } from 'lucide-react';
import { useEffect, useEffectEvent, useImperativeHandle, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useDatabasePanel } from '@/clients/database/state';
import { asViewConnection, connectionName, ensureDatabaseConnections, useDatabaseConnectionList } from '@/database/connections';
import { setConsoleSchema, switchConsoleConnection } from '@/database/console-file';
import { RuimteDatabaseProvider } from '@/database/RuimteDatabaseProvider';
import { ensureSqlBindings, sqlBindings, useSqlBindings } from '@/database/sql-bindings';
import { useFiles, type ConsoleBinding } from '@/state/files';
import { useProject } from '@/state/project';

/* What the picker offers to leave the console for the file alone, which no connection id can be. */
const AS_FILE = '';

/* The text of the editor as it is now, or what the file read as while there is no editor, such as on a touch screen. */
function useEditorText(editor: Editor | null, fallback: string): string {
    // Not `onChange`, which leaves out a reload, and a run would then send the SQL from before it.
    const subscribe = (listener: () => void) => (editor === null ? () => undefined : editor.onTextChange(listener));
    return useSyncExternalStore(subscribe, () => editor?.getText() ?? fallback);
}

interface SqlConsoleProps {
    tabKey: string;
    /* Where the file runs, or undefined while it is the file alone. */
    binding: ConsoleBinding | undefined;
    /* The file's editor once it is there, which a run reads the selection from. */
    editor: Editor | null;
    /* What the file read as, for a run before the editor is there. */
    text: string;
    readOnly: boolean;
    /* The file's editor with its find bar, drawn where the console puts its editor. */
    children: ReactNode;
}

/*
 * A `.sql` file in its tab, as a console around the file's own editor, which keeps its keymap, find, saving
 * and language features. The text is the file's, so a run from the history is an edit of the file. The
 * connection and schema are kept on the tab.
 */
export function SqlConsole({ tabKey, binding, editor, text, readOnly, children }: SqlConsoleProps) {
    const connections = useDatabaseConnectionList();
    const found = connections.find((connection) => connection.id === binding?.connectionId);
    const connection = found === undefined ? undefined : asViewConnection(found);
    const value = useEditorText(editor, text);
    const folder = useProject((state) => state.current?.folder ?? null);
    const sql = useSqlBindings((state) => state.sql);
    const storedPath = folder === null ? tabKey : storedPathOf(folder, tabKey);
    const own = sql.files?.[storedPath];
    const schema = binding?.schema ?? (own?.connectionId === binding?.connectionId ? own?.database : undefined);

    useEffect(() => {
        ensureDatabaseConnections();
        ensureSqlBindings();
    }, []);

    useEffect(() => {
        if (binding === undefined || schema === undefined || (own?.connectionId === binding.connectionId && own.database === schema)) {
            return;
        }
        // Execution and diagnostics must read the same database, including a schema restored from this tab's local state.
        void sqlBindings.bind(tabKey, { connectionId: binding.connectionId, database: schema });
    }, [tabKey, binding, schema, own]);

    const replaceText = (sql: string): void => {
        if (editor === null || readOnly || sql === editor.getText()) {
            return;
        }
        const end = editor.positionAt(editor.getText().length);
        editor.applyEdits([{ range: { start: { line: 0, character: 0 }, end }, text: sql }]);
        editor.focus();
    };

    return (
        <RuimteDatabaseProvider>
            <QueryConsole
                connection={connection}
                schema={schema}
                onSchemaChange={(schema) => {
                    if (binding !== undefined) {
                        setConsoleSchema(tabKey, binding, schema);
                    }
                }}
                toolbarEnd={connection === undefined ? <RunOnConnection path={tabKey} /> : <SqlConsolePicker path={tabKey} binding={binding} />}
                value={value}
                onValueChange={replaceText}
                renderEditor={(props) => (
                    <ConsoleEditor {...props} editor={editor}>
                        {children}
                    </ConsoleEditor>
                )}
                className="min-h-0 grow"
            />
        </RuimteDatabaseProvider>
    );
}

/* What a file that runs nowhere has in its bar: the connections of the project to run it on, or a way to add one. */
function RunOnConnection({ path }: { path: string }) {
    const { t } = useTranslation('databases');
    const connections = useDatabaseConnectionList();

    if (connections.length === 0) {
        return (
            <Button size="sm" variant="secondary" onClick={() => useDatabasePanel.getState().openConnections()}>
                <Icon icon={Database} size={12} />
                {t('console.runOn')}
            </Button>
        );
    }
    return (
        <Menu.Root>
            <Menu.Trigger render={<Button size="sm" variant="secondary" />}>
                <Icon icon={Database} size={12} />
                {t('console.runOn')}
                <Icon icon={ChevronDown} size={12} />
            </Menu.Trigger>
            <Menu.Popup align="end">
                {connections.map((entry) => (
                    <Menu.Item key={entry.id} onClick={() => void switchConsoleConnection(path, entry.id)}>
                        {connectionName(entry)}
                    </Menu.Item>
                ))}
            </Menu.Popup>
        </Menu.Root>
    );
}

/* Hands the console the selection of the file's editor and runs on its two keys, which only a tab in console mode binds. */
function ConsoleEditor({ ref, run, value, editor, children }: QueryConsoleEditorProps & { editor: Editor | null; children: ReactNode }) {
    const runScope = useEffectEvent(run);

    useImperativeHandle(
        ref,
        () => ({
            selection: () => {
                if (editor === null) {
                    return { start: 0, end: value.length };
                }
                const { start, end } = editor.getSelection();
                const from = editor.offsetAt(start);
                const to = editor.offsetAt(end);
                return { start: Math.min(from, to), end: Math.max(from, to) };
            }
        }),
        [editor, value]
    );

    useEffect(() => {
        if (editor === null) {
            return;
        }
        const apple = isApplePlatform();
        return editor.onKeyDown((event) => {
            const scope = runScopeOf(event, apple);
            if (scope === null) {
                return false;
            }
            runScope(scope);
            return true;
        });
    }, [editor]);

    return children;
}

/* The connection a console runs on, in its bar: another one runs it there, and File only takes the bar back to Run on a connection. */
function SqlConsolePicker({ path, binding }: { path: string; binding: ConsoleBinding | undefined }) {
    const { t } = useTranslation('databases');
    const connections = useDatabaseConnectionList();

    return (
        <Select
            size="sm"
            label={t('console.runOn')}
            placeholder={t('console.runOn')}
            value={binding?.connectionId ?? null}
            items={[
                ...(binding === undefined ? [] : [{ value: AS_FILE, label: t('console.asFile') }]),
                ...connections.map((entry) => ({ value: entry.id, label: connectionName(entry) }))
            ]}
            onValueChange={(id) => {
                if (id === AS_FILE) {
                    useFiles.getState().setConsole(path, null);
                } else {
                    void switchConsoleConnection(path, id);
                }
            }}
        />
    );
}
