# TikTok LIVE Studio 1.41.2: map for the Access for TikTok NVDA add-on

Written 7 December 2026. It describes LIVE Studio 1.41.2 as NVDA sees it. The NVDA dumps it mentions (the main window idle at 20:06, the chat panel at 18:23) stay on the computer that made them, in `dumps/`. They are never committed, because they hold the streamer's own account, title and chat.

Companion file: `labels.json` (names for 74 unnamed controls, plus 23 role fixes for controls that have text but no usable role).

Marks used below:
- **[danger]**: goes LIVE, ends, shares, invites, sends, spends, deletes, or changes what viewers see or hear. The add-on should confirm first.
- **[safe]**: opens a panel, reads something, or changes only the local view.
- **(inferred)**: worked out, not seen directly in a dump or through NVDA.
- "Label" in quotes is the exact English text LIVE Studio shows.

## 1. How to find things

NVDA sees each element's role, name, states, and the IA2 attributes `tag`, `class`, `id` and `xml-roles`. It does not see `data-*` attributes (`data-testid`, `data-index`), tooltips, or `aria-*` values other than what Chromium maps to states.

- **Hashed classes.** CSS-module classes are `prefix-HASH`, where HASH is exactly 6 characters from `[A-Za-z0-9_]`. No hash seen so far contains a dash. Match a token with `^prefix-[A-Za-z0-9_]{6}$` and compare the whole prefix, so `live-btn` does not match `live-btn-duration-XS20Vy` or `live-btn-dropdown-vLubHi`. The same component can carry different hashes in different windows (the docked and the floating chat headers), so never store hashes.
- **Vendor classes** start with `tt-live-` and have no hash: `tt-live-ButtonV4`, `tt-live-btnv2` (older ButtonV2), `tt-live-tooltipV2`, `tt-live-TabsV4`, `tt-live-TabItemV4`, `tt-live-SegmentedItemV4`, `tt-live-badge-v4`, `tt-live-switch-v4`, `tt-live-switch`, `tt-live-dropdown-option`, `tt-live-contentHeaderV4__corner__button`. Match them exactly; `tt-live-TabsV4` would look like a hash.
- **Plugin classes** (LIVE summary, poll tool, Gift Gallery) look like `_name_hash_line`, for example `_tool-item_86fhg_115`. Match the start `_tool-item_`.
- **Stable ids** in the main window: `root`, `wrapper`, `leftSlot`, `SourceSlot`, `toolsSlot`, `mainSlot`, `canvasSlot`, `operationBarSlot`, `operation-bar-layout`, `streaming-options`, `audio-sliders-group`, `rightSlot`, `liveDataSlot`, `liveChatSlot`, `live-chat`, `live-chat-msg-wrapper`, `comment-list`, `notification-root`, `ready-to-go-live-container`, `liveSetting`, `topic-container`, `pollnvote-select-modal`. Other windows: `new-setting-modal` and `setting-panel` (Settings), `edit-audio-modal-id`, `audio-mixer`, `audio-mixer-pro`, `addSourceContainer`, `live-share-modal`, `live-chat-msg-container` and `live-data-float` (floats), `hot-key-<ACTION>` rows.
- **Generic prefixes** (`button`, `title`, `wrapper`, `group`, `container`, `icon`, `item`, `menu`, `text`) repeat everywhere. Always pair them with an ancestor id or a specific ancestor prefix.
- **Pruned divs.** Chromium leaves some class-only divs out of NVDA's tree. In the dump, the operation-bar group divs, the window-control `menu` div and the source row's `source-item-content` div are missing, so their children look like children of the next ancestor up. Prefer "any ancestor" tests to "parent" tests.
- **Every window is titled "TikTok LIVE Studio".** Tell them apart by the ids inside (section 2).

## 2. Windows

Each LIVE Studio window is its own Chromium document. NVDA can read the document's address, which contains `html/<folder>/`; the folder names below tell the windows apart.

- **main** (`html/main`): the studio. Everything in section 3. Many popovers and dialogs render inside it: Notification center, account and support menus, view-mode dropdown, Scenes popover, scene and source menus, More menu, Audio mixer, effect popovers, LIVE settings panel, End and Pause dialogs, LIVE summary.
- **popup** (`html/popup`): the Settings window (`#setting-panel`, dialog `#new-setting-modal`), opened by the title-bar Settings button. Also hosts the poll windows (NewPoll, PollEducationV1, QuickGiftPollV1, CustomPollNVoteV1), the legacy Multi-guest window and ApplyOverlayTheme (Add or Change theme).
- **popupMulti** (`html/popupMulti`): Edit or Add microphone/audio (`#edit-audio-modal-id`), AudioMixerPro (`#audio-mixer-pro`), AudioFilterManager ("Audio effects"), AIAssistant (Studio Assistant), LivePerformance (performance panel), CoHost, MultiGuest (newer), LiveGoalMulti, InteractiveGameList, Playbook, GiftGallery, HotkeyInput (Set hotkey for a scene).
- **popupEntry** (`html/popupEntry`): Add Source (`#addSourceContainer`) and, inferred, each source type's settings.
- **modal** (`html/modal`): Share your LIVE (`#live-share-modal`) and the Add scene template picker.
- **liveChatFloat**: the popped-out LIVE chat (Detach in the chat header, or Ctrl+Alt+O).
- **liveDataFloat**: the popped-out LIVE performance module (Detach in that module).
- **liveEndFeedback**: the post-LIVE survey, opened from a rating button in the LIVE summary.
- **quickPoll**: Quick poll. **floatMulti**: Viewer Wishes. **inAppWebview**: Promote and LIVE Events (TikTok web pages). **previewNew** (inferred): Mobile preview. **projection** (inferred): Project LIVE view. **instantReplayGallery**: popped-out Recording gallery.
- **Native LynxWindow, not a Chromium document**: Fan Club and Play Together. Probably not readable by NVDA (inferred, untested).
- **The user's own web browser**: LIVE Center, and Help Center from Support & Feedback.
- Folders not mapped yet: audioEditor, customizedPoll, soundEffect, notification, contextMenu, multiGuestFloat, spEffectFloat, vibePanelFloat, vibeTriggerEditor, interactive-notice, anchorTask, driverUpgrade and others.

## 3. Main window

Layout from the 20:06 dump (window 1920 x 1089 at 150% scale, Mobile view, not LIVE). `header` (banner landmark, class `title-wrapper`) holds the h1 "TikTok LIVE Studio", the LIVE title button, the share button and `title-end`. Below it `#wrapper` holds `#leftSlot` (`#SourceSlot` on top, `#toolsSlot` below), `#mainSlot` (`#canvasSlot`, then `#operationBarSlot`) and `#rightSlot` (`#liveDataSlot` and `#liveChatSlot`). `#rightSlot` was empty in the 20:06 dump; at 18:23 it held the docked chat. Probably the chat was closed or popped out in Mobile view (not verified).

### 3.1 Title bar (`title-end`), left to right

