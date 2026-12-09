# Privacy

The short version:

- Access for TikTok has no ads, no sign-up and no tracking.
- What it reads stays on your computer. The one exception is an online voice for LIVE chat, and only if you choose one.
- It never sends anything about you, your TikTok account or your pages to TG Studios.
- Once a day it downloads one small file from tgstudios.app, to stay working when TikTok changes its site.

TikTok's own privacy policy still covers TikTok's website and TikTok LIVE Studio. Access for TikTok does not change what TikTok collects.

This page covers version 0.2.0. If a later version changes any of this, this page changes with it.

## The website part (the browser extension)

This covers it in every browser: Chrome, Brave, Edge and Firefox.

### Where it runs

Only on `www.tiktok.com` and `livecenter.tiktok.com`. It does not run on any other website.

### What it reads

- The data TikTok's own page already receives: videos, comments, numbers, and who is signed in.
- TikTok's page itself, to name its buttons, add headings, and read LIVE chat.

It reads these only inside the TikTok tab. Anything it does not save (see below) is gone when you close the tab.

### What it asks TikTok for

When you open or press something in the view, such as comments, "Load more", search or "Refresh numbers", Access for TikTok asks TikTok for it through TikTok's own page. TikTok sees the same kind of request its own page sends. The view's player plays videos and loads captions from TikTok's own servers.

It never presses anything on your account by itself. Like, Save, Follow, Post comment and Send in LIVE chat happen only when you press them.

### What it saves on your computer

In the browser's storage for the extension:

- Your settings.
- Your TikTok @name and display name, so the view can say who is signed in. It is cleared when TikTok says nobody is signed in.
- The numbers for your own videos, once a day, so the view can say what changed since the day before.
- The last 20 times a page got no data from TikTok: the time, the page address, and the version numbers. This goes into the problem report.
- The latest fix list and any news of a new version, from the daily check.

Until the browser closes, it also keeps a few short notes, such as which place a Go to key is taking you to.

Removing the extension from the browser deletes all of this.

### The clipboard

Access for TikTok writes to the clipboard only when you press a button for it:

- "Share: copy link" copies the video's address.
- "Copy a problem report" copies a report for a bug report. It holds the version numbers, whether you are signed in, the address of the page you are on, which kinds of TikTok data arrived and how many, your last few moves on For You (times and video numbers), and the list of pages that got no data. Your own @name is replaced with "@me". It is never sent anywhere by itself. Read it before you paste it, and remove anything you do not want to share.

### Every connection it makes

1. **TikTok**, as described above, only for what you open or press.
2. **tgstudios.app, once a day.** The first check is a minute after you add the extension. When a page gets no data from TikTok, it checks again sooner, at most once an hour. It downloads one file: `https://tgstudios.app/updates/access-for-tiktok-feed.json`.
   - The request carries nothing about you: no account, no page address, no settings.
   - Like any website, the server sees your internet address, the time, and your browser's name and version.
   - The file can hold an updated list of TikTok's page parts and button names, and news that a new version is out. The list is only names and page parts, never program code.
   - Access for TikTok checks the file with a TG Studios key. If the check fails, the file is ignored.
3. **Voices, only if you choose one.** LIVE chat is read through NVDA unless you change it. If you choose "With a voice on this computer" and pick a voice marked "online", the browser sends the chat text to that voice's maker, such as Google, to be spoken. Voices without "online" stay on your computer.
4. **Links you press.** "Get the new version", "Download TikTok LIVE Studio" and "Open on TikTok" open a page only when you press them.

Every 30 minutes the extension also looks at its own folder on your computer for new files. That is not a connection: nothing leaves your computer.

In Firefox, the daily file is used only for the list of page parts. Firefox's add-on site updates the extension itself.

There are no analytics, no ads and no crash reports.

### Permissions it asks the browser for

- Storage: to keep what is listed above.
- Alarms: for the daily check and the 30-minute look at its own folder.
- Write to the clipboard: for "copy link" and the problem report.
- Scripting: to start itself in TikTok tabs that were already open when it was added or updated.
- Access to `www.tiktok.com`, `livecenter.tiktok.com` and `tgstudios.app`: to work on TikTok, and to download the daily file.

## The LIVE Studio add-on (for NVDA)

- It reads TikTok LIVE Studio's window through NVDA: buttons, LIVE numbers, chat, gifts and alerts. It does not read other programs.
- It keeps recent chat messages in memory, so you can hear them again. They are gone when NVDA restarts.
- It saves only its settings, in NVDA's own settings.
- It makes no connections at all. The Windows voices it can use are the ones on your computer.
- It presses LIVE Studio's buttons only when you press one of its keys. Its Go LIVE key needs two presses, and ending a LIVE still asks you to confirm.

NVDA's own log can hold what NVDA said, including chat. If you attach NVDA's log to a bug report, read it first.

## The Windows program (coming later)

The Windows program is not part of this beta. When it comes:

- It reads, without changing anything: whether NVDA, Chrome and Edge are installed, and their versions; Chrome's and Edge's own settings files, to see whether Access for TikTok was added and to name your browser profiles; and whether NVDA already has the add-on.
- It writes the extension's files to `%LOCALAPPDATA%\TG Studios\Access for TikTok\extension`, and its own settings to `%APPDATA%\TG Studios\Access for TikTok`.
- It installs the add-on only through NVDA's own installer, which asks you first.
- It opens the NVDA, Chrome and Edge download pages only when you press those buttons.

Its connections:

1. Shortly after you open it, at most once a day, it downloads `https://tgstudios.app/updates/access-for-tiktok-app.json`. It does the same when you choose Help, then Check for updates now. The request names the program and its version, for example `AccessForTikTok/0.1.0`. Only an installed copy checks by itself.
2. If that file lists a newer version, the part that installs updates (Velopack) asks `https://tgstudios.app/downloads/access-for-tiktok/` for its list of update files. That request carries the version you have and the program's name. It may also carry a random number that Velopack makes once on your computer, to roll updates out a little at a time.
3. Nothing is downloaded or installed until you say yes.

## Questions

Email info@tonygebhard.me.
