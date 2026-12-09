# How Access for TikTok works

This page is for people who want to help with the code. To try Access for TikTok and report problems, see [TESTING.md](TESTING.md).

Access for TikTok makes TikTok work with NVDA. It has three parts.

## The three parts

- `extension/`: a browser extension for TikTok's website, for Chrome and Brave as it is. `tools/build_firefox.py` makes the Firefox version from the same files; only its manifest differs (an event page instead of a service worker, and Firefox's add-on id). It adds an accessible view on top of any TikTok page (Alt+Shift+V), and fixes TikTok's own pages underneath.
- `app/`: the Windows program and installer, in Python and wxPython. It checks for NVDA and Chrome, puts the extension folder in place, walks you through adding it to Chrome, installs the LIVE Studio add-on, and updates itself.
- `livestudio/`: the NVDA add-on "Access for TikTok LIVE Studio". TikTok LIVE Studio is a desktop program, not a web page, so it needs an NVDA add-on rather than an extension.

## How the website part reads TikTok

TikTok changes how its pages look very often. The data underneath changes much less. So the extension reads TikTok's data, not its screen.

- `hook.js` runs inside TikTok's page, before TikTok's own code starts. It copies the data replies TikTok's page already receives: videos, comments, numbers. It never changes a request.
- When you ask for more (comments, more videos, a video's details, a search), `hook.js` asks through TikTok's own page, the same way the page asks. Nothing is asked unless you press something.
- `model.js` looks for anything shaped like a video or a comment in those replies. It does not trust one request name, so a renamed request still works.
- `content.js` draws the accessible view: plain headings, lists, links and buttons that NVDA reads in browse mode. It also fixes TikTok's pages: it names unlabeled buttons, hides useless picture text, and gives each video card a heading. The headings are hidden on screen until they have focus, so TikTok looks the same to sighted helpers.
- If no data arrives, the extension falls back, in this order: the data built into the page, TikTok's own names for its controls (`data-e2e` and `data-tt`), and last the page's text ("Read this page as text").
- `background.js` handles the keys. Once a day it also checks for new details about TikTok's pages, so a fix can arrive without reinstalling. It only accepts details published by this project.

### What every screen of the view follows

- Each video in a list is a heading (level 3). Its text is the caption, as a link. Views, likes and comments come right under it. H moves from video to video. Enter opens one.
- A video page has headings for Player, Actions, Description, Captions, Comments and Write a comment.
- In comments, each person's name is a heading (level 4, replies level 5), then the text, likes and date.
- Numbers are said in full: "3,312 views", never "3.3K". Lengths are words: "1 minute 5 seconds".
- Each screen puts focus on its heading. Escape goes back one step.
- Speech goes through NVDA, using one polite live region. The only exception: LIVE chat can be read with a voice on the computer instead, if the person chooses that.
- TikTok's own videos stay paused while the view is open, so nothing talks over NVDA.

## How the LIVE Studio add-on reads LIVE Studio

LIVE Studio is built on Chromium and runs as administrator. A browser extension cannot reach it. NVDA can read it and press its controls.

- `rawnode.py` reads LIVE Studio's accessibility tree directly, which is much faster than making a full NVDA object for every item.
- `livenode.py` gives NVDA objects the same shape, so the rules work on either.
- `rules.py` recognises each control by its tag, class, id and place on the screen, and gives it the name a sighted person sees in its tooltip. It has no NVDA imports, so it can be tested against saved screens without NVDA.
- `__init__.py` is the add-on itself. It watches LIVE Studio from a thread of its own, so NVDA never waits. It says when you go LIVE, pause and end, reads chat, gifts and alerts, and holds the keys and settings.
- `livestudio/LIVE_STUDIO_MAP.md` describes LIVE Studio screen by screen. `livestudio/labels.json` lists the names for its unlabeled controls. Read both before changing a rule.

## When TikTok changes its site

Most fixes for the website part need only one file: `extension/recipes.js`. It holds everything the extension knows about TikTok's site.

- `sources`, `comments`, `cursors` and `api`: which requests carry which lists, and how to ask for more.
- `labels` and `labelsTT`: names for TikTok's unlabeled buttons, by their `data-e2e` and `data-tt` values.
- `cards`, `feedBar`, `headings` and `studioRows`: where video cards, their buttons and headings are on TikTok's pages.
- `live`: the LIVE chat on TikTok's website.
- `places`: the addresses the Go to menu opens.

To find what broke:

1. Open the view with Alt+Shift+V.
2. Open "Help and settings". "What TikTok sent on this visit" shows what arrived.
3. Change `recipes.js`.
4. Raise its `version` value.
5. Run `node --test tests/model.test.cjs`.

## When LIVE Studio changes

Most fixes need only `livestudio/nvda-addon/globalPlugins/tiktokAccessLiveStudio/rules.py`. The add-on's Python files use tabs for indentation. Keep them that way.

1. Save a dump of the changed screen: a text file of what NVDA sees. Put it in `livestudio/dumps/`. That folder is never committed, because a dump holds your own account, title and chat. The tool that saves dumps is not public yet. If you cannot make one, open an issue that says which screen changed and what NVDA says now, and the maintainer will make the dump.
2. Change the rule for that control in `rules.py`.
3. Run `python livestudio/tools/dumptree.py livestudio/dumps/<your dump>`. The last line should say "still unnamed 0".
4. Build the add-on with `python livestudio/tools/build_addon.py`.
5. Update `LIVE_STUDIO_MAP.md` if the screen changed.

## The project's rules

- Everything works by keyboard and speech. Every control has a name.
- Tests are silent. Nothing may speak aloud.
- Tests never sign in to anything.
- Access for TikTok never likes, follows, comments, sends chat or goes LIVE on its own. It does these only when the person presses the key.
- Going LIVE from the add-on needs Alt+Shift+G pressed twice. A key held down counts once. Ending still goes through LIVE Studio's own question.
- It asks TikTok for nothing in the background. It asks only when the person presses something.
- Words people read or hear are plain and short. One action per step.

Access for TikTok is not made by, endorsed by or connected with TikTok or ByteDance. TikTok is a trademark of ByteDance.