1. "LIVE Center": named button, class `liveCenterEntry`. Opens LIVE Center in the user's web browser; some builds first ask "Open in browser" with "Open" / "Not now". [safe]
2. "Notification center": button `notice-container`, inside div `notice-wrapper`, inside a focusable div `tt-live-tooltipV2`. NVDA focus lands on the wrapper, whose name is only the badge number (for example "5"). The badge is div `tt-live-badge-v4` (unread count, "99+" above 99). The button gets `show-num` with unread items and `focus` while open. Opens the Notification center popover (3.9). [safe]
3. "Studio Assistant": button `button`, inside a span `wrapper` that carries aria-label "Studio Assistant". Opens popupMulti AIAssistant, or a waiting weekly report. Only when the feature is on. [safe]
4. "Support & Feedback": class-less button (first class-less button before the account button). Dropdown: "Help Center" (web link), "Feedback", "Driver update", "What's new". [safe]
5. "Settings": class-less button (second before the account button; main mode only; may sit in a red-dot Badge). Opens the Settings window on its Video page. [safe]
6. "Your account": class-less button with an `img` child, inside div `shrinkWrapper`. Menu: "Profile", language, "Policies", "LIVE access" (when it applies), "Discord", "Switch accounts" [danger], "Log out" [danger]. The button itself is [safe].
7. "Ready to update" (only after an update downloads): div `preUpdateWrapper`, not focusable; hover tooltip "Restart now". Leads to an app restart. [danger] (inferred)
8. Window controls: three class-less 72 px buttons after the account button: Minimize [safe], Maximize or Restore [safe] (only in main, guide and landing modes), Close [danger]. The app has no text for any of them. Close hides to the tray, or asks "Close LIVE Studio?" (checkbox "Save current window layout") and quits; while LIVE or recording it starts the exit flow.

Rule for the class-less buttons: before the account button, the first is Support & Feedback and the second is Settings. After it, the last is Close; with three, the order is Minimize, Maximize, Close.

### 3.2 Header centre

- LIVE title button, class `live-info-upgrade-text-view`: named with the title (for example "My first stream"), or "Add title" when empty, then " · <topic>" once a topic is set (U+00B7). A pen svg `live-info-upgrade-edit-icon` shows while the title or topic is empty (so no topic was set in the dump). Tooltip "Edit LIVE info". Opens the LIVE settings panel in edit mode, with "Save" in place of "Go LIVE". Opening is [safe]; Save while LIVE is [danger].
- "Share your LIVE": button `live-info-upgrade-share-button`, already named by aria-label. Opens the share panel in the modal window. Opening is [safe]; the actions inside are [danger].

### 3.3 Scenes and Sources panel (`#SourceSlot`)

- Header div `modeHeader` > div `modeTitle` with text "Mobile view" or "Studio view". Not focusable. Clicking the title opens the view-mode dropdown: "Studio view" ("Design scenes in full view."), "Mobile view" ("Go LIVE as on a phone."), "Director mode" ("Preview before scene switch.", a switch). Opening is [safe]. Changing the mode is [danger] (inferred: it changes the canvas layout; Mobile view rules out Dual layout). Clicking elsewhere on the header resizes the panel.
- Orientation tablist (`tt-live-TabsV4 tt-live-SegmentedV4`): three unnamed tabs `tt-live-SegmentedItemV4`, in order "Portrait", "Landscape", "Dual layout" (the last only when dual canvas is available). The selected state is exposed (Portrait in the dump). Changing it switches the stream's orientation and scene set, so [danger]. Disabled while LIVE, recording or running a playbook; the hover text is then "Screen orientation can’t be changed when you’re LIVE or recording." The Dual layout tab is always disabled in Mobile view ("Dual layout is not available in mobile view"). With Cast sources present it first asks "Switch scene?".
- Scene name, div `title` holding the scene name (dump: "Full-screen camera") and a chevron. Not focusable. Opens the Scenes popover. [safe]
- Scene options, button `sceneMoreActionButton` (no text in the app). Menu: "Rename", "Add theme" / "Change theme", "Duplicate scene", "Switch layout", "Delete scene" (blocked while LIVE or recording), "Unlock" (locked template scenes), "Project LIVE view", "Move to top", "Set hotkey". The button is [safe]; Delete scene, Switch layout and theme changes are [danger].
- Source rows: NVDA reads each as an unnamed grouping, class `source-item`, holding the source icon and the name text (dump: "Camera"). Click selects the source on the canvas; double-click opens its settings; right-click opens the source menu (3.9); drag reorders. Three buttons appear only while the mouse is over the row: "Settings" (`tt-live-btnv2`) [safe], "Hide" / "Show" (class-less) [danger], "Lock" / "Unlock" (class-less) [safe]. "Show" stays visible on a hidden source and "Unlock" on a locked one. In a locked template scene the row has no Hide button and always shows Lock/Unlock. There is no Remove button: use "Delete" in the right-click menu. A row in error gets `source-item-exception`.
- "Add source": named button `add-asset-button` at the bottom. Opens Add Source (section 6). Refused with a toast during co-host with guests or while the LIVE is paused. [safe]
- LIVE widget list (only while a LIVE sticker or board is active): `widgetListItemContainer` rows. "Hide from LIVE Studio" and "Show in LIVE Studio" change only the local view; "Delete" asks "Remove sticker?" and removes it for viewers [danger] (inferred).

### 3.4 Tools panel (`#toolsSlot`)

Header "Tools". Sections "Engage" and "Growth hub" (paragraph `tools-menu-title`), each a grid of div `tool-item` (or plugin `_tool-item_`) holding an svg and the text. They have no role and no tabindex, so the add-on must give them the button role and click their centre. `aria-disabled` marks unavailable items; a badge div holds a red dot or a count. In the dump the whole Growth hub section is off screen, so scroll it into view before clicking.

Opening any tool is [safe]; the actions inside are mostly [danger].

- Engage: "Co-host" (popupMulti CoHost), "Multi-guest" (popupMulti MultiGuest, or popup MultiGuest on older builds), "LIVE Goal" (popupMulti LiveGoalMulti), "Interactive Games" (popupMulti InteractiveGameList), "Viewer Wishes" (floatMulti ViewerWishes; the dump shows the gaming variant), "Play Together" (native window), "Poll & Gift vote" (by A/B group: popup NewPoll, popup PollEducationV1, or an inline menu `#pollnvote-select-modal` with "Quick poll" (quickPoll window), "Gift vote" (popup QuickGiftPollV1) and "Custom poll" (popup CustomPollNVoteV1)).
- Growth hub: "Fan Club" (native window), "Playbook" (popupMulti Playbook; running one switches scenes), "Gift Gallery" (popupMulti GiftGallery; its img is named "gift-gallery"), "LIVE Events" (inAppWebview), "Promote" (inAppWebview; buying a promotion spends money).
- Other tools appear only for some accounts: Member match, Member ranking, Group showdown, Highlight Hype, Guessing game, Goody Bag, Drops, partnership tools, incentive programs.

### 3.5 Canvas (`#canvasSlot`, Mobile view)

- The video preview is a `canvas`; NVDA cannot read it.
- Top strip: a prompt chip ("Run a speed test") in a focusable `tt-live-tooltipV2 prompts-popover`, and the game banner ("Go LIVE to share the prize").
- Phone-style preview with the host name, a "Gaming Ranking" tag, and a row of named buttons (class `item` + `itemPhase2`): "Co-host", "Multi-guest", "Enhance with effects, makeup, and more", the share button (named "Share your LIVE when you're ready to start." before LIVE and "Share your LIVE" during LIVE, a useful LIVE-state signal), and "Comment" (unavailable until LIVE; opens the mobile chat input). [safe] to open.
- Right of the preview: button `settingsMenuButton` = "Settings" (the mobile-view menu, not the Settings window): "Clear display" / "Show display" (local preview only) and "Open another chat" (reopens the LIVE chat panel). [safe]

### 3.6 Operation bar (`#operation-bar-layout` > `#streaming-options`)

What NVDA sees, in order (the group divs are pruned):

