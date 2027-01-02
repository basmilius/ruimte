import type { PromptViewProps } from '@adecore/agents-react/prompts';
import { ApprovalActions, PromptPrimary, PromptCard } from '@adecore/agents-react/prompts';
import { Button, Icon, IconButton, Input, Pill, ScrollArea, Select, Spinner, TextMenu } from '@adecore/ui';
import {
    oneSourceOf,
    RUIMTE_BUNDLE_IDS,
    secretLifetimesOf,
    secretPageUrl,
    type BrowserRunApproval,
    type LaunchApproval,
    type MergeProposal,
    type ProjectProposal,
    type SecretLifetime,
    type SecretRequest,
    type TunnelProposal
} from '@ruimte/contracts';
import type { TFunction } from 'i18next';
import { ExternalLink, Eye, EyeOff, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { openInSystemBrowser } from '@/desktop/bridge';
import { titleHere } from '@/i18n/title-here';
import { moveChatDialog } from '@/project/dialogs';
import {
    approveWithAction,
    browserRunButtons,
    computerButtons,
    launchApprovalHeading,
    mergeProposalHeading,
    PROPOSAL_CONFIRM,
    SECRET_ANSWER_FIELD,
    SECRET_DECLINE,
    SECRET_LIFETIME_ANSWER,
    tunnelProposalHeading,
    waitingHeading,
    type RuimtePrompt
} from '@/prompts/ruimte-prompts';
import { useSourceReview } from '@/prompts/source-review';
import { SourceReviewButton } from '@/prompts/SourceReviewButton';
import { useFiles } from '@/state/files';
import { startsGroup } from '@/state/launch-approvals';
import { useSettings } from '@/state/settings';
import { HeldCommands } from '@/surface/HeldCommand';
import { HeldText } from '@/surface/HeldText';
import { LineCounts, WorktreeTestsLine } from '@/surface/WorktreeTests';
import { useWorkspaceEndpointId } from '@/workspace/window';
import { diffTabSince } from '@/worktree-rules/worktree-rows';
import { testsFailed } from '@/worktree-rules/worktree-tests';

interface CardProps extends PromptViewProps {
    /* Which sub-agent asks, on a card in the chat that opened it. */
    meta: ReactNode;
}

/* A card of Ruimte's own, drawn the way a chat draws its prompts. */
export function RuimtePromptView({ prompt, props: viewProps }: { prompt: RuimtePrompt; props: PromptViewProps }) {
    const { t } = useTranslation('prompts');
    const { onAction, disabled, sending, error, top, onReveal } = viewProps;
    const { data, source } = prompt;

    const meta =
        source === undefined ? null : (
            <Pill size="sm" className="max-w-full">
                <span className="truncate">{source.label}</span>
            </Pill>
        );

    const props: CardProps = { ...viewProps, meta };

    if (data.kind === 'terminal-waiting') {
        return (
            <PromptCard
                kind="waiting"
                heading={waitingHeading(data.request)}
                top={top}
                busy={false}
                notice={null}
                error={null}
                actions={
                    <div className="ml-auto flex items-center">
                        <PromptPrimary onClick={onReveal}>{t('waiting.goToTerminal')}</PromptPrimary>
                    </div>
                }
            >
                {data.request?.title && <p className="text-sm text-text">{data.request.title}</p>}
                {data.request?.text && (
                    <ScrollArea
                        render={<TextMenu />}
                        className="max-h-64"
                        viewportClassName="whitespace-pre-wrap break-words font-mono text-xs text-text select-text"
                    >
                        {data.request.text}
                    </ScrollArea>
                )}
                <p className="text-sm text-text-muted">{t('waiting.body')}</p>
            </PromptCard>
        );
    }

    if (data.kind === 'browser-run-approval') {
        return <BrowserRunCard request={data.request} props={props} />;
    }

    if (data.kind === 'secret-request') {
        // Keyed on the request, so a field never carries what was typed for one card into the next.
        return <SecretCard key={data.request.requestId} request={data.request} props={props} />;
    }

    if (data.kind === 'project-proposal') {
        return <ProposalCard proposal={data.proposal} props={props} />;
    }

    if (data.kind === 'tunnel-proposal') {
        return <TunnelProposalCard proposal={data.proposal} props={props} />;
    }

    if (data.kind === 'merge-proposal') {
        return <MergeProposalCard proposal={data.proposal} props={props} />;
    }

    if (data.kind === 'launch-approval') {
        // Keyed on the request, so a list a person opened never carries over to the card that replaces this one.
        return <LaunchApprovalCard key={data.approval.requestId} endpointId={data.endpointId} approval={data.approval} props={props} />;
    }

    const { request } = data;
    const locked = sending || disabled;
    const buttons = computerButtons().map(({ action, ...button }) => ({ ...button, onPress: () => onAction(action) }));
    const words = { node: request.nodeTitle?.trim() || t('computer.unnamed'), project: request.projectName ?? '', app: request.app.name };
    return (
        <PromptCard
            kind="approval"
            heading={t('computer.heading', { app: request.app.name })}
            meta={meta}
            top={top}
            busy={sending}
            notice={disabled ? t('error.notConnected') : null}
            error={error}
            actions={<ApprovalActions buttons={buttons} locked={locked} sending={sending} />}
        >
            <p className="text-sm text-text">{request.projectName === null ? t('computer.bodyNoProject', words) : t('computer.body', words)}</p>
            <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{request.app.bundleId}</TextMenu>
            <p className="text-xs text-text-muted">{t('computer.scope', { app: request.app.name })}</p>
            {RUIMTE_BUNDLE_IDS.has(request.app.bundleId) && <p className="text-xs text-text-muted">{t('computer.ruimte')}</p>}
        </PromptCard>
    );
}

/* An agent's own browser wants to leave this machine and its network. One answer covers the session, whatever page or script asks next. */
function BrowserRunCard({ request, props }: { request: BrowserRunApproval; props: CardProps }) {
    const { t } = useTranslation('prompts');
    const { onAction, disabled, sending, error, top, meta } = props;
    const buttons = browserRunButtons().map(({ action, ...button }) => ({ ...button, onPress: () => onAction(action) }));
    const words = { node: request.nodeTitle?.trim() || t('computer.unnamed'), project: request.projectName ?? '' };

    return (
        <PromptCard
            kind="approval"
            heading={t('browserRun.heading', { host: request.host })}
            meta={meta}
            top={top}
            busy={sending}
            notice={disabled ? t('error.notConnected') : null}
            error={error}
            actions={<ApprovalActions buttons={buttons} locked={sending || disabled} sending={sending} />}
        >
            <p className="text-sm text-text">{request.projectName === null ? t('browserRun.bodyNoProject', words) : t('browserRun.body', words)}</p>
            <p className="text-xs text-text-muted">{t('browserRun.scope')}</p>
        </PromptCard>
    );
}

/*
 * The value lives in this card's own state only, never in the stack's draft, and is cleared the
 * moment it is sent: a failed send asks for it again rather than keeping it around.
 */
function SecretCard({ request, props }: { request: SecretRequest; props: CardProps }) {
    const { t } = useTranslation('prompts');
    const { onAction, disabled, sending, error, top, meta } = props;
    const [values, setValues] = useState<Readonly<Record<string, string>>>({});
    const lifetimes = secretLifetimesOf(request);
    // The card's first lifetime is its default, a day; a machine from before lifetimes offers none and keeps a day.
    const [lifetime, setLifetime] = useState<SecretLifetime | null>(lifetimes[0] ?? null);
    const locked = sending || disabled;
    const fields = secretFieldsOf(request, t('secret.field'));
    const several = request.fields !== undefined;
    const complete = fields.every((field) => (values[field.name] ?? '') !== '');
    const page = request.url === undefined ? null : secretPageUrl(request.url);
    const words = { launch: request.launchName ?? '', variable: request.variable ?? '' };

    const save = (event: FormEvent): void => {
        event.preventDefault();

        if (locked || !complete) {
            return;
        }

        const sent = values;

        setValues({});
        onAction({ kind: 'answer', answers: { ...sent, ...(lifetime === null ? {} : { [SECRET_LIFETIME_ANSWER]: lifetime }) } });
    };

    const fieldOf = (field: SecretFieldView, index: number): ReactNode => (
        <SecretInput
            key={field.name}
            field={field}
            labelled={several}
            first={index === 0}
            disabled={locked}
            value={values[field.name] ?? ''}
            onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
        />
    );

    const primary = (
        <PromptPrimary type="submit" form={`secret-${request.requestId}`} disabled={locked || !complete}>
            {t('secret.save')}
        </PromptPrimary>
    );

    return (
        <PromptCard
            kind="question"
            heading={request.label}
            meta={meta}
            top={top}
            busy={sending}
            notice={disabled ? t('error.notConnected') : null}
            error={error}
            actions={
                <>
                    <p className="flex min-w-0 grow basis-52 items-start gap-1.5 text-xs text-text-muted">
                        {/* One line high, so the icon stays with the first line when the sentence wraps. */}
                        <span className="flex h-5 shrink-0 items-center">
                            <Icon icon={ShieldCheck} size={14} />
                        </span>
                        {privacyLine(request, several, lifetime !== null, t)}
                    </p>
                    {lifetime !== null && (
                        <Select
                            size="sm"
                            label={t('secret.lifetime.label')}
                            value={lifetime}
                            onValueChange={setLifetime}
                            disabled={locked}
                            items={lifetimes.map((offered) => ({ value: offered, label: t(`secret.lifetime.${offered}`) }))}
                        />
                    )}
                    <Button size="xs" disabled={locked} onClick={() => onAction({ kind: 'choose', choiceId: SECRET_DECLINE })}>
                        {t('secret.decline')}
                    </Button>
                    {several && primary}
                </>
            }
        >
            <TextMenu className="whitespace-pre-wrap break-words text-sm text-text-muted select-text">{request.reason}</TextMenu>
            {page !== null && (
                <div className="flex min-w-0 flex-col items-start gap-1">
                    <Button variant="secondary" size="sm" onClick={() => openInSystemBrowser(page.href)}>
                        {t('secret.open', { host: page.host })}
                        <Icon icon={ExternalLink} size={14} />
                    </Button>
                    <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{page.href}</TextMenu>
                </div>
            )}
            <form id={`secret-${request.requestId}`} onSubmit={save} autoComplete="off" className={several ? 'flex flex-col gap-2' : 'flex items-center gap-2'}>
                {several ? fields.map(fieldOf) : <div className="min-w-0 grow">{fields.map(fieldOf)}</div>}
                {!several && primary}
            </form>
            {request.replaces && <p className="text-xs text-text-muted">{t('secret.replaces', words)}</p>}
        </PromptCard>
    );
}

/* What happens to the value: bound to a launch, or in files whose time the picker beside it says, or a day on a machine without the picker. */
function privacyLine(request: SecretRequest, several: boolean, picked: boolean, t: TFunction<'prompts'>): string {
    if (request.delivery !== 'file') {
        return t('secret.privacyLaunch', { launch: request.launchName ?? '', variable: request.variable ?? '' });
    }

    if (picked) {
        return t(several ? 'secret.privacyFilesKept' : 'secret.privacyFileKept');
    }

    return t(several ? 'secret.privacyFiles' : 'secret.privacyFile');
}

interface SecretFieldView {
    name: string;
    label: string;
    placeholder: string;
    masked: boolean;
}

/* The fields a card shows: its own, or one under the name a single answer travels in. */
function secretFieldsOf(request: SecretRequest, fallback: string): SecretFieldView[] {
    if (request.fields === undefined) {
        return [{ name: SECRET_ANSWER_FIELD, label: request.label, placeholder: request.placeholder ?? fallback, masked: true }];
    }

    return request.fields.map((field) => ({ name: field.name, label: field.label, placeholder: field.placeholder ?? '', masked: field.masked !== false }));
}

interface SecretInputProps {
    field: SecretFieldView;
    labelled: boolean;
    first: boolean;
    disabled: boolean;
    value: string;
    onChange(value: string): void;
}

/* A masked field with a switch to show what was typed; password managers are told to leave it alone. */
function SecretInput({ field, labelled, first, disabled, value, onChange }: SecretInputProps) {
    const { t } = useTranslation('prompts');
    const [revealed, setRevealed] = useState(false);
    const id = useId();

    const input = (
        <Input
            id={id}
            {...(first ? { 'data-prompt-entry': true } : {})}
            type={field.masked && !revealed ? 'password' : 'text'}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            mono
            aria-label={field.label}
            placeholder={field.placeholder}
            disabled={disabled}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            end={
                field.masked ? (
                    <IconButton
                        size="2xs"
                        icon={revealed ? EyeOff : Eye}
                        label={t(revealed ? 'secret.hide' : 'secret.show', { label: field.label })}
                        disabled={disabled}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => setRevealed((current) => !current)}
                    />
                ) : undefined
            }
        />
    );

    if (!labelled) {
        return input;
    }

    return (
        <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={id} className="text-xs font-medium text-text-muted">
                {field.label}
            </label>
            {input}
        </div>
    );
}

