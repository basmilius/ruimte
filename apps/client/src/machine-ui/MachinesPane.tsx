import { Skeleton, Button, ErrorBoundary, Icon, SectionLabel } from '@adecore/ui';
import { MasterDetail, MasterItem } from '@adecore/ui/settings';
import type { FromMachine, MachineCandidate } from '@ruimte/contracts';
import { Laptop, Plus } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isDesktop } from '@/desktop/bridge';
import { titleHere } from '@/i18n/title-here';
import { AccountAvatar } from '@/machine-ui/AccountAvatar';
import { useHostFolders } from '@/machine-ui/host-folders';
import { candidateKey, useHostCandidates, useMachineCandidates, type CandidateMachine } from '@/machine-ui/machine-candidates';
import { ProjectCandidateDetail } from '@/machine-ui/MachineCandidateDetail';
import { MachineCandidateItem } from '@/machine-ui/MachineCandidateItem';
import { MachineDetail } from '@/machine-ui/MachineDetail';
import { MachineListItem } from '@/machine-ui/MachineListItem';
import { RuimteAccountDetail } from '@/machine-ui/RuimteAccountDetail';
import { ThisComputerDetail } from '@/machine-ui/ThisComputerDetail';
import { currentPick, pickForTarget, type MachinePick } from '@/machines/machine-list';
import { useMachineEntries } from '@/machines/use-machine-entries';
import { usePulsarAccount } from '@/pulsar/account';
import { accountName } from '@/pulsar/account-name';
import { useEndpointId } from '@/state/current-endpoint';
import { hasLocalMachine } from '@/state/local-machine';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { useUi } from '@/state/ui';
import { forgetAccountMachines, refreshAccountMachines } from '@/workspace/account-machines';

const OUTPUT_TARGET = 'machines.machine.storage.output';

/* A place listed in the pane, with the machine that lists it and the project it was asked about there. */
interface ListedCandidate {
    machine: CandidateMachine;
    projectId: string;
    /* The folder a person picked, for a place of the quiet machine. */
    folder?: string;
    candidate: FromMachine<MachineCandidate>;
}

// Two folders on the quiet machine can each have a place of the same source and id.
function listedKey({ machine, projectId, candidate }: ListedCandidate): string {
    return [machine, projectId, candidateKey(candidate)].join('\n');
}

/*
 * The Ruimte account and one list of machines beside the detail of what is picked. The list joins the
 * rows of this client (this machine, and every machine it opened) with the machines on the account,
 * one entry per machine id.
 */