1. `tt-live-tooltipV2` wrapper > button `controller-button`: "Enhance with effects, makeup, and more". Opens the Enhance popover (effects, beauty, makeup). [safe] to open.
2. wrapper > button `effect-icon`: "Sound effects". Popover with Library and AI tabs; playing a sound is heard by viewers. [safe] to open.
3. button `ai-enhance-icon`: "AI optimize" (already named by aria-label). It does not change anything by itself: with no camera it asks "No camera added" ("Add camera" / Cancel); with one camera it opens that camera's settings with AI optimize (a dialog window); with several it opens a "Choose camera" dropdown. Opening is [safe]; applying changes inside is [danger].
4. wrapper > div `effect-icon-wrapper` (a div, not a button): "Dynamic effects". Opens the Dynamic effects (Vibe) popover. Needs a mouse click on the div. [safe] to open.
5. class-less button: "Mobile preview". Opens the mobile preview window. Not rendered in Dual layout, during co-host linking, or with a multi-guest layout. [safe]
6. class-less button: "Record". Starts or stops local recording. When it stops, a bubble says "Recording saved" with "See in folder". Viewers are not affected. [safe]
7. button `highlight-btn`: "Highlight", or "Instant replay" when instant replay is on. The label, the `operation-wrapper-with-replay` class on `#streaming-options` and the `replay-btn` button all follow the same setting. The 20:06 dump has the class, so there it is "Instant replay". Saves the last moments. LIVE only ("Wait at least 2 minutes to create highlights after you go LIVE"). Ctrl+H. [safe]
8. wrapper > button `replay-btn`: "Recording gallery". Ctrl+G. Inside it, "Show on LIVE" is [danger]. [safe] to open.
9. div `more-anchor` > class-less button: More (no text in the app). Menu: "Turn off LIVE preview and volume level display" / "Turn on ..." (local), "Mark up" (draws on the scene, [danger]), then every tool collapsed out of the bar. [safe] to open.
10. `#audio-sliders-group`: "Audio mixer", "Mute audio" / "Unmute audio", "Mute microphones" / "Unmute microphones" (section 3.7).
11. button `live-btn`: "Go LIVE" (section 9). [danger]

Below the bar: the performance readout, a div with xml-roles button, class `performance-panel` + `performance-panel-interactive`, named with its live values ("CPU: 0.0% Memory: 0.2% Upload: 0 kbps Frame drops: 0(0.0%) FPS: 0/30"). Enter or Space opens popupMulti LivePerformance. [safe]

Collapse rules: when the bar is narrow, the audio group first goes compact (`operation-wrapper-compact` on `#streaming-options`: buttons only, no meters or sliders). Then tools move into the More menu one at a time in this order: Recording gallery, Highlight, Record, Mobile preview, Dynamic effects, AI optimize, Sound effects, Enhance. A collapsed tool is removed from the bar and shows in More with the same label. So the two class-less tools cannot be named by position alone:
- two class-less buttons between `effect-icon-wrapper` and `highlight-btn`: Mobile preview, then Record;
- one, and `highlight-btn` is present: Record;
- one, and the Dual layout tab is selected, or co-host or a multi-guest layout is on: Record;
- otherwise: Mobile preview. As a tie-break, the Mobile preview icon is smaller (27x28 px against 31x30 px at 150% scale).

### 3.7 Audio group and Audio mixer

`#audio-sliders-group` renders, in order: the Audio mixer button (inside div `tooltip-container`), the speaker mute button, the speaker meter or slider, the mic mute button, the mic meter or slider. In compact width (as in the dump) only the three buttons exist; its 162 px width fits exactly three 49 px buttons. All three are class-less `tt-live-ButtonV4`.

- "Audio mixer": opens the mixer popover, or the popupMulti AudioMixerPro window when Audio Mixer Pro is on. [safe]
- "Mute audio" / "Unmute audio": the classic mixer mutes every output viewers hear; the Pro mixer mutes only the primary speaker. The state shows only in the icon. Disabled while audio is locked ("Your audio settings have been locked. Unlock audio settings to make changes.") or while showing a co-host's screen. [danger]
- "Mute microphones" / "Unmute microphones": classic mutes all mics, Pro only the primary one. Toast when all mics are muted: "The microphone is muted. Your viewers can't hear you." [danger]
- Meters and sliders (wide bar only): the classic bar shows display-only level meters. The Pro bar has SliderV4 volume sliders (0 to 500%, mouse drag only). [danger]

The dump showed `#audio-sliders-group` with no children at all. Nothing is known to hide them. See section 13.

Audio mixer popover (main window; Pro variant in popupMulti): groups "Microphones", "Audio", "Media" (and "Sources"), each with header `title-bar` and an "Add" button `add-btn` ([safe]; opens Add microphone or Add audio). Each row `device-item` holds `device-name` text (for example "Primary microphone: <name>"), then `operation-group` with: mute button `audio-icon` (unnamed, [danger]), a volume control `seek-bar`, value text `volume-value` ("NN%"), and a gear button `setting-icon` (unnamed, [safe]; "General settings" opens the Edit dialog, "Audio effects" opens AudioFilterManager). In the classic mixer the volume is a legacy slider with role slider, aria values 0 to 5 (1 = 100%), and arrow keys work. In the echo-check mixer it is a SliderV4 with no role and no keys. Above 300% a warning says "The volume might be too loud for viewers." Footer: "Mute all" / "Unmute all" [danger], "Test audio" / "Testing..." (local monitoring) [safe]. The echo-check variant adds "Echo check" [safe] and a lock button "Lock audio settings" / "Unlock audio settings" (unnamed; asks to confirm) [safe].

### 3.8 Right panel: LIVE data and LIVE chat

- `#liveDataSlot`: module "LIVE performance". Detach button `detachBtn` (unnamed ButtonV2) = "Detach" (pops out to liveDataFloat) [safe]. Compact metrics are a button `live-data-inner` whose name is only the numbers; it opens the "LIVE metrics" overlay. That overlay has an unnamed back button `noDrag`. Tabs are div `title-item` (only the active tab shows text): "Top viewers", "Guardian", "Contributors", "Creator Camp". "Flare" (div `flare-box`) opens the boost-card panel; using a Flare is [danger] (inferred). Section 11 has the data layout.
- `#liveChatSlot` > `#live-chat`: the docked LIVE chat. Its header has the text "LIVE chat", then `liveChatOptionsEnd` holding, in order:
  1. "Star Comment": unnamed `tt-live-btnv2`, only for accounts with Star Comment. It is not a `title-action-button`. [safe]
  2. a divider (`line`);
  3. Chat settings: `title-action-button` #1, no text. Opens the Settings window on its Chat page (or Real-time assist). [safe]
  4. "Detach": `title-action-button` #2. Pops chat out to liveChatFloat. [safe]
  5. "Close chat": `title-action-button` #3, Mobile view phase 2 only. [safe]
- When chat is popped out, the slot shows "LIVE chat has popped out" and a named "Dock" button.
- Chat structures: section 10.

### 3.9 Popovers, menus and dialogs inside the main window