/* An agent in Chats thinks its chat has become a project. The card only asks; the dialog that moves a chat does the rest. */
function ProposalCard({ proposal, props }: { proposal: ProjectProposal; props: CardProps }) {
    const { t } = useTranslation('prompts');
    const inWorkspace = useWorkspaceEndpointId() !== null;

    const review = (): void => {
        moveChatDialog.set({
            chatId: proposal.chatId,
            mode: 'make',
            projectId: null,
            suggest: { name: proposal.name, ...(proposal.folder === undefined ? {} : { folder: proposal.folder }) }
        });
    };

    return (
        <QuestionCard
            props={props}
            heading={t('projectProposal.title')}
            decline={t('projectProposal.decline')}
            primary={{ label: t('projectProposal.review'), disabled: !inWorkspace, onClick: review }}
        >
            <p className="break-words text-sm text-text">{proposal.name}</p>
            {proposal.folder !== undefined && <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{proposal.folder}</TextMenu>}
            <p className="whitespace-pre-wrap break-words text-sm text-text-muted">{proposal.reason}</p>
        </QuestionCard>
    );
}

function originLine(proposal: TunnelProposal, t: TFunction<'prompts'>): string | null {
    const parts = [
        ...(proposal.origin?.https === true ? ['https'] : []),
        ...(proposal.origin?.hostHeader === undefined ? [] : [t('tunnelProposal.hostHeader', { header: proposal.origin.hostHeader })])
    ];

    return parts.length === 0 ? null : parts.join(' · ');
}

