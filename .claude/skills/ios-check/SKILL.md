---
name: ios-check
description: Check work on the iPhone app in a simulator before calling it done. Builds the app of this checkout, opens it signed in on a machine of its own with `bun run dev:phone`, and looks at the result with a screenshot. Use after any change a person sees or does in apps/ios, after a change to what a machine sends to a phone (pushes, approvals, chat events), and when asked to test, check or run the iPhone app. Says what a simulator can show and what needs a real iPhone or Watch.
---

# iOS check

Work on the iPhone app is done once you saw it work in the simulator, with a screenshot. It needs nobody's account and nobody's phone.

## Rules

- Use only the simulator named "Ruimte Dev". Bas's other simulators and phones are his.
- The rig is a machine of its own (`~/.ruimte-dev-phone`, port 4311) with one project, "Phone rig". Anything in that project may change or go; agents share it, so make a chat or view of your own rather than work in somebody else's.
- Never open the Simulator app: it comes in front of the person's work, and Xcode's DeviceHub blocks input. Everything goes through the `device_*` tools or `simctl`.
- A chat there runs on the CLIs of this Mac and counts on the person's plan. Keep prompts short and pick a small model.

## Steps

1. **Start or update.** `launch_list`, and start "iPhone dev" with `launch_control` when it does not run; without that launch, run `bun run dev:phone` in the background. While it runs, `bun run dev:phone` once more builds the app again, opens it and ends. The first build takes minutes, a next one well under one.
2. **Wait for `ready`** in its output (`launch_read`). The app of the run before still answers until then, and closes under you. A failed build prints its errors and names the log.
3. **Check.** `device_list` gives the simulator's id. Bring about the state your change is for, read the screen with `device_state`, tap an element by its number with `device_input`, and look at the picture with `device_shot`. The app opens where it was left, so a page you expect may be one step back.
4. **A change on the machine** needs no new build: it restarts by itself when a file under `apps/server` or a package it uses changes, and the app reconnects.
5. **Report.** Say what you saw, with the screenshot, and list what needs a real device. Stop the launch if you started it.

## Pushes

- They are off in a new simulator. Turn them on once under Settings, Notifications and sounds, and allow them. A finished turn only sends one with that kind turned on there.
- A push arrives only while the app is closed or in the background (`device_input` with the home button). The rig writes the title, text and buttons that the notification extension would.
- One without an agent, so without tokens: `RUIMTE_HOME=~/.ruimte-dev-phone/home bun --conditions=source apps/server/src/main.ts notify --port 4311 --node <chat id> "text"`. The ids are the file names in `~/.ruimte-dev-phone/home/chats`.
- Every push is also a file in `~/.ruimte-dev-phone/pushes`, Live Activities and silent pushes included, which `simctl` cannot deliver.
- While a file named `offline` stands in `~/.ruimte-dev-phone`, every push fails, to see the machine try again.

## Only on a real device

The drawn Live Activity, the notification extension, how Apple merges pushes with one collapse id, the camera, haptics, Voice over a real network, and tapping on a Watch. Put these on the list for Bas.