- **Notification center** popover (popup class prefix `overlay`): header `overlay-title` "Notification center" (or `overlay-back` "Back" in a detail view; a div, no button role). `overlay-header-right` holds two unnamed buttons `overlay-icon`: "Mark all as read" (list view only, gone in a detail view; unavailable at 0 unread) and Close (last). Tabs: "All", "System", "Activity", "LIVE tips". Rows are `li.list-item` with `notice-title`, `notice-body`, `notice-time` and an unread dot `notice-reddot`. A click opens the detail view (title, time, content, "Learn more", "Open in LIVE Center") and marks the row read. Empty: "No notifications yet". All [safe].
- **Scenes popover** (from the scene name): title "Scenes", a List view / Grid view toggle (only with the scene-grid flag; its tooltip and icon name the layout now showing, not the one a click switches to), "Add scene" (unnamed class-less buttons; Add scene is the last; unavailable during co-host, a multi-guest layout, a running playbook, or at the scene limit), then rows `scene-item` > `scene-item-content` (the current one has `scene-item-content-active`). Clicking a row switches the live scene [danger]. Blocked during co-host ("Can’t use this scene during co-host"), multi-guest and playbooks.
- **Source menu** (right-click a source row, or the canvas): div `source-context-menu`, which takes focus, has no menu roles, and sits at the pointer. Top buttons: "Settings", "Reset", "Delete" [danger]. Rows `dropdown-item` with text in `title` and shortcut text in `shortcut`: "Rename", "Copy" (Ctrl+C), "Paste as reference" (Ctrl+V), "Paste as duplicate", "Full screen" > "Fit to screen" / "Fill screen" / "Stretch to screen", "Center" > "Center on scene" / "Center horizontally" / "Center vertically", "Crop", "Rotate" > "Rotate 90° clockwise" / "Rotate 90° counter-clockwise", "Flip" > "Flip horizontally" / "Flip vertically", "Layer" > "Bring forward" / "Send backward" / "Bring to front" / "Send to back", "Project on screen" > "Project selected source" / "Project entire LIVE view", "Shape", "Advanced filters". On an empty canvas: "Add source", "Project entire LIVE view", "Paste as reference", "Paste as duplicate". Everything that changes the layout is [danger].
- **Live button menu** (click the button while LIVE): container `tt-live-dropdown`, above the button. Items are focusable divs `tt-live-dropdown-option` (no role), text in `tt-live-dropdown-option-label`: "End LIVE" (always first) and "Pause LIVE" or "Resume LIVE" (hidden during co-host and group-show competitions). All [danger]. "End LIVE" only opens the confirmation; "Resume LIVE" acts at once.
- **End confirmation**: div role dialog `tt-live-dialogV4`, title h2 "End streaming?" ("End this LIVE?" for trial accounts), body "This will end your LIVE." or a variant. Footer `tt-live-contentFooterV4--dialog`: "Cancel" [safe], "End now" [danger]. With an open guessing game the footer is "Cancel", "Submit result" [danger], "End now". The creator-camp variant adds a clickable paragraph "Open Creator Camp" [safe].
- **Pause confirmation**: title "Pause LIVE?", body "Viewers can't watch this LIVE at the moment. You can pause up to {s_num1} times for {s_num2} minutes each time." Buttons "Pause" [danger] and "Cancel" [safe].
- **LIVE settings panel** (modal `tt-live-modalV4`, id `ready-to-go-live-container`): title "LIVE settings", unnamed close `tt-live-contentHeaderV4__corner__button`. Tabs "LIVE info" and "Moderators". LIVE info (`#liveSetting`, scroll area `#live-setting-container`):
  - title textarea `title-input` (placeholder "Add title", 32 characters at most; Enter is ignored) [safe];
  - "Generate with AI": unnamed `ai-generate-btn`, AI persona accounts only [safe];
  - topic picker: div `topic-display` in `#topic-container`, no role, no tabindex, text "Add topic" or "Gaming | Chess". It opens the topic dropdown ("Select topic", tabs, "Search content"). A topic is required. [safe]
  - cover: two unnamed divs `cover-radio-item`, 1 = "Auto-capture after you go LIVE", 2 = "Choose an image from your computer" (file picker; uploads at once). Selected = `active-*`. [safe]
  - "Video settings" block with "Edit" (opens Settings > Video) [safe];
  - "Privacy settings": "Choose who can watch this LIVE", a combo box `live-visible-scope__select` with "Everyone", "Followers", "Friends", "Selected people", "Super Fan" [danger];
  - "Advanced settings": "Audience controls" switch (label in a sibling span) [danger], "Local compliance checkup" switch [safe], "Content disclosure" ("Own brand", "Branded content") [danger] (inferred);
  - footer `footerV4`: "Go LIVE" / "Go LIVE for Super Fans" / "Save" (first button) [danger], "Cancel" [safe].
- **Extra go-live dialogs**: "Go LIVE now?" (driver download running) with "Not now" [safe] and "Go LIVE now" [danger] (Enter = Go LIVE now); "Disclose LIVE as sponsored content" with "Agree and go LIVE" [danger] and "Remove products from other brands"; "Turn on audience controls" for mature games with "Turn on" [danger] and "Maybe later" (inferred); "Screen adaptation settings" ("Original", "4:3 Crop", "1:1 Crop", "Confirm"), which cancels the go-live attempt, so press Go LIVE again (inferred).
- **LIVE summary** (after "End now"; plugin plugin-end-live; classes `_name_hash_line`): title bar with "LIVE Center" [safe] and an unnamed close in `_title-bar-buttons_` [safe]. `_duration-line_` "Duration: {s_hour}: {s_min}: {s_sec}" and the title "LIVE has ended". Stats `_stat-item_` ("Total views", "Diamonds", "New followers", "Gifters", "Likes", "Shares", "Total watch time", "Viewers who commented"; a click opens Analytics). Viewer tabs "Viewer ranking", "Most Gifts", "Most watch time", "Connections", with "Follow" [danger], "Say thanks" [danger] and "Message" > "Send" [danger]. Rating buttons `_ratingBtn_` open the liveEndFeedback window [safe]. Highlights: "Post" [danger], auto-post "Turn on" [danger], "Edit" [safe].
- **Server-ended LIVE**: a dialog "Your LIVE was discontinued due to inactivity. ..."; closing it opens the summary.

## 4. Settings window (popup)

`section#setting-panel` > `div[role=dialog]#new-setting-modal` (720 x 700). Close: unnamed `tt-live-contentHeaderV4__corner__button`. The title-bar Settings button always opens the Video page; other places open Audio, Hotkeys, Record, Chat or Moderators directly.

- Menu on the left: div `menuItem` (the current one also has `selected`), text in `menuItemText`. Not focusable and no role, so the add-on needs a mouse click. Groups: "Video", "Audio", "Scene transition", "Record" (or "Recordings" and "Highlights" with instant replay); "Chat", "Real-time assist", "Moderators", "Restricted accounts"; "Hotkeys", "Notifications", "System". Bottom: "Import from another tool" [danger], "Upload log" (the upload sends data, [danger], inferred).
- Rows: `item` > `item-label` > `item-label-text` (the label) + optional `item-desc`, then `item-content` holding the control. Controls have no names, so name each from the `item-label-text` in the same row.
- Audio page: "Audio bitrate" (editable combo box, 64 to 256) [danger]; "Monitoring device" (Pro only) [safe]; under "Advanced audio settings": "Select speaker" (where co-host and guest voices play) [safe] and "Background music" switch (co-hosts and guests hear your music) [danger]. The microphone device is NOT chosen here; it is in the Edit microphone dialog (section 5).
- Hotkeys page: switch "Use hotkeys" [safe]; categories are clickable headers `collapseHeader` (`collapseTitle` text) inside `category` divs with ids `streaming`, `recordingManagement`, `sceneManagement`, `VibeTriggerManagement`, `Audio Management`, `LiveChatManagement`, `Camera management`, `cameraEffectManagement`, `soundEffectManagement`, `Tools management`. Each action row is `div.hotkey#hot-key-<ACTION>` with `label` text. A set hotkey shows as a non-focusable div `field` with `keyTag` text ("Ctrl+H") and an unnamed `clearBtn`; click the field to get an input, then press a combination that includes a modifier (Backspace clears). Empty rows are plain inputs ("No hotkey set" / "Press key combination"). Errors appear in `warning`, for example "This hotkey is already in use. Try another one.". All [safe].
- System page: "Hide LIVE Studio from display capture" check box [safe]; "When closing LIVE Studio window": radio buttons "Minimize to system tray" / "Quit LIVE Studio" [safe].
- Combo boxes (rc-select): the input has role combobox but an empty value; read the current value from span `rc-select-selection-item`. Arrows, Enter and Escape work.
- Switches: `button[role=switch]` with aria-checked, class `tt-live-switch-v4` or `tt-live-switch`, no name.