/*
 * An agent suggests a change to a hostname of the machine's tunnel. Confirm makes the change Settings would make, and
 * Cloudflare takes seconds to answer; a card whose hostname changed since can only be declined.
 */
function TunnelProposalCard({ proposal, props }: { proposal: TunnelProposal; props: CardProps }) {
    const { t } = useTranslation('prompts');
    const { onAction, sending } = props;
    const origin = proposal.kind === 'dev' && proposal.action !== 'off' && proposal.action !== 'remove' ? originLine(proposal, t) : null;
    // Settings warns before a dev server goes public, so a card that would make one public warns the same way.
    const exposes = proposal.kind === 'dev' && (proposal.action === 'add' || proposal.action === 'on');

    return (
        <QuestionCard
            props={props}
            heading={tunnelProposalHeading(proposal)}
            decline={t('tunnelProposal.decline')}
            primary={{
                label: sending ? t('tunnelProposal.confirming') : t('tunnelProposal.confirm'),
                disabled: proposal.stale,
                busy: sending,
                onClick: () => onAction({ kind: 'choose', choiceId: PROPOSAL_CONFIRM })
            }}
        >
            {origin !== null && <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{origin}</TextMenu>}
            {proposal.reason !== undefined && <p className="whitespace-pre-wrap break-words text-sm text-text-muted">{proposal.reason}</p>}
            {exposes && !proposal.stale && (
                <p className="flex items-center gap-2 text-xs text-status-needs-you">
                    <Icon icon={TriangleAlert} size={14} className="shrink-0" />
                    {t('settings:tunnels.add.devWarning')}
                </p>
            )}
            {proposal.stale && <p className="text-xs text-status-needs-you">{t('tunnelProposal.stale', { hostname: proposal.hostname })}</p>}
        </QuestionCard>
    );
}

