import { Icon, IconButton, Tooltip, Menu, ProjectSwitcher, ProjectSwitcherGroups, type ProjectSwitcherItem } from '@adecore/ui';
import { FolderOpen, House, MessageSquarePlus, Plus } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectMenuRow } from '@/clients/project/list';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { newChat } from '@/project/new-chat';
import { openProjectClickAction } from '@/project/open-actions';
import { useProjectMenu, type ProjectMenuModel } from '@/project/project-menu-model';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { goHome } from '@/project/windows';
import { useUi } from '@/state/ui';

/*
 * The Chats project of this machine, with a new chat on the edge where a project row has its actions.
 * A machine that has made no chat yet has no Chats project to open, so it only offers the new chat.
 */
function ChatsRow({ chats, offersChat }: { chats: ProjectMenuRow | null; offersChat: boolean }) {
    const { t } = useTranslation('shell');

    if (chats === null) {
        return (
            <Menu.Item onClick={newChat}>
                <Icon icon={MessageSquarePlus} size={14} /> {t('chats.newChat')}
            </Menu.Item>
        );
    }
    const open = (
        <Menu.Item onClick={(event) => openProjectClickAction(event, chats.endpointId, chats.summary.projectId)}>
            <ProjectGlyph
                projectId={chats.summary.projectId}
                endpointId={chats.endpointId}
                icon={chats.summary.icon}
                color={chats.summary.color}
                size={14}
                scratch
            />{' '}
            {t('chats.name')}
        </Menu.Item>
    );
    if (!offersChat) {
        return open;
    }
    return (
        <Menu.Row aria-label={t('chats.name')}>
            {open}
            <Menu.RowAction icon={Plus} label={t('chats.newChat')} onClick={newChat} />
        </Menu.Row>
    );
}

function OpenFolderItem() {
    const { t } = useTranslation('shell');
    return (
        <Menu.Item onClick={() => useUi.getState().openFolderBrowser()}>
            <Icon icon={FolderOpen} size={14} /> {t('projectMenu.openFolder')}
        </Menu.Item>
    );
}

function chatsRowOf(model: ProjectMenuModel): ReactNode {
    return model.chats !== null || model.offersChat ? <ChatsRow chats={model.chats} offersChat={model.offersChat} /> : undefined;
}

interface MenuItem extends ProjectSwitcherItem {
    /* Null for Home. */
    row: ProjectMenuRow | null;
}

/* The first row of the menu, since Home is where a window stands without a project. */
function homeItem(name: string): MenuItem {
    return { id: 'home', name, icon: <Icon icon={House} size={16} />, row: null };
}

function openItem({ row }: MenuItem, event: MouseEvent<HTMLElement>): void {
    if (row === null) {
        void goHome();
    } else {
        openProjectClickAction(event, row.endpointId, row.summary.projectId);
    }
}

/* The projects and the Chats project, in a group of their own so a separator stands between them and Home. */
function UnderHome({ projects, model }: { projects: readonly MenuItem[]; model: ProjectMenuModel }) {
    return <ProjectSwitcherGroups<MenuItem> projects={projects} onSelect={openItem} before={chatsRowOf(model)} />;
}

/*
 * The menu behind the plus at the end of the tabs. The open projects are the tabs themselves, so it
 * offers what a tab can come from: the projects closed lately, the Chats project and a folder.
 */
export function ProjectAddMenu({ model }: { model: ProjectMenuModel }) {
    const { t } = useTranslation('shell');
    return (
        <Menu.Root>
            <IconButton render={<Menu.Trigger />} icon={Plus} size="sm" label={t('projectTabs.add')} />
            <Menu.Popup className="min-w-60">
                <ProjectSwitcherGroups<MenuItem>
                    projects={[homeItem(t('menu.home'))]}
                    onSelect={openItem}
                    before={<UnderHome projects={model.recentProjects} model={model} />}
                >
                    <OpenFolderItem />
                </ProjectSwitcherGroups>
            </Menu.Popup>
        </Menu.Root>
    );
}

export function ProjectMenu() {
    const { t } = useTranslation('shell');
    const model = useProjectMenu();
    const { current, currentEndpointId, machine, machineIcon } = model;

    return (
        <>
            <ProjectSwitcher<MenuItem>
                className="max-w-80 min-w-0"
                current={
                    current === null
                        ? homeItem(t('menu.home'))
                        : {
                              id: `${currentEndpointId}:${current.projectId}`,
                              name: current.scratch === true ? t('chats.name') : current.name,
                              icon: (
                                  <ProjectGlyph
                                      projectId={current.projectId}
                                      endpointId={currentEndpointId ?? undefined}
                                      icon={current.icon}
                                      color={current.color}
                                      scratch={current.scratch === true}
                                  />
                              )
                          }
                }
                projects={[homeItem(t('menu.home'))]}
                recentProjects={model.recentProjects}
                onSelect={openItem}
                leading={
                    current !== null &&
                    machine && (
                        <Tooltip label={machine.label}>
                            <span className="flex shrink-0 items-center">
                                <MachineGlyph icon={machineIcon} size={14} className="text-text-muted" />
                            </span>
                        </Tooltip>
                    )
                }
                before={<UnderHome projects={model.projects} model={model} />}
            >
                <OpenFolderItem />
            </ProjectSwitcher>
            {model.dialogs}
        </>
    );
}