## 5. Edit or Add microphone / audio (popupMulti)

Dialog `#edit-audio-modal-id` (`audio-mixer-wrapper`); title "Edit microphone", "Add microphone", "Edit audio" or "Add audio" in `tt-live-contentHeaderV4__title`; unnamed close. Rows are `base-item` > `label` > `title` text + help icon, then the control. Opened from a mixer row gear > "General settings", or a group's "Add".

- "Microphone name" / "Speaker name": edit, 42 characters at most [safe].
- "Microphone device" (rc-select; devices already in use are disabled) [danger]. Speakers have "Audio source" with groups "Audio devices" and "Applications" [danger].
- Volume row: unnamed mute button and a SliderV4 (0 to 500%, mouse only), value text "NN%" [danger].
- "Noise suppression": "Auto (Default)", "High", "Medium", "Low", "Off" (older builds: a switch plus a Low-High slider) [danger].
- "Convert to mono" switch, "Audio offset" switch + "Offset time" (-800 to 5000 ms), "Audio monitoring" ("Monitor off", "Monitor only (mute output)", "Monitor and output"), "Echo cancellation", "Audio signal processing" ("Auto (Suggested)", "On (Windows - Default)", "Off (Raw audio)"), "Auto bleep" (not during LIVE): all [danger].
- Footer: "Save" / "Add" / "Delete audio" [danger]. Enter saves.

## 6. Add Source (popupEntry)

Dialog `#addSourceContainer` (810 wide). Tiles `addSourceItem` are real buttons (role button, tabIndex 0, aria-pressed for the selection, aria-disabled; arrow keys move between them), named by `addSourceItemName`. "General": "Game capture", "Camera", "Display capture", "Window capture", "Link", "Video", "Cast (Android)", "Cast (iOS)", "Capture card". "Widget": "Alert", "Goal", "Chatbox", "Viewer ranking", "Image", "Text", "Countdown", "Creator rankings" (the server can change this list). A single click only selects and shows the intro. Enter, Space or a double-click on a tile adds the source at once [danger]; so does the footer "Add" [danger]. A disabled tile's tooltip: "You can add only one %s source to each scene".

## 7. Floating windows

- **liveChatFloat**: `#live-chat` > title bar `liveChatTitle` with status text `liveStatus` ("LIVE" / "LIVE paused" / "Offline"), the duration `perform-box` (HH:MM:SS) and `liveChatOptionsEnd`: "Star Comment" (`tt-live-btnv2` in div `star-icon`, hidden while locked), then `title-action-button` #1 "Lock panel" / "Unlock panel" (locking makes the window click-through and hides the input), #2 chat settings (no text; dropdown "Appearance", "Background opacity", "Content opacity", "Content size", "Extended chat", "Group layout", "More chat settings"), #3 "Dock", #4 "Close chat" (Mobile view phase 2). While locked, #2 and #3 are disabled, which tells "Lock" from "Unlock". Body: `#live-chat-msg-container` with banners, a live data strip `live-data-list` (items `live-data-item`, values only; labels by tooltip: "Real-time viewer count", "Total viewers", "Gifters", "New followers", "Likes"; order comes from settings), then `#live-chat-msg-wrapper` and the input. Extended chat adds columns "All messages", "Gifts", "Key viewers", "Joins & likes", "Interaction hints". All header buttons [safe].
- **liveDataFloat**: `ul.title-extension` with four `li` buttons, all unnamed: "Lock" / "Unlock", "Expand" / "Minimize", settings (no text; "Background opacity", "Content opacity", "Content size"), close (docks it back). While locked, Expand and close are disabled. The expanded dashboard is `main#live-data-float` (section 11). All [safe].
- **liveEndFeedback** (420 x 520): server-written title, unnamed close, rating divs `rating-item` (selected `active`), choice divs `choice-item`, textarea `textarea` (300 characters, counter "n/300"), footer "Submit" [danger] and "Cancel" [safe].
- **modal: Share your LIVE** (`#live-share-modal`, 422 wide): before LIVE an info bar says "Share your LIVE when you're ready to start."; a "Search" edit; friend avatars; share methods `platform` ("Link" (copies the link, then reads "Copied"), "QR code", plus server platforms); after picking people, "Write a message..." and "Send". Link, QR, platforms and Send are [danger]; search is [safe].

## 8. Tool windows (contents not mapped)

CoHost, MultiGuest, LiveGoalMulti, InteractiveGameList, Playbook, GiftGallery, AIAssistant, LivePerformance, AudioMixerPro, the poll windows, ViewerWishes, quickPoll, Promote and LIVE Events were not mapped control by control. Treat every send, invite, accept, start or buy inside them as [danger].

## 9. Go LIVE, pause and end: flow and state

- **Idle**: the last button in `#streaming-options` has `live-btn` and the name "Go LIVE". Hover tooltips when visibility is limited: "Go LIVE for friends", "Go LIVE for selected people", "Go LIVE for Super Fans".
- **Pressing Go LIVE**: the first press for each user opens the LIVE settings panel. Later presses, when TikTok's remote flag allows it and a valid topic is saved, go LIVE straight away with no panel ("fast go live"). Without a saved topic the panel opens with the toast "Select a topic before you go LIVE.". Then come optional checks: "Go LIVE now?" (driver download), content disclosure or sponsored content, permission checks. The button shows a spinner while it works. **There is no countdown before going LIVE in 1.41.2**, and no "You are LIVE" toast was found (inferred). The add-on's confirmation therefore has to sit on the main "Go LIVE" button itself.
- **LIVE**: once the LIVE duration is above 0, the same button gains a token `living-XXXXXX` (until then it still reads "Go LIVE" with a spinner). Its name becomes the duration "HH:MM:SS" (child `live-btn-duration`) and changes every second, so do not speak name changes on it. Other signals: the preview share button's name changes to "Share your LIVE", and "Comment" in the preview becomes available. The float chat's `liveStatus` reads "LIVE".
- **Paused**: the duration div gains `paused-*` and a sibling `live-btn-resume-text` reads "Resume". After pausing, a toast says "You can pause LIVE {number} more times" or "No pauses left. You have paused LIVE {s_num} times."
- **Ending**: live button > "End LIVE" > "End streaming?" > "End now" > LIVE summary. Only "End now" ends the LIVE. The "Stop LIVE" hotkey and the Stream Deck "Start/End LIVE" action end it at once, with no dialog.
- **Ended**: `living-*` goes away, the name returns to "Go LIVE", and the summary opens with "LIVE has ended".
- Other toasts: "Your LIVE access is suspended due to violations of our Community Guidelines."; "Unable to pause when you're going LIVE with others"; "Couldn’t pause LIVE. Try again."; "LIVE info is under review and will be updated once approved"; "Feedback reported".

## 10. Chat structures (main `#live-chat` and liveChatFloat)