/*
 * An agent below Full access asks to merge a worktree whose merge runs hooks of the repository. Confirm makes the machine
 * read the hooks again and start the merge; a card whose hooks changed since can only be declined.
 */
function MergeProposalCard({ proposal, props }: { proposal: MergeProposal; props: CardProps }) {
    const { t } = useTranslation(['prompts', 'panels']);
    const { onAction, sending } = props;
    // Home has no files to show the changes in.
    const inWorkspace = useWorkspaceEndpointId() !== null;
    // A machine from before the results names no worktree on the card.
    const { worktree } = proposal;

    const viewChanges = (): void => {
        if (worktree === undefined) {
            return;
        }

        const tab = diffTabSince(worktree.path, worktree.base);
        useFiles.getState().open(tab.path, useSettings.getState().filesTabLimit, tab.view);
    };

    return (
        <QuestionCard
            props={props}
            heading={mergeProposalHeading(proposal)}
            decline={t('mergeProposal.decline')}
            primary={{
                label: sending ? t('mergeProposal.confirming') : testsFailed(worktree?.tests) ? t('mergeProposal.anyway') : t('mergeProposal.confirm'),
                disabled: proposal.stale,
                busy: sending,
                onClick: () => onAction({ kind: 'choose', choiceId: PROPOSAL_CONFIRM })
            }}
            {...(!inWorkspace || worktree === undefined || proposal.stale
                ? {}
                : { secondary: { label: t('mergeProposal.viewChanges'), onClick: viewChanges } })}
        >
            <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{proposal.target}</TextMenu>
            {worktree?.size !== undefined && (
                <span className="flex items-center gap-3 text-sm text-text">
                    {t('panels:worktree.size.files', { count: worktree.size.files })}
                    <LineCounts size={worktree.size} />
                </span>
            )}
            {worktree?.tests !== undefined && <WorktreeTestsLine tests={worktree.tests} detailed />}
            <p className="text-sm text-text">{t('mergeProposal.hooks', { count: proposal.hooks.length })}</p>
            <ul className="flex min-w-0 flex-col gap-1.5">
                {proposal.hooks.map((hook) => (
                    <li key={`${hook.name}:${hook.path ?? hook.command ?? ''}`} className="flex min-w-0 flex-col">
                        <TextMenu className="break-all font-mono text-xs text-text select-text">{hook.name}</TextMenu>
                        {hook.command === undefined ? (
                            hook.path !== undefined && <TextMenu className="break-all font-mono text-xs text-text-muted select-text">{hook.path}</TextMenu>
                        ) : (
                            <>
                                <span className="text-xs text-text-muted">{t('mergeProposal.configured', { events: hook.events.join(', ') })}</span>
                                <TextMenu className="break-all font-mono text-xs text-text-muted select-text whitespace-pre-wrap">
                                    <HeldText text={hook.command} />
                                </TextMenu>
                            </>
                        )}
                    </li>
                ))}
            </ul>
            {proposal.stale ? (
                <p className="text-xs text-status-needs-you">{t('mergeProposal.stale')}</p>
            ) : (
                <p className="flex items-center gap-2 text-xs text-status-needs-you">
                    <Icon icon={TriangleAlert} size={14} className="shrink-0" />
                    {t('mergeProposal.warning')}
                </p>
            )}
        </QuestionCard>
    );
}