export function MachinesPane() {
    const { t } = useTranslation('settings');
    const status = usePulsarAccount((s) => s.status);
    const account = usePulsarAccount((s) => s.account);
    const machines = usePulsarMachines((s) => s.machines);
    const machinesError = usePulsarMachines((s) => s.error);
    const target = useUi((s) => s.settings.target);
    const [picked, setPicked] = useState<MachinePick | null>(null);
    const windowEndpointId = useEndpointId();

    // An open pane is one of the moments a client learns what the account says, removals included.
    useEffect(() => {
        if (status === 'signed-in') {
            void refreshAccountMachines();
        } else if (status === 'signed-out') {
            forgetAccountMachines();
        }
    }, [status]);

    const signedIn = status === 'signed-in';
    const entries = useMachineEntries();
    const offersThisComputer = isDesktop() && !hasLocalMachine();
    const current = currentPick(picked, entries, offersThisComputer);
    const currentEntry = current.kind === 'machine' ? (entries.find((entry) => entry.id === current.id) ?? null) : null;

    // A place an extension can start a machine in is no machine yet, so it is picked apart from the machines and wins while it is listed.
    // The machine of mode `local` lists them for the project on screen, the quiet one of mode `none` for each folder a person picked.
    const { projectId, candidates } = useMachineCandidates();
    const hostCandidates = useHostCandidates();
    const listedCandidates: ListedCandidate[] = [
        ...(projectId === null ? [] : candidates.map((candidate) => ({ machine: 'local' as const, projectId, candidate }))),
        ...hostCandidates.map(({ folder, candidate }) => ({ machine: 'host' as const, projectId: folder.projectId, folder: folder.folder, candidate }))
    ];
    const [pickedCandidate, setPickedCandidate] = useState<string | null>(null);
    const currentCandidate = listedCandidates.find((listed) => listedKey(listed) === pickedCandidate) ?? null;
    const pick = (next: MachinePick): void => {
        setPickedCandidate(null);
        setPicked(next);
    };

    // A folder just picked comes into view once the quiet machine listed what it offers there.
    const focusedFolder = useHostFolders((s) => s.focused);
    const [seenFocus, setSeenFocus] = useState<typeof focusedFolder>(null);
    const focusedCandidate = listedCandidates.find((listed) => listed.machine === 'host' && listed.projectId === focusedFolder?.projectId);
    if (focusedFolder !== seenFocus && focusedCandidate !== undefined) {
        setSeenFocus(focusedFolder);
        setPickedCandidate(listedKey(focusedCandidate));
    }

    const [seenTarget, setSeenTarget] = useState<string | null>(null);
    if (target !== seenTarget) {
        setSeenTarget(target);
        const next = target === null ? null : pickForTarget(target, entries, currentEntry, windowEndpointId);
        if (next !== null) {
            setPickedCandidate(null);
            setPicked(next);
        }
    }

    const shown = currentCandidate === null ? current.kind : 'candidate';
    // The row has the name without the machine, and a target no row takes would bring every next opening back here.
    useEffect(() => {
        if (target?.startsWith(`${OUTPUT_TARGET}:`)) {
            useUi.getState().setSettings({ target: OUTPUT_TARGET });
        }
    }, [target]);

    const list = (
        <>
            <MasterItem selected={shown === 'account'} onSelect={() => pick({ kind: 'account' })} className="min-h-14">
                <AccountAvatar account={signedIn ? account : null} />
                <span className="flex min-w-0 grow flex-col">
                    <span className="truncate text-sm text-text">{t('machines.account.row')}</span>
                    {status === 'loading' ? (
                        <Skeleton className="my-0.5 w-28" />
                    ) : (
                        <span className="truncate text-xs text-text-muted">{signedIn && account ? accountName(account) : t('nav.account.signedOut')}</span>
                    )}
                </span>
            </MasterItem>
            {offersThisComputer && (
                <MasterItem selected={shown === 'this-computer'} onSelect={() => pick({ kind: 'this-computer' })} className="mt-1 min-h-14">
                    <span className="grid size-7.5 shrink-0 place-items-center rounded-lg bg-surface-hover">
                        <Icon icon={Laptop} size={16} className="text-text-muted" />
                    </span>
                    <span className="flex min-w-0 grow flex-col">
                        <span className="truncate text-sm text-text">{t('machines.thisComputer.row')}</span>
                        <span className="truncate text-xs text-text-muted">{t('machines.thisComputer.none')}</span>
                    </span>
                </MasterItem>
            )}
            <div className="mt-2 flex min-w-0 shrink-0 items-center gap-2 border-t border-border pt-2.5 pl-3">
                <SectionLabel className="grow">{t('machines.title')}</SectionLabel>
                <Button size="sm" onClick={() => pick({ kind: 'account' })}>
                    <Icon icon={Plus} size={14} />
                    {t('machines.add.short')}
                </Button>
            </div>
            {entries.length === 0 && (
                <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2">
                    <span className="text-sm text-text-muted">{t('machines.empty.label')}</span>
                    <span className="text-xs break-words text-text-faint">{t('machines.empty.description')}</span>
                </div>
            )}
            {entries.map((entry) => (
                <MachineListItem
                    key={entry.id}
                    entry={entry}
                    selected={shown === 'machine' && current.kind === 'machine' && current.id === entry.id}
                    onSelect={() => pick({ kind: 'machine', id: entry.id })}
                />
            ))}
            {signedIn && machines === null && machinesError === null && (
                <div className="flex flex-col gap-1.5 px-3 py-2">
                    <Skeleton className="w-40" />
                    <Skeleton className="w-24" />
                </div>
            )}
            {listedCandidates.map((listed, index) => {
                const { candidate } = listed;
                const before = listedCandidates[index - 1]?.candidate.source;
                const opensSource = before?.extension !== candidate.source.extension || before.id !== candidate.source.id;

                return (
                    <Fragment key={listedKey(listed)}>
                        {opensSource && (
                            <div className="mt-2 flex min-w-0 shrink-0 items-center border-t border-border pt-2.5 pl-3">
                                <SectionLabel className="grow">{t('machines.sources.title', { source: titleHere(candidate.source) })}</SectionLabel>
                            </div>
                        )}
                        <MachineCandidateItem
                            candidate={candidate}
                            selected={shown === 'candidate' && pickedCandidate === listedKey(listed)}
                            onSelect={() => setPickedCandidate(listedKey(listed))}
                        />
                    </Fragment>
                );
            })}
            {signedIn && machinesError !== null && (
                <p className="px-3 py-2 text-xs break-words text-status-error" role="alert">
                    {machinesError}
                </p>
            )}
        </>
    );

    return (
        <MasterDetail
            listWidth={320}
            listLabel={t('machines.listLabel')}
            list={list}
            detail={
                <ErrorBoundary label={t('machines.failed')} resetKeys={[shown, currentEntry?.id, pickedCandidate]}>
                    <div className="flex min-w-0 flex-col gap-7">
                        {currentCandidate !== null ? (
                            <ProjectCandidateDetail
                                key={listedKey(currentCandidate)}
                                projectId={currentCandidate.projectId}
                                candidate={currentCandidate.candidate}
                                machine={currentCandidate.machine}
                                {...(currentCandidate.folder === undefined ? {} : { folder: currentCandidate.folder })}
                            />
                        ) : current.kind === 'this-computer' ? (
                            <ThisComputerDetail />
                        ) : currentEntry !== null ? (
                            <MachineDetail key={currentEntry.id} entry={currentEntry} />
                        ) : (
                            <RuimteAccountDetail />
                        )}
                    </div>
                </ErrorBoundary>
            }
        />
    );
}