- **Path**: `#liveChatSlot` > ... > `live-chat-wrapper` > `#live-chat` > `container` > [banner area `text` > `actions` > button (for example "View")] + `#live-chat-msg-wrapper` > [optional activity area `top` > `gifts` > `container rolling-full` > spacer > rows div, then `resize-bar`] + `bottom` > `#comment-list` > `container rolling-full` > spacer > shifted div > message rows. The chat input (`chat-input-shell`) sits below. Both lists have the same shape: the list div (`rolling-full`, or `gift-rolling-short` while loading) holds a spacer and then a div with no class that holds one wrapper div per message (`data-index`, which NVDA cannot see).
- **Virtual list**: only visible rows plus 5 spare rows exist; old rows are removed as new ones arrive (row height about 34 px). The list auto-scrolls about 3 s after new items unless the mouse is over it or a message menu is open; then "{num} new messages" (`new-msg-tip`, capped at "200+") appears and scrolls down when clicked. The add-on should watch `#comment-list` for added rows and remember the message ids it has read, not re-read the list.
- **Message ids** (visible to NVDA): `<prefix>-<Type>-<msgId>`, prefix "" / "mobile-" / "activity-" / "mobile-activity-". So docked chat ids start with a dash (`-ChatMsg-123`) and Mobile view ids have a double dash (`mobile--ChatMsg-123`). `-ChatMsg-<id>` sits on the `user-info` div of chat lines (also used for emote chat and whispers). `-GiftMsg-<id>`, `-FollowMsg-<id>` and `-ShareMsg-<id>` sit on the `menu-wrapper` div. Skip ids that start with `mobile-` (the copy drawn in the Mobile view canvas) while the docked or float chat is open. When it is closed (as `#rightSlot` was at 20:06), the Mobile view canvas list `message-list-layer` (in `#canvasSlot`) is the only chat in the main window, so read the `mobile-` rows there instead (inferred; needs a dump while LIVE).
- **The activity list is not a copy** (corrected 8 December). In the docked and float chat (view type "Chat") with the activity section on (the default), the chat's filter takes `GiftMsg` and `SubNotifyMsg` out of `#comment-list`. Gifts are then drawn only in the activity list, with ids `activity--GiftMsg-<id>`. With the activity section off, or in the Mobile view, gifts stay in `#comment-list` with `-GiftMsg-<id>`. Read both lists and count a message once by type and number.
- **Subscriptions**: in 1.41.2 only gifts go to the activity list, so a `SubNotifyMsg` is shown nowhere while the activity section is on (the filter drops it from the chat). With the section off it is a social row in the chat (below). A new Super Fan comes as a chat row `super-fan-rolling` ("became a Super Fan", from a `BarrageMsg`).
- **Which rows have ids**: only chat lines (on `user-info`, always type `ChatMsg`, also for emote chat and whispers), gifts (on the `menu-wrapper`) and the social row for Follow and Share. Joins, likes, subscriptions, envelopes, battle cards, goal updates, room messages and AI summaries have NO id. `MemberMsg` is never drawn. The add-on tells id-less rows apart by class: a join is `container` > `content` > `msg` (with `enter-msg__action-text`); the social row is `container` > `content` > `message` (a like, a subscription, an envelope or a battle card: the classes do not tell them apart, so the add-on calls it "other"; in the activity list only subscriptions use it); `super-fan-rolling` is a new Super Fan; `liveGoalMsg` and `ai-summary-msg` are "other".
- **Row elements**: React keys the rows by position, so a row's wrapper keeps its message until the list trims (at 1000 messages it drops 500), and then every row is drawn again in new elements. The add-on remembers the message ids it has met, and the words of id-less rows for 60 seconds. A new row that sits above a row already met is older (a taller chat window, or the list scrolled back), so it is not read. When a list is first found, all its rows are remembered without being read, in the same second.
- **Bottom fold**: some event types can fold into one row under the list that changes every third of a second; the add-on does not read it.
- **Chat line**: `menu-wrapper` > `container` > `avatar` + `content` > `user-info` (badges, then `username`), `msg-content` (text spans, `custom-emoji` images, `emote-icon-wrapper`, `translated-icon`), `viewer-tag-line`. Read it as "username: message". Whispers carry a "[Masked]" tag. An emote message (`EmoteChatMsg`) has no text: `msg-content` holds only `emote-icon-wrapper` (a class with no hash) > image. The add-on says "name: emote", the image's own name when it has one, or "name: 3 emotes".
- **Badges**: `combine-badge` (img + a level number or fan-club name), `badge-img` (no alt), `badge-text`. Their meanings ("Moderator", "LIVE subscription", "Top gifter", "Member level", "First gifter", "Gifter level") are tooltips only.
- **Gift**: `sender` (name), `action` ("sent {gift}" and variants), `gift-icon` img, `gift-num` ("x" + count), or a combo counter that updates IN PLACE (watch text changes, not only new rows). Tags "First Gift", "Title gifter". Vault and colorful variants use `vault-gift-tray__*` and `content-row` / `action-word` / `gift-meta`.
- **Join** (`EnterRoomMsg`): username + server text ("... joined"), plus a "Say hi" button `wave-button` [danger]; afterwards "You waved at {s_viewerName}" (`wave-msg`). No id. The add-on reads the `msg` part only (no badges, tags, wave line or button).
- **Follow, Share, Like, Sub, Envelope**: server-written wording in `message`; read the text. Only Follow and Share have an id.
- **System**: room messages, goal updates (`liveGoalMsg` > `liveGoalText`), "AI summary" (`ai-summary-msg`), failed own message (`retry-wrapper` with "Resend" [danger] and a dismiss X).
- **Message menu**: hover a message to get the unnamed `menu-icon` button (its click handler is on the img inside), or right-click the row. Container `menu-container` (takes focus) > items div `item` > `text`: "Reply" (puts "@name " in the input; does not send), "See translation" / "See original", "Pin comment" / "Unpin comment" [danger], "Mute account" (duration list) / "Unmute" [danger], "Block account" / "Unblock" [danger], "Report" [danger], "Copy" (toast "Comment copied"; a good way to read a long comment). Reply, Mute, Block and Report appear only on other users' messages; Translate and Copy only on chat lines.
- **Pinned comment**: `pin-comment-card` with a tag `pin-tag` ("Pinned" / "Under review" / "Not approved"), `duration-tag` ("{s_numSecond}s") and an unnamed X div `delete-btn` that unpins it [danger].
- **Star Comments**: `star-comment` cards, "{num} Star Comments in queue" + "View more" (`star-comment-more`) [safe]; reporting asks "Report Star Comment?" [danger].
- **Empty and placeholder**: "Messages will appear here after you go LIVE"; "Gifts and Super Fan subscriptions will appear here".
- **Input**: `tt-live-comment-input` (data attributes are not visible) > contentEditable `tt-live-editor-textarea`, no name ("Add comment" is only a data-placeholder), 150 characters at most, disabled with "Add comments during LIVE" before LIVE; emoji div `tt-live-comment-input-emoji-button` ("Click to add emojis"); button `tt-live-comment-input-post-button` (aria-label "Send comment") [danger]; Enter posts [danger]. Right-click offers "Paste". Hidden when "typing to add comments" is off or the float is locked.
- **Invitations in chat**: "Accept" [danger], "Decline" [danger], "Cancel all", "View details".
- The app's own "Sound notifications for Gifts" (chat settings: "Female voice", "Male voice", "Coin", "Ding") can already speak gifts, but only in the English UI, with one audio device, and not during co-host or multi-guest.

## 11. Stats structures

