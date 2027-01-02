# Ruimte for iPhone and iPad

A native remote client for Ruimte machines, for iOS and iPadOS 27 (`project.yml`). It opens projects, chats, terminals, files, drawings, diagrams and devices on a machine and runs no daemon of its own. Browser pages use an isolated `WKWebView` without a machine bridge. A loopback address (`localhost`, `127.x`, `::1` and the spellings that resolve there) belongs to the project's machine and never reaches the phone's own loopback: every navigation, frame and redirect is checked, and a content rule list blocks a page's assets from it (`BrowserLoopback.swift`).

A `localhost` address of the project's machine opens through the machine link while the machine lets the person's devices open its local servers (`devicesOpenLocalServers` from `endpoint.info` and `endpoint.changed`, `port.*`, `apps/server/src/browser/CLAUDE.md`). A page of it runs in a data store of its own per machine and project, kept in memory, whose every connection goes to a SOCKS5 proxy on `127.0.0.1` with a secret per run (`PortProxy.swift`). WebKit on a device never hands a loopback address to a proxy, so the page loads under the stand-in name `localhost.test`, and the address bar says `localhost`. The proxy carries only that name, one `port.*` stream per connection to that port of the machine (`PortStreams.swift`), and refuses every other site and port, which the page names. Only HTTP heads change (`PortHTTP.swift`): a request names `localhost` again in `Host`, `Origin` and `Referer`, and an answer's `Location` or `Access-Control-Allow-Origin` on loopback names the stand-in. Bodies pass untouched, compressed or not, and a WebSocket passes as it is once the protocol switched. A script at document start sends a `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` or beacon that names `localhost` to the stand-in; markup that names `localhost` absolutely stays refused. While the switch is off, the page says so and where on the machine to turn it on; no phone changes the switch. The machine refuses its own Ruimte ports. HTTPS on a local server is refused. The stand-in is no secure context, so an API that needs one is missing there.

## Design decisions

The app follows the desktop wherever a phone can. These are the deliberate differences and the rules a phone adds.

