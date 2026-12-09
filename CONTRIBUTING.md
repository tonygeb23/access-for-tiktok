# Help build Access for TikTok

Thank you for helping. You do not need to write code to help.

## Ways to help

1. **Test it and report what happens.** [docs/TESTING.md](docs/TESTING.md) has step-by-step tests. The [issue forms](../../issues/new/choose) ask for what we need.
2. **Fix it when TikTok changes.** TikTok changes its website and LIVE Studio often. Most fixes are small:
   - The website: `extension/recipes.js` holds everything Access for TikTok knows about TikTok's pages: which requests carry which lists, the names for TikTok's unlabeled buttons, and which parts of a page are headings.
   - LIVE Studio: `livestudio/nvda-addon/globalPlugins/tiktokAccessLiveStudio/rules.py` names LIVE Studio's buttons and other controls. Read `livestudio/LIVE_STUDIO_MAP.md` first: it describes LIVE Studio screen by screen.
3. **Make the words clearer.** Everything Access for TikTok says should be short, plain and step by step. A better sentence is a real fix.

## What you need

- Windows 10 or 11.
- Git, to get the code: `git clone https://github.com/tonygeb23/access-for-tiktok`.
- Node.js 24.
- Python 3.13, to build the add-on. For the Windows program and its tests, also run `pip install -r app/requirements.txt` from the repository folder.
- NVDA 2025.1 or later. The website part works with NVDA 2024.1 or later, but the add-on needs 2025.1.
- Google Chrome 137 or later.
- TikTok LIVE Studio, to try the add-on.

## How it is laid out

- `extension/`: the Chrome extension for TikTok's website.
  - `recipes.js`: what TikTok's pages look like. This is the file that changes when TikTok changes.
  - `hook.js`: listens to the data TikTok's own page receives, and asks TikTok's page for more.
  - `model.js`: turns TikTok's data into videos and comments, and into words.
  - `content.js`: the accessible view, the Go to menu, the LIVE chat reader, and the fixes to TikTok's own pages.
  - `background.js`: the keys, the daily update check, and picking up new files after an update.
- `livestudio/`: the NVDA add-on "Access for TikTok LIVE Studio". LIVE Studio runs as administrator, so only NVDA can read and press it.
  - `nvda-addon/`: the add-on's source. Its guide is `nvda-addon/doc/en/readme.html`.
  - `tools/`: building the add-on, and checking it against a saved screen.
- `app/`: the Windows program and its installer. It is not part of this beta.
- `tests/`: the extension's tests.
- `tools/`: publishing fixes for the website part to everyone's copy. Only TG Studios can publish them.
- `docs/`: [TESTING.md](docs/TESTING.md) and [DESIGN.md](docs/DESIGN.md).

A few internal names still use the project's first working name: the add-on folder `tiktokAccessLiveStudio` and its settings section, and the Windows program's Python package `ttaccess`. They stay so installed copies and saved settings keep working.

## Try a change to the website part

1. If you have the released Access for TikTok in Chrome, turn it off first, so only one copy runs.
2. In Chrome, go to `chrome://extensions` and turn on "Developer mode".
3. Press "Load unpacked" and choose the `extension` folder of this repository.
4. After each change, press "Reload" on the extension's card. Open TikTok tabs pick up the change by themselves. If a key stops working, press F5 to reload the page.

## Build the add-on

1. Run `python livestudio/tools/build_addon.py`.
2. It makes `livestudio/dist/AccessForTikTok-LiveStudio-<version>.nvda-addon`.
3. Press Enter on that file to install it in NVDA, then restart NVDA.

`--ship` also copies the file to `nvda-addon/` at the top of the repository, where the Windows program's build picks it up.

## Tests

These tests are silent: nothing is spoken aloud, and nothing signs in. Run the first two before every pull request.

- `node --test tests/model.test.cjs`: the extension's data model.
- `cd app`, then `python -m pytest`: the Windows program.
- `python livestudio/tools/dumptree.py <saved screen>`: checks the add-on's names against a saved LIVE Studio screen, without NVDA or LIVE Studio.

A saved LIVE Studio screen holds the streamer's own account, title and chat. Saved screens are never added to this repository: `livestudio/dumps/` is ignored for that reason. The tool that saves them is not public yet; if you need a screen saved, open an issue and say which screen changed.

`tests/e2e.mjs` and `tests/health.mjs` are different. They open TikTok's public pages in a separate, muted, signed-out Chrome. Run them only when you mean to visit TikTok. `node tests/e2e.mjs --browser=brave` or `--browser=firefox` runs the same checks in Brave or Firefox. For Firefox, `python tools/build_firefox.py` makes the Firefox version in `dist/firefox`.

## The rules of this project

1. **Keyboard and speech first.** Everything works from the keyboard, and NVDA says what happened. Try every change with a screen reader.
2. **Plain words.** Short sentences, step by step. No jargon. Numbers are said in full, such as "3,312 views".
3. **Never act on an account by itself.** Access for TikTok presses Like, Follow, Send, Go LIVE and similar buttons only when the person presses a key or button for it. The add-on's Go LIVE key needs two presses, and ending a LIVE still asks to confirm.
4. **No tracking.** No analytics, no new connections, and nothing sent about the person. The only connection to TG Studios is the daily update check described in [PRIVACY.md](PRIVACY.md).
5. **Keep private things out.** No passwords, keys, account names, private messages, LIVE chat or saved screens in issues, commits or tests. Use made-up examples, like the ones in `tests/model.test.cjs`.

## Pull requests

- Keep each pull request small: one fix or one feature.
- Say what changed, and how you tested it with a screen reader: which one, which version, and what it said.
- Run the first two tests above, and say that they pass.
- Keep each Python file's indentation as it is. The NVDA add-on uses tabs; the Windows program uses four spaces.
- By sending a pull request, you agree that your work is shared under the [MIT licence](LICENSE).

## Be kind

Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).