- **Performance readout** (main, under the bar): button `performance-panel`, name = all values joined. Items `d-performance-item-key` ("CPU:" (empty text in the dump), "Memory:", "Upload:", "Frame drops:", "FPS:") and `d-performance-item-val` (with `-high` / `-critical` variants). Dual layout adds " (P/L)" values.
- **Compact metrics** (`#liveDataSlot`, module "LIVE performance", stable class `LiveDataContainer`): button `live-data-inner` > items `live-data-item` > `metric-lead` value. Order: ["Diamonds", "Est. this LIVE" for revenue-decoupled accounts], then "Diamonds", "Viewers", "New followers", "Likes", "Gifters". Labels are tooltips only. Values are short (K, M); "-" = no LIVE in the last 30 days.
- **"LIVE metrics" overlay** (main): `live-data-float` > back button `noDrag` + `headerContent` "LIVE metrics" + `live-data-item-full` items. Here the labels ARE in the DOM next to the values: "Diamonds", "Viewers", "New followers", "Fans", "Likes", "Total views", "Gifters", "Comments" (+ "% this LIVE", "Est. this LIVE", "Est. this week"), section "Viewership", and a "Rewards tips" list.
- **liveDataFloat dashboard**: `main#live-data-float` > `dataPanelHeader` "LIVE metrics" > `currentDataItems` > `viewerCount__number` + `viewerCount__label` ("Diamonds", "Estimated rewards", "Gifters", "Real-time viewers", "Views", "New followers", "Fans", "Likes", "Comments", "Shares"); charts "Viewers" and "Rewards"; pies "Gifters" (New / Returning) and "Real-time viewers" (Followers / Non-followers) with `pie__legend-text` + `pie__legend-value`. "No data yet" when empty. Updates every 30 s.
- **Top viewers**: main module `ul.live-rank` > `li.user` > `rank`, `nickname`, `score`, footer `bottom-tips`. Float chat: `onlineAudienceItem` > `rank`, `nickname`, `score` (opened by clicking the viewer count). liveDataFloat: `viewersRank` > `user` > `rank`, `nickname`, `badges`, `score`. Empty: "No online viewers yet".
- **LIVE duration**: main Go LIVE button name, and the float chat's `perform-box`.

## 12. LIVE Studio's own hotkeys

The defaults in 1.41.2. They work system-wide while LIVE Studio runs (it skips some system-reserved combinations). Settings > Hotkeys > "Use hotkeys" turns them all off; they pause while a hotkey field has focus. Row ids are `hot-key-<ACTION>`.

- Ctrl+H: "Highlight your moment" (`HIGHLIGHT_YOUR_MOMENT`; "Instant replay" under Recordings when on).
- Ctrl+G: "Recording gallery" (`OPEN_REPLAY_GALLERY`; only with instant replay, and only if the combination is free).
- Ctrl+Q: Quick poll open/close (`POLL_QUICK`). Clashes with Quit in many apps.
- Ctrl+T: Text poll open/close (`POLL_CUSTOMIZED`). Clashes with new tab in browsers.
- Alt+H: "Say hi to viewers" (`ENTER_ROOM_WAVE`): waves at the newest joiner not yet waved at. [danger]
- Ctrl+Alt+O: Pop out/in LIVE chat (`TOGGLE_COMMENT_PANEL`).
- Ctrl+Alt+G: Manage guessing game (`MANAGE_GUESSING_GAME`).
- Ctrl+Alt+C: Start suggested guessing game (`CREATE_QUICKLY_GUESSING`). [danger]
- No default (user can set): Start LIVE (`START_STREAM`, skips the settings panel) [danger]; Stop LIVE (`STOP_STREAM`, ends at once with NO confirmation) [danger]; Start/Stop local recording (`START_OR_STOP_lOCAL_RECORDING`); Delete alert source (`CLOSE_ALERT`); Switch to {scene} (`SWITCH_TO_SCENE`, one row per scene); Dynamic effects (one row per effect); Mute / Unmute input device (`MUTE_OR_UNMUTE_MICROPHONE`, ALL mics); Mute / Unmute output device (`MUTE_OR_UNMUTE_SPEAKER`, ALL outputs); Quick zoom; Turn on / off typing to add comments; Turn on / off activity section; Turn on/off camera (`MUTE_OR_UNMUTE_CAMERA`); camera effects; sound effects; Create Treasure Box; Turn on Viewer Wishes.
- Stream Deck / SDK only: Start/End LIVE (ends with no dialog), Pause/Continue LIVE.
- Recommended: set hotkeys for microphone mute and output mute in Settings > Hotkeys. They are the most reliable non-visual path and work from any window.

## 13. What NVDA cannot see, and workarounds