- Project saves are three-way merges with explicit conflict resolution. An edit the machine does not hold yet waits on disk (`UnsavedWork`, off the main actor), across restarts, and goes through the same merge when the project opens again. `edit` answers `saved`, `pending` or `failed`. A chat, terminal or design opens only on `saved`, since opening it starts it. Removing a machine or signing out clears what waits for it. An unknown view or node kind survives a save, and so does a view or node of a known kind holding a word of a newer machine, which reads as unknown (`WireSchema`).
- Live state is a `LiveResource` (`RuimteTransport`): the events a store listens to, one read on every new link and when an event says the state changed, the watch asked again on every link (`LiveWatch`, shared by its holders), and a clock only for a machine that does not answer the watch. A page that must outlive a push holds it through `LiveHolds`. Chat and terminal attach keep their own reads and take only the events and the link.
- A visual reply is a `WKWebView` per card, loaded from memory under `ruimte-visual://` with the desktop sandbox host page's policy (`ChatVisualContract.swift`, generated from `packages/csp` by `Scripts/generate-visual.ts`). It runs on an opaque origin without files or storage, and its main frame never navigates away. Tapped links open in Safari.
- A 3D model draws in SceneKit when ModelIO reads it (STL, USDZ). A binary glTF draws in the desktop's viewer, bundled by `Scripts/generate-model-viewer.ts` and loaded with the model from memory under `ruimte-model://` in a `WKWebView` that reaches no network (`UiModelWebView.swift`). Both stand in a chat and in Files.
- New chat outside a project asks `project.newChat`, which hands back the agent's unused chat instead of making another.
- Deleting a chat, terminal or a canvas holding one ends its session and the agents it opened (`chat.kill`, `session.kill`), only once the deletion is saved. An ending waits on disk with its edit, and one that fails is asked again on the next link. The confirmation counts them.
- A terminal attaches with `follow: true`, so a phone never resizes the desktop's PTY. An unapproved project command waits above the keys until someone taps Run (`session.runHeld`).
- A file edit is written against the mtime it was read at (`fs.write` with `expectedMtime`). A file that changed on the machine refuses and keeps the edit. Unsaved text of a file or a note is kept as a draft and stands there again when its page comes back (`TextDraftKeeper`). Mention adds `@path` to the chat's draft (`ChatDraftInbox` when the chat is open).
- Update on a machine's page asks `endpoint.installUpdate` with `confirm: false` first, shows what a restart would end, and installs only after confirmation. Keep awake with the lid closed shows as unavailable until the sudoers rule is installed on the Mac.
- Devices, from a machine's page or a project's pill, reads `device.list` again on `device.changed` while it shows (`device.watch`), every three seconds on a machine from before it. A tap opens the screen of a device, driven as in a device view (`DeviceViewPage`), over `device.open` with JPEG frames only, so a phone or an Android emulator, which streams video, does not show.
- The phone is a person to the machine. A held start opens its approval card with the command, folder and environment, and Approve and start answers the card (`launch.approve`). A chat's card stands above its composer; a project's cards stand under Needs you on Launches and count on its pill. Both stand on Home too, whether or not this phone has the project open; an older machine tells launch cards only to a client that has it open. On a machine from before the cards, only Launch on the older sheet sends `approve`. Saving launches writes the whole list against its rev.
- Output is read-only and shows only while the machine names `artifact.list`. A saved page runs in the visual reply's sandbox, images open in Quick Look, and Share reads a file only once a person picks a destination. Without a link the page says the machine is unreachable and shows nothing kept.
- Force quit asks first, and the machine refuses a pid that now names another process.
- A tap on a worktree opens a page of its own with its agents, hidden ones included, its size, its tests and its changes; the desktop has all of that in its popover. The merge sheet shows the tests too and says Merge anyway once they failed.
- Comments on the lines of a diff wait in memory per checkout or commit (`DiffReviews`) for as long as the app runs, and go to a chat's draft as one message, word for word the desktop's (`Tests/Fixtures/ports.json`). A comment says so once its lines changed or left the diff. They need a project, so a diff opened from a chat, from Commit or from History takes none.
- Git conflicts are resolved in the app, never through markers, with a Swift port of `@adecore/merge` that fingerprints as the daemon does. A merge into a branch checked out nowhere is refused.
- `Format` in `RuimteShared` ports `@adecore/ui/format`: the iOS region writes the notation, the app language the words.
- Usage counts in euros in a EUR region (at the machine's ECB rate) and dollars elsewhere, until a person picks a currency.
- Widgets never connect. They show what the app wrote into the app group (`NeedsYouWidgetRecorder`, `ProjectWidgetRecorder`) and what a machine told since in a push (`WidgetPush`), from the notification extension for an alert and from the app in the background for a silent push. That takes notifications to be on, and a phone asks for it only while one of those widgets stands on it. iOS decides how many silent pushes arrive, and delivers none to an app a person swiped away. On the Lock Screen, Needs you and Usage say how old their data is once it is an hour old (`WidgetAge`).
- A push tells of agents in projects alone. Launches, runs of routines and chats of Home keep what the app last knew (`outsideProjects`). Since when an agent works comes only from a push, and the app keeps that time while the work goes on.
- Needs you answers the one request a chat waits on, as long as its text fits whole (`PUSH_WIDGET_APPROVAL_MAX`); everything else opens the app. Allow takes a second tap, on the other side of the widget, so a stray or double tap allows nothing. The answer is a `LiveActivityIntent`, which the system runs in the app's process, and goes the way of an answer on a notification (`WaitingAnswers`, `NotificationCoordinator`), with the same notice when it does not land.
- The glass of the Home Screen widgets is private API, in `GlassWidgets.swift` alone. Where iOS does not have it, they keep their own background.

## Sharing, Shortcuts and controls

- The share extension (`Extensions/Share`) never connects. It lists the projects and chats the app left in the app group (`ChatTargetRecorder`, titles only) and writes what was shared into a folder there (`ShareStore`), copied from disk to disk because an extension has little memory. The files are unreadable while the phone is locked.
- The app puts a share in its chat's draft, under what stands there, as soon as it is on screen (`ShareLanding`). The draft saves the id of the share with its content, so a share lands once even if the app ended before it was cleared away. A draft without room for the files, or one that holds a message that may have gone out, leaves the share waiting until the chat's composer can take it.
- A share goes after seven days, with its machine, and on a sign-out.
- The intents that open the app stand in `Shared/Intents`, since the controls in the widget extension use them too. They leave a request at `AppDoor`, which the first window on screen takes (`AppDoorWatch`), within a minute. The quick actions on the app's icon use the same door.
- Send to Chat runs in the background as a reply on a notification does (`ChatSender`): one link, 25 seconds, and an id with the message. What did not go out waits in the chat's draft.
- No intent approves or answers what an agent asks, and none reaches a terminal.

## Navigation on an iPhone

Four tabs (Home, Projects, Routines, Machines) and Search in the search role are the root of one stack (`PhoneHome`, `PhoneRouter`). Every other page is pushed and covers the tab bar. Settings is a sheet from the avatar on each tab.

A press on a tab gets the slight zoom and fade of iOS 18 (`TabSwitches`), where iOS 27 cuts on an iPhone. Only layers animate, since UIKit takes no touches on the tab bar during a view controller transition. On the way back to Home a picture of the tab bar and the field above it moves with the page (`TabBarPushes`), so nothing is laid out before the page stands.

Every pushed page carries the same amber button while something waits elsewhere (`NeedsYouToolbarItem`). It opens Needs you, where a person answers without leaving the page; it closes once the last request is answered. A notification about a request lands where the person was, with Needs you over it.

Pages share one row system (`PageRows.swift`): a compact row of 44 points, a standard row of 60 with a second line, a margin of 20, and a card only for something a person answers. What floats is Liquid Glass (`pageBottomBar`).

Home (`App/Home`) is three columns in one row that scrolls sideways (`HomePagerView`): the agents of every machine, then the two an agent writes. One is in view on an iPhone, two from 640 points and all three from 1080 (`HomePager`), and the leftmost stays over a change of width. With one in view the whole page scrolls and the row is as tall as that column, so the large title and the bars are the system's own; a scroll view inside the row would leave them without anything to follow. Beside each other each column scrolls by itself (`HomeColumnScroll`). On an iPhone the composer rests as a line in the tab bar (`tabViewBottomAccessory`, `HomeTabBarField`), and the box comes up while a person types or a draft stands in it. The rows have no swipe actions, since a swipe turns the page; everything they do is in their context menu.

The two agent columns are a page this device has on one machine (`home.watch`, `HomeStore`), under an id it makes once. With one machine it is that one, otherwise the one a person picks, kept on the device. A card's block is drawn as in a chat (`UiBlockView`), and its queries, links and choices go through `home.query`, `home.link` and `home.choose`. Every press of a choice has a `requestId`, which goes along again when the same press is repeated because its answer never came. Where its row shows something else by then, it is a new press. The machine knows a device only on a link that asked `home.watch`, so blocks and every message wait for that answer after every reconnect (`HomeStore.ready`). A question is a chat of its own, unless it follows up on an answer that is open. The prompt box holds two (`HomeBoxChats`): the one of the last question, and an empty one for the next, whose composer it shows and which `home.prepare` makes on every link and after every question. What a person types while the box goes on to another chat moves along. While a card of the last chat or of an agent under it waits, the box shows that chat, so a message goes on there and the card stays. A model of another CLI takes another empty chat (`HomeStore.switchNext`). The model, effort and permissions show under the box while a person types, and until the keyboard closes a tap on the page only closes it. `HomeAnswer` says how the last question shows: a line over the box while it works, once it is folded or when the agent only changed the page, and otherwise the answer (`HomeAnswerPage`) in a sheet. That page is an ordinary `ChatScreen` that opens at the last question, goes on through `home.start` and takes from Home what a chat outside a project lacks (`ChatHome`); it cannot be forked. Its pin asks the agent to keep the answer on the page as a card. An answer stays until the person closes it or asks something new.

An agent lays a page out and fills it card by card. `HomeArrivals` says what each change brought: cards follow each other in, and one that is `pending` holds a placeholder. A table on a card is Home's own (`HomeTableView`), as tall as its rows, and a row that names a web page opens it. Taking over the page of another device asks first unless the machine says the one here is empty, and again when it changed meanwhile (`rev-conflict`).

The first column reads each machine's open projects with `project.sidebar`, again on `project.changed`, `project.summary`, `project.listChanged` (`project.watch`) and `session.list-changed`, and every 15 seconds while it shows on a machine from before `project.watch`. `NowBoard` groups them by the desktop's rules into Needs you, Failed, Silent, Paused, Working, Finished and Snoozed; Home shows Failed, Silent and Paused as Stopped. Only an agent no other one opened has a row there, and what a sub-agent asks stands on a card with the name of the agent at the top (`HomeBoard`). Failed and Paused come from the chat itself (`NodeStop`), so a chat of a machine from before `failure` stays under Finished. Silent comes from the machine's process alerts (`ProcessAlertStore`), and the runs of routines stand between the rest, without a snooze since the machine only snoozes a node of a project. Finished holds the ten sessions that stopped last, read or not, the latest first, by the end of the turn the machine records (`finishedAt` on `push.attention`; an older machine gives the moment it raised its mark). A needs-you card answers the oldest thing its chat waits on in place, a request or a card (`WaitingAsk`); `request-not-found` counts as answered. A merge, secret, launch, tunnel or project card is the view the chat shows above its composer (`ProposalAnswerCard`, `SecretAnswerCard`), and both read `ProposalStore`, so an answer in one place clears the other. A launch card without a chat is an entry of its own, which opens the project's Launches. A chat of this device's Home that a later question replaced has a card while it asks something (`HomeStanding`, `HomeAsker`). It opens nowhere, so a request with several questions is answered on the card, one after another. The last chat asks at the prompt box and only counts on the badge of the tab. A notification of either opens Home, by the ids the phone keeps (`HomeChatMemory`).

The Routines tab shows each run as a row under the day it falls on, its state in its glyph and in words; a project's Routines pill opens the same page for that project. Home shows a run that waits, works, stands still or failed, and a failed one goes once its page was open on this phone (`RoutineFailures`). `ScheduledPage` lists every machine's routines with `routine.list`, again on `routine.changed` (`routine.watch`, renewed after every reconnect). Routines that need approval stand on top and lead to their page. Approving or declining happens only there, under everything the approval covers, with the digest that was on screen (`RoutineApproval`); a routine that changed meanwhile has to be read again. Making and changing one happen on the machine.

Projects lists each machine's open projects, each with the views that work, wait on you or just finished under it, so an active chat is one tap away; a tap on the project opens it. A project's page has pills for Files, Git, Launches, Devices, Routines and Output, and ⋯ for Processes, Usage and Project settings, all pushed. Files and Git show one folder per page, folders first, with a path back to every folder above (`FilesTrail`); a chain of folders with one child each is one row in Git.

File icons are the desktop's: Seti's glyphs, mapping and hues from `@adecore/ui`, written to `FileIconSet.swift` by `Scripts/generate-file-icons.ts` and held to the desktop's `fileIconFor` by `Tests/Fixtures/file-icons.json`. A provider's mark always wears its account's color (`ProviderMark`).

A snooze set offline waits on the phone, across restarts, and goes out once the link is back unless it ran out.

## The iPad

The iPad keeps the iPhone's pages without tabs (`PadHome`, `PadRouter`): a sidebar with Home, Routines and Machines over the first column of Home (`HomeOwnColumn`), and beside it what a person opens there. Home itself is then the two columns of the agent in one scroll. A view stands beside the sidebar and leaves the list as it is; opening a project pushes it in the sidebar and leaves the content as it is, until a view is picked. The system draws the button and the line of the sidebar. Search is the system's field in the sidebar, which ⌘K goes to, and its results (`SearchPage`) lie over the list while what they open stands beside them. Files, Git, Launches, Output, Machines and Routines are the iPhone's pages in the sidebar too. A folder goes on there. What has content of its own, such as a file, a diff or a run, opens over the view beside the list with a back button to that view (`contentDestination`, `BesidePage`), and its row is marked. In a window with one column it opens on top and back leads to the list. A page knows it stands in the sidebar by a trait (`inSidebar`), since a split view does not hand the environment of a column's stack to the pages pushed in it. A sub-agent is a sheet at every width: the system's inspector lost its pane once a window shrank and grew again. Needs you is a popover under the amber button. A chat's messages and composer stand at most 640 points wide, and so does the content of every other list or form (`PageColumn`, which `PageList`, `MobileForm` and `MobileList` carry). A page of code passes `wide`.

The ground of the sidebar is the desktop's well (`WorkspaceGround`): the light of the project the window shows, or of the accent, with grain over it. It is two images drawn once per color. `WorkspaceGrain` is the noise of `.ade-workspace-glow` in `@adecore/ui/theme.css`, rendered by Chrome at 220 points and 2x. Increase Contrast and Reduce Transparency leave the plain ground.

A window with room for one column shows the content, and the sidebar in its place (`PadRouter.column`). The menu bar and its shortcuts work on the window in front (`PadCommands`), with the desktop's key where it has one; ⌘K clears a terminal that has the keyboard and searches anywhere else. "Open in new window" gives a view a window of its own.

Every window, on the iPhone too, keeps the machine, project and view it stands on (`ScenePlace`) and comes back there after iOS ended the app. The machine says first whether the project is still open, since opening a closed one would open it there again; a place that is gone leaves Home.

## Views

- Terminal keys follow the cursor mode the program asked for (`TerminalKeys`).
- The address of a running launch opens in the app's browser, through the machine's ports when it is on the machine itself (`LaunchAddress`).
- On a canvas a tap selects a node and a double tap opens it. Dragging the selected node's head moves it, snapping to an edge or center of another node with a guide, and a grip outside a corner resizes it. A glass bar above it opens it, draws a line from one of its ports to the node a drag ends on, starts selecting more to group, and duplicates it. While selecting more, each tap adds a node or takes it out. A long press lifts the node with its menu. A drag that starts anywhere else pans. The move and resize locks are this phone's, in the project's local state.
- A node draws as a card: the view's icon, its title and its state in a head, and under it what the app holds for its kind (`CanvasNodeCard`). A chat shows the command it waits to run or what runs beside its turn, a terminal the last lines of its screen, read by following every shell the machine lists with `session.attach` while the canvas shows (`CanvasTerminalPreviews`). A chat's last message would need its thread attached, so a card does not show it.
- Minimap in the canvas's menu turns on a map of every node in the corner, off by default as on the desktop and kept per phone. A tap looks at that spot and a drag of the frame pans.
- A launch whose command names a simulator or device the machine has offers Show device, read from the command as the desktop's `device-target.ts` reads it (`LaunchDevice`).
- The plus of a canvas opens Add with a tile per kind; the node lands in the middle of what the canvas shows, selected. Show as a list in the canvas's menu lists its nodes per group, for VoiceOver and a full canvas.
- A terminal is black in light mode as well, its page and bar included, since programs pick their colors for that. It opens at the cursor when the machine has more rows than fit. Its menu renames it, copies its output, reloads its screen, clears it, restarts its command once the shell ended, hides the key bar and ends it while the view stays.
- A drawing lets only the Pencil draw once a Pencil touched the page, or with Only Draw with Apple Pencil on. Tool options are per phone.
- Change with an agent on a diagram sends the question to a chat with `chat.send`, naming the `view_diagram` tool and the file (`DiagramAgentPrompt`).
- A device view reads `device.list` again on `device.changed` (`device.watch`); on a machine from before it, it polls every two seconds while it waits and every five while it shows. A booted simulator streams `device.frame` events in JPEG. A phone or Android emulator streams video, which the machine refuses for this format, so the page says it shows on the computer only.
- A device's tools sheet shows each tool the device announces (`DeviceTools`). Capture and clipboard also need `device.capture` and `device.clipboard` on the machine. Erase asks first; a phone is never erased.
- With a hardware keyboard, a device that announces `keyboard` takes the keys (`DeviceKeyView`). ⌘V pastes this phone's clipboard into the device; other ⌘ chords stay the app's.

## Splash screen

A plain cold start plays the splash screen (`App/Splash`) in a window of its own over the first scene, while the app starts behind it. `SplashTimeline` holds its moments, `SplashScreen.plays` which starts play it: one from a notification, widget, Live Activity, quick action, intent or link goes straight to what it opens. The word lands on the view with `SplashLanding`, the wordmark of Home, and fades out in the middle where the app shows none. It leaves once it is lit, whether a machine answered or not, and waits only until the stored account is read, since that decides which page there is. So a page says itself that it is still connecting, never that there is nothing before the address book answered. The phone keeps the machines of the account (`MachineListCache`), so the projects of an earlier start show and the links open before the address book answers. Its answer replaces them, and only that answer sets `machinesLoaded`. The launch screen is the same ground without the word (`SplashGround`).

## First run and settings

Onboarding (`App/Onboarding`) is Welcome, Add a machine and notifications. A machine puts itself on the account, so Add a machine only explains. The notification step follows only a sign-in from the welcome and is remembered as `ruimte.ios.onboarding.notifications`.

- A new chat can name an account before it starts. Automatic follows the existing project and machine defaults. The account list marks project restrictions and known unavailable accounts; a named original CLI account remains explicit after reordering.
- Provider accounts are only read here. A machine lists its accounts as rows. A CLI's page shows its accounts in the order Automatic picks them, and an account's page shows whether it is signed in, its limits and a link to its usage. Adding, renaming, coloring, turning on or off, signing in and removing accounts stay in Ruimte on the machine, so the app sends no `accounts.create`, `accounts.save`, `accounts.refresh`, `accounts.reorder` or `session.login`. Picking the account a chat or project uses (Chat with, Allowed accounts) is not managing one and stays.
- A machine's access sheet starts with Connected now: `client.list`, again on `client.changed` (`client.watch`, renewed after every reconnect), with the desktop's labels, icons and grouping (`MachineClientsSection`). The app tells a machine its version, system and device in `endpoint.info` (`ClientIdentity`).
- Settings holds what counts for this device: App, Chats and Support. What belongs to one machine, its agents, accounts and switches, is under Agents on that machine's page. New chats (`NewChatsPage`) has the permissions and the model per CLI for every chat the phone starts, listing each CLI that at least one machine has.
- Connection diagnostics (`ConnectionScreen`) tests one machine at a time over a link of its own and closes it with the page. Signed out, it only links to Account, which has the sign-in options.
- Machine switches under Agents go through `endpoint.setIdentity`, which sends an unchosen name as null. Computer Use only shows its state.
- A chat draws an agent's work in a Mac app as one card (`ChatComputerCard`), and asks there whether the agent may use the app. While the card is in sight, `ComputerWindow` plays the window as live H.264 (`computer.watch`), decoded once in `ComputerVideo.swift` and drawn by the card and the page over it. On a machine without video, or when decoding fails, it asks `computer.frame` for pictures, about three a second. The card shows the whole window at every width, and a tap opens it over the screen. Taking over the window stays on the Mac.
- Delete account follows App Store guideline 5.1.1(v). The person types the account's name from `GET /v1/account` (`DELETE` without one), compared as `confirmsAccountDeletion` in `packages/pulsar` does. An account with an Apple identity gets a fresh Sign in with Apple authorization right before `DELETE /v1/account`, sent as `appleAuthorizationCode` so the address book revokes first. A refusal deletes nothing.

## AI conversations

History loads in pages of 60 items, the earlier page once the reader is within one and a half screens of the top. The daemon fills a page up to 512 KiB, and a larger item travels alone without truncation.

A reconnect offers the last applied `seq` as `since`. When the machine's log no longer holds those events, an event is unreadable or a `seq` is skipped, the whole thread reloads. Events count only after the attach on this link was answered.

A design view or node shows its chat and the pages of its folder one at a time. A page opens in the sandbox a visual runs in, with the files of its folder inlined. A machine that answers `design.page` builds it and hands it out over `bytes.read`. For an older one the app inlines it as the desktop does (`DesignFiles.standalonePage`, held to the desktop's output by `Tests/Fixtures/designs.json`), until the oldest machine it talks to answers `design.page`. The scripts that frame pages and show the files a script names while it runs are the desktop's own text (`DesignScripts.swift`, generated by `Scripts/generate-design.ts`); the page, which has no window above it, asks the app through `window.ruimteHost`, and only its main frame is answered. Comments, drawing, tweaks and export stay on the desktop.

`@` offers files and `#` the project's views, as `ChatReferables` mirrors the desktop's `referables.ts`. `references` is sent only to a machine with `viewReferences` in `endpoint.info`. `Tests/Fixtures/view-references.json` holds iPhone, desktop and daemon to one payload.

A rule the phone keeps a Swift copy of is held to `Tests/Fixtures/ports.json`, which `packages/contracts/scripts/generate-port-fixtures.ts` writes by calling the TypeScript rule on every case (`PortFixtureTests`): node titles, slugs, a launch's folder and gaps, the hidden characters of a command, a group's frame, the lines a link draws, a session's status and which views the sidebar lists. A new port adds its cases there. Signature prefixes come from the generated `SigningPurposes`, and every kind in `wire.json` must be built by the app or listed as the machines' own.

The field is empty as soon as a message is sent, and the draft on disk keeps the message until the machine took it (`leaving` in `ChatDraftRecord`). A refused message comes back above what was typed since. So does one whose acknowledgement got lost, and the person is asked to check the conversation before retrying.

Agents read PNG, JPEG, GIF and WebP. A photo from the library, the camera, a paste or a drop, and a HEIC from Files, is attached as a JPEG of at most 2048 pixels on its long side (`MessagePhoto`). A PNG that fits in the message, a GIF and a JPEG or WebP within that size stay as they are. Any other file from Files goes untouched.

What a person filled in on a request's card is kept per chat and request while the app runs (`ChatPromptDrafts`), until the chat no longer lists that request.

A draft follows the person to their other devices (`DraftSync`, one per machine, by the rules of the desktop's `draft-sync.ts`). The copy on this iPhone stays the source while the link is down: the saved draft holds the version of the machine it was last the same as (`base` in `ChatDraftRecord`), and what differs from it is still to be sent. A change leaves once the typing pauses for a second, and at once when the draft was sent or emptied or the app leaves the screen. A chat typed in while offline is remembered by id and leaves on the next link, also when nobody opens it. A draft from another device replaces the one here only when nothing changed here. Otherwise the person picks in `DraftNotice`. Files stay on the device they were attached on. What a draft says is never logged, counted or reported.

Edit on a queued message changes it where it stands (`chat.editQueued`), on a machine that answers it: the composer holds the message until Save or Cancel, and what it held before waits in the saved draft and comes back after either. A message that went out meanwhile comes back above the draft as Already sent. An older machine takes the message out of the queue into the draft.

In the composer Return goes on with a list and leaves it from an empty item (`ChatDraftKeys`, after `keys.ts` in ADE CORE). The same file decides how the next word starts, since UIKit capitalizes by sentences alone. The add menu puts a prompt on a shelf shared by every chat on the device (`ChatStash`) and brings back an earlier one of the chat (`ChatEarlierPrompts`). Reply per point in a reply's menu adds its points as questions, and the first send with an open one waits for a second. A prompt the CLI suggests shows above an empty field while the machine has that setting on. With a hardware keyboard the arrows walk earlier prompts, Tab takes the suggestion or indents code, ⌘S stashes and ⌥⌘Return sends the other way during a turn.

Messages wake a chat at most 30 times an hour. A message held back by that limit says so under its bubble and offers Deliver now, as on the desktop. Deliver now sends a prompt of the person's own with `chat.send`, and that turn reads the waiting messages. A refusal shows under the button.

A machine without a request the app uses (forks, bookmarks, snoozes, plans) says it needs an update.

The usage page reads plan snapshots when shown. Read limits again explicitly asks the selected machine to read eligible accounts, including idle ones; it is separate from Scan again for transcript totals. Per-account provenance names the last row update or turn event, with a warning past ten minutes and last-known values beside a failed read. Small machine-clock skew is tolerated; unknown or implausible times make no freshness claim. Widgets keep their existing snapshot behavior. This adds no periodic probe and does not change the machine's recent-account policy.

## Build locally

From the repository root, with Xcode 27, XcodeGen and Bun installed:

```sh
bun install --frozen-lockfile
bun run --cwd packages/contracts generate:swift
xcodebuild -downloadComponent MetalToolchain
apps/ios/WatchRtc/build.sh   # Voice on the watch; needs Rust, and the app builds without it
xcodegen generate --spec apps/ios/project.yml
open apps/ios/Ruimte.xcodeproj
```

Set `DEVELOPMENT_TEAM = YOUR_TEAM_ID` in `apps/ios/Signing.xcconfig` (ignored by git, optional for simulator builds and CI) to keep your team across regeneration. The bundle ID is `app.ruimte.mobile`, the extensions `app.ruimte.mobile.notifications`, `app.ruimte.mobile.activity` and `app.ruimte.mobile.share`, the watch app `app.ruimte.mobile.watchkitapp`, with automatic signing. Regenerate from `project.yml` when adding files or dependencies, and commit the generated project and resolved packages without user state or build products.

Pins: SwiftTerm 1.99.6, Highlightr 2.3.0, Sentry 9.38.0, WebRTC 159.0.0, LiveKit's WebRTC 150.7871.10, and [LucideSwift](https://github.com/ajaxjiang96/lucide-swift) 0.9.52 with upstream icons 1.96.0 (notices in `App/Design/Lucide-LICENSE.txt`). SwiftTerm's shaders need the Metal Toolchain. Before a command-line device build, review and trust `SwiftTermBuildInfoPlugin` in Xcode for the pinned SwiftTerm revision. It generates build metadata and the terminal capability table.

For simulator builds, use `apps/ios/ci_scripts/simulator-build.sh` in place of `xcodebuild`. It reads `ci_scripts/plugins.json` in a temporary profile, leaving local trust settings alone. Xcode Cloud uses the same list. When updating SwiftTerm, review the plugin and its generator before replacing the fingerprint with the new revision from `Package.resolved`.

A ```` ```mermaid ```` fence is laid out by Pele at the version `@adecore/agents-react` pins, copied by `Scripts/generate-mermaid.ts` to `App/Resources/pele.js` with its notice. It runs in one web view in its own content world, and each diagram shows as an image.

```sh
xcodebuild -project apps/ios/Ruimte.xcodeproj -scheme Ruimte -configuration Debug \
    -destination 'generic/platform=iOS' -derivedDataPath /tmp/ruimte-ios-xcode \
    -allowProvisioningUpdates build
xcrun devicectl device install app --device <udid> \
    /tmp/ruimte-ios-xcode/Build/Products/Debug-iphoneos/Ruimte.app
swift test --package-path apps/ios/Packages/RuimtePulsar --scratch-path /tmp/ruimte-ios-pulsar-build
swift test --package-path apps/ios/Packages/RuimteShared --scratch-path /tmp/ruimte-ios-shared-build
swift test --package-path apps/ios/Packages/RuimteTransport --scratch-path /tmp/ruimte-ios-transport-build
swift test --package-path apps/ios/Packages/RuimteWatchLink --scratch-path /tmp/ruimte-ios-watch-link-build
bun run check
```

The `RuimteDeviceChecks` scheme runs `RuimteUITests`. Debug and Release share a bundle ID, so one replaces the other on the device. Release sets `PUSH_ENVIRONMENT: production` while a local development profile grants `aps-environment: development`, so test notifications on a Debug build.

## Intelligent UI

`RuimteIntelligentUI` bundles the shared bounded interpreter for JavaScriptCore. Model text is never executable source. `UiBlockModel` reads live queries only while a block is visible and connected, at most once per ten seconds.

`bun run --cwd packages/contracts generate:swift` regenerates the interpreter and parity fixtures, which `bun run check` verifies. `IntelligentUIPresentationTests` holds the port to the desktop's results. Run `swift test --package-path apps/ios/Packages/RuimteIntelligentUI`.

## Languages

English and Dutch, following the device; English is the source and fallback. Each target has its own String Catalog (`Localizable.xcstrings`, and `InfoPlist.xcstrings` for permission prompts and display names). Package strings pass `bundle: .module`. A sentence that travels as a `String` (a model's title, an error, a label for `MobileRow` or `Button(_:lucideIcon:)`) goes through `String(localized:)`. A count is one key with plural variations. Names, paths, git refs, wire values, model and CLI names and machine output stay as they are. The Dutch follows `apps/client/src/i18n/README.md`. `LocalizationTests` fails on a missing Dutch key or a changed placeholder.

## Voice

The machine runs Voice (`voice.start`, `voice.stop`, `voice.confirm`, events `voice.status` and `voice.activity`, in `packages/contracts/src/voice.ts`). It mints the GPT-Live session with its own OpenAI key and runs every tool. The phone carries only microphone, reply and captions, over its own WebRTC peer to OpenAI in `RuimteVoice` (`VoiceMediaPeer`), and ignores function calls on its `oai-events` channel. `RuimteTransport` carries no audio.

- The mic shows only where the machine answers `voice.start` and `voice.keyStatus` says it holds a key. The mic and ⌘⇧M open `VoicePanel`.
- One session per app process, owned by the scene that started it (`VoiceCoordinator`).
- `AudioSessionController` holds the one audio session, configured as `LKRTCAudioSessionConfiguration.setWebRTC` expects. Anything that sets another category ends Voice.
- Voice continues in the background and on a locked screen (the `audio` background mode, `VoiceCoordinator.linkScene`). A call, another app taking the audio, or a dropped link ends Voice; what it started on the machine goes on.
- The waveform is held to the desktop's math by fixtures (`VoiceWaveformBands`, `VoiceWaveformMeter`). Only the newest 256 samples per side stay in memory (`VoiceSampleWindow`); nothing is kept or logged.
- The Live Activity (`VoiceLiveActivities`) is local only, without push. Its Mute and Stop are `LiveActivityIntent`s in `Shared/VoiceLive`.
- Language, voice and reply speed (`speechEagerness`) are the machine's (`voice.preferences`, `voice.setPreferences`). The phone keeps no copy, and hides reply speed when a machine's stored preferences lack it.
- Every build declares `NSMicrophoneUsageDescription` (in `project.yml`, worded in `InfoPlist.xcstrings`), so the App Store privacy label lists audio shared with OpenAI. `MicrophoneDeclarationTests` holds it.

Run `swift test --package-path apps/ios/Packages/RuimteVoice`.

## Native Apple sign-in

The system authorization sheet, with no browser callback and no web fallback. The app gets a one-time nonce from Pulsar, sends back Apple's identity token and code, and exchanges the returned login code with PKCE and the device key. See `apps/pulsar-worker/README.md` for the Apple configuration.

## How the connection is built

- `RuimtePulsar` owns the device key, Keychain store, PKCE, address-book API and session rotation. Every scene shares one `SessionVault` and ed25519 key. Keychain items use `AfterFirstUnlockThisDeviceOnly` without synchronization. Access tokens stay in memory.
- `RuimteShared` holds what the app and the widget extension both draw: the colors, `Format`, the usage rows and sections, and the widget, Live Activity and share stores that carry data through the app group. It builds on `RuimtePulsar`, never the other way, and the Notification Service extension links both.
- `RuimteTransport` shares each broker socket by URL and public key. It sends the ICE request immediately after the proof on the same socket, waits for both replies before gathering, and refreshes expired credentials. Another network path closes the idle sockets, retires the ones in use, and brings back the doors on the local network that were skipped. One held connection per machine serves all scenes. The last release leaves a 30-second grace period; background closes links after the time under "Constraints", along with the idle broker sockets, which iOS would cut, and foreground reconnects those still held. Liveness reads libwebrtc transport packets, not ping replies.
- ICE prefers a direct route, with TURN as fallback. Relay-only exists only in Connection diagnostics, on its own link (`diagnostic:<machine id>`).
- An attempt tries the machine's local door (`LanDoor.swift`, `Signaling.swift`) at every `lan` address from `endpoint.info` and `endpoint.changed`. The app sends a fresh nonce and says nothing about itself until the machine signed it with the pinned key (`pulsar-lan-door-v1`). On cellular the broker starts alongside the doors. On other networks it joins when no door is ready within 150 ms, over a socket it opened meanwhile without signing in, or at once when every door failed (also with Local Network permission refused). A door attempt gets STUN and no TURN. A door win that fails before its channel opens skips the local network for five minutes.
- A machine first admits the device with an account statement. After the pinned handshake the app keeps that pairing, bound to the machine ID and both public keys. A revoked pairing stays a refusal; the app never regains access through another statement. The statement goes into the offer as the address book answered it, and its v2 fields stay out of the signed signal bytes.
- `stasel/WebRTC` is pinned to `159.0.0`, commit `bd2581ba9b7303ce058fc29bf8b387736991a930`, in `RuimteTransport`. The machine link carries no audio or video and declares no microphone, camera or background audio.
- `RuimteVoice` uses LiveKit's WebRTC (`livekit/webrtc-xcframework`, MIT, `150.7871.10`, commit `0aeab84526aa1ab982ecf67378a3b4ef967b8fbe`), the only build that hands an app the samples of both sides with Apple's voice processing on. Its `LK` prefix lets both frameworks ship side by side.
- `packages/contracts/scripts/generate-swift.ts` generates the daemon API, schemas, constants, fixtures and closed vocabularies as Swift enums. `AgentKind`, `RuntimeMode`, `AgentStatus` and icon names are open on the wire (`x-open-enum`). The schemas of a notification go in `push-schemas.json` and nowhere else, so the notification extension never reads the 3 MB of `schemas.json`.
- A chat item, union member, list element or status word of a newer machine never empties a page: the app shows "Update Ruimte to see this." in its place (a request among them is answered only on the machine), leaves out a listed chat, project or task it cannot read, and reads a newer word as `unknown`, following the stamps `x-open-union`, `x-lossy-items` and `x-open-values`. It also leaves out a sub-agent, workflow or visual of `chat.attach` and a request of a session's agent it cannot read, as the desktop does; `packages/contracts/src/tolerance.ts` stamps those lists for both.
- `MachineClient` times out reads only, since a mutation ends when the link closes.

The web authentication callback is exactly `ruimte://pulsar/callback`, checked with the pending state before the exchange. `/v1/providers` decides which sign-in options show.

## Constraints

- One ed25519 key serves the account session and machine access; there is no second key as in the desktop app.
- Once every scene is in the background, connections stay open for 20 seconds in an ordinary background task, so a glance at another app reconnects nothing. Then they close, unless Voice runs. No VoIP or other workaround keeps them longer.
- `NWPathMonitor` reports path changes only, not libwebrtc's own sockets.
- Push alerts use AES-256-GCM because Bun offers no ChaCha20-Poly1305 through `node:crypto`.
- Simulator Keychain tests need local signing. Unsigned, the Keychain answers -34018 and they skip.
- CryptoKit's ed25519 signatures differ per call, so fixtures compare message bytes and verify signatures.

## Notifications and Live Activities

A push sounds as the desktop's packs do: the nine generated packs ship in the app (`App/Resources/Sounds`, copied by `Scripts/generate-sounds.ts`), and the notification extension plays the pack of the node's project, else this phone's, with the motif of the event (`NotificationSounds`). The app records which project each node stands in, since a push names only its node. A pack of a person's own keeps its files in the app group's `Library/Sounds` and stays on this phone.

Notifications are opt-in. The phone picks the kinds (needs you, turn finished, process misbehaves) and per project All, Needs you only or Off (`NotificationPreferences`), and hands them to every machine with `push.subscribe`. Quiet hours (days, a start and an end on this phone's clock) ride along as `quietHours` while they are on; a machine that answers `push.preferences` without them needs an update, and the page says so. The daemon decides what to send (`apps/server/README.md#push-notifications`); the address book relays (`apps/pulsar-worker/APNS.md`).

Alert content uses ephemeral X25519, HKDF-SHA256 and AES-256-GCM, with routing fields as additional authenticated data and the whole envelope signed with ed25519. The notification extension verifies the pinned machine key, device handle and validity window, then claims the message ID under a shared lock before it shows plaintext. A background answer is claimed once, and an approval is checked against fresh machine state. The notification counts as seen only once the answer landed. One that did not land, or a request that expired or was already answered, posts a local notification that says so and opens the chat (`NotificationAnswerDelivery`).

A finished turn of a chat takes a reply, sent with `chat.send` under a `requestId` made from the push, so a machine that knows the field takes a repeat once. A reply that did not go out waits in the chat's draft. In both approval categories Deny comes before Allow and is not marked destructive. An Apple Watch leaves out Open in Ruimte, and Double Tap there runs the first action that is not destructive, so the gesture denies and never allows. Responses that arrive before the account is restored wait in a queue.

A Live Activity is one overview per machine, counting working agents and those that need you, and ends when neither remains. It then says that the work is finished, or how many agents failed in that round (`failedCount`). Review on a row opens the terminal or chat and grants no permission. Machine names, phases, counts and timing are plaintext on purpose; alerts and read receipts stay encrypted. iPad Live Activities are out of scope.

## The Apple Watch app

`RuimteWatch` (`Watch`) is a companion that works only through the iPhone, since watchOS gives an app no WebRTC, and no sockets outside a call. It is embedded in the iPhone app. `Packages/RuimteWatchLink` holds what both sides share: `RuimteWatchLink` the messages, `RuimteWatchModel` the state of the watch and the hold of one second. Neither knows a machine or the wire. `App/WatchRelay` is the iPhone's end.

The iPhone leaves the state of Home as the application context while the app is on screen, and an empty one after a sign-out. A command goes with `sendMessageData`, which starts the iPhone app in the background. The relay links for that command alone, since a machine sends no push to a client with an open link. A read of every machine leaves the state after each one that answers, so a machine out of reach holds up no other.

The watch reads when the wrist comes up and when a notification arrives while its app is open (`WatchNotifications`). It never polls, since every read is a link that holds back pushes.

Rules of the relay (`WatchDesk`):

- It knows six commands: `now`, `approve`, `answer`, `send`, `chat` and `show`. Nothing is passed through, and `show` only leads to a place on the iPhone. "Always allow" does not exist.
- It reads the request again before a decision and refuses one that changed, was answered or is older than 20 seconds. The watch echoes the `revision` it showed.
- Every write has an id. `WatchLedger` keeps its outcome for an hour, also over a restart, so a repeat does nothing twice.
- Only a command or change the watch holds whole can be allowed. Anything else can be denied, or shown on the iPhone.
- It answers chats alone. A terminal only says that it needs you, and a card (merge, secret, launch, tunnel or project) only what it asks, in the line the widget and the push use (`WaitingAsk.line`). Both are answered elsewhere.
- `chat` reads the last question and the last answer of one chat when its page opens, and marks the chat as seen. `WatchProse` keeps the prose and leaves out code, tables and pictures. The watch never stores it.

An answer without an outcome is never sent again: the watch reads first and asks what became of it. An answer given out of reach is not queued. Double Tap opens and sends, and never allows.

To measure, run a Debug build on both devices, give an answer, and open Watch timings in the iPhone's Settings. Each command shows when it started, when the link was up, when the machine answered and its outcome. It holds no content of a request. `RUIMTE_WATCH_SAMPLE` opens a Debug build on a sample state (`WatchSample`).

### Voice on the watch

The watch shows a Voice button once a machine says that it holds a key and keeps a session going without a link (`WatchMachine.voice`, `voice.keyStatus`).

- watchOS opens a socket to an app only during a call, so a conversation is a CallKit call with the system's call screen (`VoiceCall`). The audio goes straight from the watch to OpenAI (`VoicePeer`).
- The iPhone only starts and stops the session on the machine (`WatchVoiceRelay`), with `outlivesLink`, so it may lock meanwhile. Right after a call it is out of reach for a while: the watch waits for it, and also leaves the stop with the system, which delivers it later. A session whose stop never arrives ends after the machine's 30 minutes.
- `WatchRtc` is the WebRTC peer, in Rust on [str0m](https://github.com/algesten/str0m), since no WebRTC framework is built for watchOS. `WatchRtc/build.sh` builds it for a device and the simulator and leaves `target/Voice.xcconfig`, which `Configuration/Watch.xcconfig` reads and which sets `VOICE_RTC`. A checkout that never ran it builds the watch app without Voice. Xcode Cloud and CI run it, so a shipping app always has it.
- A change to its dependencies changes `App/Resources/watch-rtc-licenses.txt`, the notices of every crate it links.
- In a Debug build `Documents/voice-call.txt` on the watch keeps counts, states and times of the last calls, never audio or words.

## Xcode Cloud and TestFlight

The app is an Xcode Cloud product built from the committed project and `Ruimte.xcodeproj/xcshareddata/xcodecloud/manifest.json`. Workflows are edited through the App Store Connect API.

- `Release` starts on every `v*` tag and archives for TestFlight and the App Store. `ci_scripts/ci_post_clone.sh` sets `MARKETING_VERSION` from the tag, a beta's without its suffix (`v0.30.0-beta.7` builds as `0.30.0`), and `CURRENT_PROJECT_VERSION` from `CI_BUILD_NUMBER`, generates the project and installs the Metal component. Both versions live in the spec because `agvtool` fails on a test target with `GENERATE_INFOPLIST_FILE = YES`.

`Release` is the only workflow. GitHub CI (`.github/workflows/native.yml`) tests the Swift packages and builds the app for the simulator on every change under `apps/ios`, so a contract change that breaks the app fails before a tag. It does not run the app's own tests, which take long on those runners, and it skips the app in a release's full run; run the tests in a simulator with `xcodebuild test` when a change calls for it.

Onboarding refuses a project whose Swift packages live in repositories the team cannot grant access to. The product was made from a generated project without packages, then the real project was generated again; repeat that if it ever has to be made anew.

The privacy manifest covers local preferences, the shared notification store and elapsed connection timing. Review the archive's SDK privacy report and the App Store privacy answers before distribution. Apple references: [custom build scripts](https://developer.apple.com/documentation/xcode/writing-custom-build-scripts), [first workflow](https://developer.apple.com/documentation/xcode/configuring-your-first-xcode-cloud-workflow), [required-reason API declarations](https://developer.apple.com/documentation/technotes/tn3183-adding-required-reason-api-entries-to-your-privacy-manifest).

## Crash reports

A shipping build (Release on a device) always reports crashes, errors and the metrics below, and nothing else (`App/Telemetry`). Debug, the simulator, tests and previews send nothing. A report goes out for:

- a native crash, a main-thread hang of two seconds or more while the app is not in the background, or a watchdog termination
- a link that drops while open and is not back within 30 seconds
- a read without an answer in time, once the app was active for that long, since a suspended app reads no answer
- a machine refused at the protocol check
- a chat in sight that shows it waits on a person for five seconds without the card to answer it, once per chat a run, with counts and yes or no only; the same once more for a chat it opened whose row says it waits on the person, with whether that chat is followed, how its attach went, its status word and its pending count

The SDK's install id (`did`) is dropped at ingest because "Count users" is off for the app in Observatory. No tracing, profiling, logs, replay, screenshot or view hierarchy. The only breadcrumbs are the fixed words in `CrashReports.breadcrumbs`.

Every report is rebuilt as the desktop's (`packages/telemetry`): frames without source lines or variables, the error type and its message's first line, fixed tags and the `os`, `device` (model and architecture) and `runtime` contexts. Every string loses the app container, the names of the account, machines and projects with their folders, anything like a token, password or key, e-mail and IP addresses, URL paths, SQL, other paths and quoted text. The same error goes out once a day at most (`ruimte.telemetry.sent`). The release is `ruimte-ios@<version>+<build>`.

Reports go to Observatory (`ingest.bmnw.nl`). `ci_scripts/ci_post_xcodebuild.sh` uploads the dSYMs when the workflow has an `OBSERVATORY_UPLOAD_TOKEN` secret and never fails the build.

The same builds send the desktop client's four metrics with its names, units and attributes (`apps/client/src/telemetry/metrics.ts`):

- `link.connect`: milliseconds, `path` of `lan`, `direct` or `turn`, `outcome` of `ok` or `failed`
- `link.reconnect`: a count, `reason` of `dropped`, `failed`, `refused`, `timeout` or `switch`
- `request.duration`: milliseconds, `path` of the link, reads only and never `bytes.read`
- `workspace.load`: milliseconds from opening a project to the first frame of its page

`AppMetrics` aggregates for a quarter of an hour, as `MetricWindow` in `packages/telemetry` does, and keeps only the attributes in `AppMetrics.attributes`, so the SDK's `user.id` never goes along.

## Usage statistics

A shipping build counts a few things per UTC day and sends each finished day once to Observatory's iOS usage ingest, in the daemon's batch shape (`App/Telemetry`), with `launcher` `ios` and `platform` `ios` or `ipados`. It counts only what a machine cannot see: screens shown (`screens.now`, `projects`, `routines`, `machines`, `search`, `project`, `canvas`, `chat`, `terminal`, `machine`, `voice`, `settings`; a repeat counts once) and actions (`actions.messageSent`, `approvalAnswered`, `questionAnswered`, `chatStarted`, `attachmentAdded`). `UsageCounter` is the whole list. No day carries an id, name, path or text.

It follows the machines' `usageStats` switch (`endpoint.info`, `endpoint.changed`). The phone counts only after hearing from a machine of the account, and only while every machine it heard from has the switch on. One that says off stops counting and deletes unsent days. A machine that leaves the account loses its say. Days and switches live in `usage/stats.json` under Application Support, written at most once a minute and on backgrounding. The app sends at launch and on foreground, at most once an hour, up to seven days a batch and none older than eight days. A 400 drops a batch; any other failure keeps it.