/*
 * Shows all a yes covers (command, folder and variables), since a change to any of them asks again. A card whose launch
 * changed can only be declined.
 */
function LaunchApprovalCard({ endpointId, approval, props }: { endpointId: string; approval: LaunchApproval; props: CardProps }) {
    const { t } = useTranslation('prompts');
    const { onAction, sending } = props;
    const group = startsGroup(approval.launchId, approval.held);
    const source = oneSourceOf(approval.held);
    const idle = approval.restart ? t('launchApproval.confirmRestart') : t('launchApproval.confirm');
    const review = useSourceReview(endpointId, approval);

    if (review.open !== null) {
        const { heading, body, confirm, held, others } = review.open;

        return (
            <QuestionCard
                key="source"
                props={props}
                heading={heading}
                decline={t('launchApproval.back')}
                onDecline={review.back}
                primary={{
                    label: sending ? t('launchApproval.confirming') : confirm,
                    disabled: false,
                    busy: sending,
                    onClick: () => onAction(approveWithAction(others))
                }}
            >
                <p className="text-sm text-text">{body}</p>
                <HeldCommands held={held} group />
            </QuestionCard>
        );
    }

    return (
        <QuestionCard
            key="launch"
            props={props}
            heading={launchApprovalHeading(approval)}
            decline={t('launchApproval.decline')}
            primary={{
                label: sending ? t('launchApproval.confirming') : idle,
                disabled: approval.changed,
                busy: sending,
                onClick: () => onAction({ kind: 'choose', choiceId: PROPOSAL_CONFIRM })
            }}
        >
            {approval.changed ? (
                // Without what it asked about, which is no longer what the launch runs.
                <p className="text-sm text-text">{t('launchApproval.changed', { name: approval.name })}</p>
            ) : (
                <>
                    <p className="text-sm text-text">{group ? t('launchApproval.group', { name: approval.name }) : t('launchApproval.body')}</p>
                    <HeldCommands held={approval.held} group={group} />
                    <p className="text-xs text-text-muted">
                        {approval.worktree !== undefined
                            ? t('launchApproval.everyWorktree')
                            : source === null
                              ? t('launchApproval.again')
                              : t('launchApproval.source', { name: titleHere(source) })}
                    </p>
                </>
            )}
            <SourceReviewButton review={review} disabled={sending || props.disabled || approval.changed} />
        </QuestionCard>
    );
}