1. **Names that exist only as hover tooltips** (most icon buttons, orientation tabs, badges, compact metrics, the float data strip). Fix: name them from `labels.json` by class prefix, id and position; read metric labels from the add-on's own table in the documented order.
2. **Clickable divs with no role or focus** (Tools items, Dynamic effects, scene name, view-mode title, topic picker, cover choices, Settings menu items, hotkey category headers, message menu items, live button menu items, notification rows, source menu rows). React handles clicks at the document root, so the element probably exposes no default action (inferred). Fix: give them roles from `roleFixes`, and activate with a mouse click at the element's centre (NVDA can click into the elevated LIVE Studio window). Scroll first if the item is off screen (the Growth hub row is).
3. **Focus lands on tooltip wrappers.** The focusable `tt-live-tooltipV2` divs (Notification center, Enhance, Sound effects, Dynamic effects, Recording gallery, the prompt chip) take focus instead of the button. Fix: name the wrapper after its child and forward activation.
4. **Controls that exist only on hover**: source row buttons, the message `menu-icon`. Fix: move the mouse over the row first, or use right-click (the source menu has Settings and Delete; the message menu is the same menu).
5. **Toggle state only in the icon**: Mute audio, Mute microphones, mixer row mutes, Record, Maximize/Restore, Lock buttons. Fix: use the state rules in `labels.json` (disabled siblings show the float lock state), track presses in the add-on, or read the mixer rows. Best: LIVE Studio hotkeys for mute.
6. **`#audio-sliders-group` showed no children** in the 20:06 dump, though three buttons belong there and nothing is known to hide them. Likely cause: the walk that made the dump silently treats an error from `firstChild` as "no children" and an error from `next` as "no more siblings". The same dump proves this happens: the performance readout's name lists "Frame drops" and "FPS", but its walked children stop after "0 kbps". In compact mode the mute icons are live level meters that redraw constantly, which would make those objects die mid-walk. Fix: retry `firstChild`, log the exception, or fall back to object-at-point at the slot centres (about x 1089, 1146, 1203 and y 1004 in the dump = Audio mixer, Mute audio, Mute microphones).
7. **`#rightSlot` was empty at 20:06** (chat and data missing), although it kept its full 462 x 1003 size. Either chat was closed or popped out in Mobile view, or the walk lost its children as in item 6 (not verified). The Mobile-view "Settings" > "Open another chat" brings chat back; Ctrl+Alt+O pops chat in or out.
8. **Pruned divs** hide state classes (for example a hidden source's `source-item-content-invisible`). Use the documented fallbacks.
9. **data-* attributes are invisible** (`data-testid`, `data-index`, `data-placeholder`, `data-disabled`). Use ids, class prefixes and order.
10. **Virtualized chat**: old rows leave the DOM. Keep the add-on's own history keyed by message id.
11. **Sliders**: only the classic mixer's legacy slider (role slider, arrow keys) works from the keyboard. SliderV4 (Pro bar, echo-check mixer rows, Edit audio volume and offset) is mouse drag only. Read the value text "NN%"; to set a value, drag with the mouse or use the number input where one exists (offset).
12. **Combo boxes** report an empty value. Read span `rc-select-selection-item`.
13. **Chat input** has no name or placeholder for NVDA. Name it "Add comment" and announce the disabled reason when not LIVE.
14. **Canvas**: the video preview and like effects are canvas only. Not readable.
15. **Toasts** (corrected 8 December): LIVE Studio's toasts are the UI kit's ToastV3 and ToastV4 (the mute toast "The microphone is muted. Your viewers can't hear you." and "You can pause LIVE {number} more times" among them). Each is drawn into `div.tt-live-toastV3-layout` or `div.tt-live-toastV4-layout`, a child of `body` that is added for the first toast and removed when empty, with one panel div per toast (`tt-live-toastV3-panel`). These panels have no role and no aria-live; only the old Toast V1 and V2 had role status or alert. `#notification-root` (also a child of `body`) holds something else: the app's notification cards (`notificationRoot` > `notificationItem`, at most 3 shown, 5 seconds each). The add-on looks at the page's top level each second and reads each panel and card once, when it appears.
16. **Native LynxWindows** (Fan Club, Play Together) probably expose nothing (untested).
17. **Identical window titles.** Identify windows by the ids in section 2.
18. **The LIVE timer name** changes every second. Suppress name-change speech on `live-btn` while it has `living-*`.

## 14. Still unknown (needs a check through NVDA or a live session)

- Children of `#audio-sliders-group` (none appeared in the dump), and whether the add-on can see them with retries.
- Why `#rightSlot` was empty at 20:06.
- Whether the speaker and mic mute state can be read from any IA2 property (icon only, as far as is known).
- ~~Whether Chromium exposes a default action on the clickable divs~~: it does. NVDA's default action (accDoDefaultAction) opened the More, Preview options, Scene options and mixer row menus (a div), the LIVE title button, Add source and the LIVE settings tabs. The Notification center did not open that way while LIVE Studio was in the background.
- Whether NVDA announces toasts by itself while LIVE Studio is in front. The V3 and V4 toasts are not live regions (13.15), so probably not; the add-on speaks them only while LIVE Studio is in the background, and Alt+Shift+E repeats the last one.
- The exact state of a lone source-row button without hover (Show or Unlock).
- Whether switching Studio view / Mobile view / Director mode changes the outgoing stream (treated as dangerous).
- Lynx windows (Fan Club, Play Together): readable at all?
- Controls inside the tool windows (Co-host, Multi-guest, LIVE Goal, polls, Playbook, Gift Gallery, Studio Assistant, Audio Mixer Pro, LivePerformance, Viewer Wishes, Promote, LIVE Events), the Enhance, Sound effects and Dynamic effects popovers, the More menu while drawing, the account and support menus in detail, and windows not mapped (audioEditor, soundEffect, customizedPoll, notification, contextMenu and others).
- ~~Video, Scene transition, Record, Chat, Moderators and Restricted accounts pages of Settings~~: mapped through NVDA on 7 December (dumps in `dumps/`); the add-on names every control on them.

## 15. Corrections

- Star Comment in the chat headers is a `tt-live-btnv2` button, not a `title-action-button`. The docked header order is: chat settings, Detach, Close chat. The float order is: Lock panel, chat settings, Dock, Close chat.
- "Close chat" was marked inferred; it is now confirmed (Mobile view phase 2 only, in both headers).
- Hash rule: "split on the last dash" and "6-character regex" agree, because no hash contains a dash.
- The mixer row and the switch classes: both `tt-live-switch-v4` (SwitchV4) and `tt-live-switch` (older Switch) exist, each with role switch.
- The hotkey defaults, and that the hotkeys work system-wide, were confirmed.
- The Mobile preview / Record rule was tightened: the first rule was wrong in Dual layout, where Mobile preview is not rendered and the lone button is Record.
- The view-mode switch was first rated both dangerous and unknown; it is listed as dangerous (inferred) until tested.
- The notification header buttons share `overlay-icon` with the Back arrow's svg, so match on tag button.

### Second check, 7 December evening

Checked again: Enhance, Sound effects, AI optimize, Dynamic effects, Mobile preview, Record, Highlight / Instant replay, Recording gallery, Audio mixer, Mute audio, Mute microphones, Go LIVE / End LIVE / Pause LIVE / Resume LIVE / Resume, Support & Feedback, Settings, the window-control order, Portrait / Landscape / Dual layout, Add scene, the List / Grid toggle, source-row Settings / Hide / Show / Lock / Unlock, docked chat settings / Detach / Close chat, float Lock panel / Unlock panel / Dock, Star Comment, Mark all as read, the Mobile view "Settings" menu, the message id format and the hotkey defaults. All matched except:

- The Scenes popover's List / Grid toggle names the layout now showing; `labels.json` had it backwards.
- "Instant replay" is now proven by the 20:06 dump, not inferred.
- AI optimize opens a dialog or menu first; it was marked dangerous to press.
- "Mark all as read" depends on list versus detail view, not on a feature flag.
- Added: Dual layout is disabled in Mobile view; locked template scenes have no Hide button; the live button's timer starts only after 0 s; docked and Mobile view message id examples; toasts are live regions (corrected 8 December: only the old Toast V1 and V2 are; see 13.15); evidence that the walk that made the dump loses children.

### Third check, 7 December night: read live through NVDA

Opened one at a time through NVDA's own reads (LIVE Studio runs as administrator), then closed again. Saved in `dumps/screens-1207/`.

- **Where popovers live**: as children of `body` after `#root`. `#notification-root` is the first; an open rc-dropdown (`tt-live-dropdown` or `tt-live-dropdown-v4`) is the next one.
- **More menu** (`more-btn-dropdown`): "Turn off LIVE preview and volume level display", "Mark up". Items are `tt-live-dropdown-option`.
- **Preview options** (`settingsMenuButton`, `settingsMenuPopup`): "Clear display" (with "Clear on-screen elements for a cleaner view.") and "Open another chat".
- **Scene options** (`sceneMoreActionButton`): a `tt-live-dropdown-v4` menu: "Rename", "Add theme", "Duplicate scene", "Switch layout", "Set hotkey", "Project LIVE view", "Move to top" (greyed out with `tt-live-dropdown-v4-option--disabled`, no focus) and, in its own group, "Delete scene".
- **Mixer row options** (`pro-icon-button2`): a `tt-live-dropdown-v4` menu: "Rename", "Delete".
- **LIVE settings** before going LIVE: footer "Save" and "Cancel". A tip at the top ("You can now update your gaming topic...") with a "Got it" div `tip-btn`. "Was this tip accurate?" with "Yes" and "No". "About me" is a textarea in `#about-me-container` whose only name is its counter ("0/240"). Help icons `faq-icon` sit after "About me", "Audience controls" and "Content disclosure"; "Choose who can watch this LIVE" has a named "FAQ" button. Switches: "Super Fan-only chat", "Guardian", "Audience controls", "Local compliance checkup". "Content disclosure" is a multiple rc-select: its "Off" is plain text inside `rc-select-selector`, not a selection item. "Use AI to summarize" is a button that ends in "On" or "Off". Moderators tab: "No LIVE moderators yet", "Add moderators".
- **Add source** opens a second LIVE Studio window (`html/popup`). Tiles are toggle buttons (aria-pressed). This account showed: General "Game capture", "Camera", "Display capture", "Phone camera", "Window capture", "Image", "Text", "Sticker", "Link", "Video", "Cast", "Capture card", "Stream relay"; Widget "Alert", "Goal", "Chatbox" (unavailable), "Tally counter", "Creator rankings", "Viewer ranking", "Countdown". The title is in `addSourceModalHeaderTitle`, not `tt-live-contentHeaderV4__title`.
- **Dialogs** (`tt-live-modalV4`, role dialog) have no name of their own; the add-on names them from the first text in `tt-live-contentHeaderV4__main`.
- **Images**: the account picture and the Add source intro picture have no alt, so Chromium names them "To get missing image descriptions, open the context menu.". The add-on leaves this alone: removing it from browse mode would put braille cursor routing out of step on that line.
- **Read costs** from NVDA: asking for an element's parent takes about 8 ms, a list of children about 6 ms, anything else about 1 ms. The add-on remembers parents for 2 minutes and skips reading children of text, which keeps naming a whole studio page at about 2 seconds the first time and about a tenth of a second after that.