interface QuestionCardProps {
    props: CardProps;
    heading: string;
    decline: string;
    primary: { label: string; disabled: boolean; busy?: boolean; onClick(): void };
    /* What `decline` does instead of telling the machine no, for a second step of the same question. */
    onDecline?(): void;
    /* A look at what is asked, which answers nothing and so works while the card is locked too. */
    secondary?: { label: string; onClick(): void };
    children: ReactNode;
}

/* A question of Ruimte's own: Decline goes to the machine, the primary is the card's own answer. */
function QuestionCard({ props, heading, decline, onDecline, primary, secondary, children }: QuestionCardProps) {
    const { t } = useTranslation('prompts');
    const { onAction, disabled, sending, error, top, meta } = props;
    const locked = sending || disabled;
    return (
        <PromptCard
            kind="question"
            heading={heading}
            meta={meta}
            top={top}
            busy={sending}
            notice={disabled ? t('error.notConnected') : null}
            error={error}
            actions={
                <>
                    <Button size="sm" disabled={locked} onClick={onDecline ?? (() => onAction({ kind: 'choose', choiceId: SECRET_DECLINE }))}>
                        {decline}
                    </Button>
                    <span className="grow" />
                    {secondary !== undefined && (
                        <Button size="sm" onClick={secondary.onClick}>
                            {secondary.label}
                        </Button>
                    )}
                    <PromptPrimary disabled={locked || primary.disabled} onClick={primary.onClick}>
                        {primary.busy === true && <Spinner size={14} />}
                        {primary.label}
                    </PromptPrimary>
                </>
            }
        >
            {children}
        </PromptCard>
    );
}
