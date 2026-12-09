# Access for TikTok

Access for TikTok makes TikTok's website and TikTok LIVE Studio usable with the NVDA screen reader.

Version 0.2.0 is a beta. Testers wanted: try it, then tell us what works and what does not. It is free and open source, from TG Studios.

Tony Gebhard tested it in December 2026 on TikTok LIVE Studio and on TikTok's website in Chrome, with NVDA 2026.3.1 (a test version), and it works. Its automatic tests pass in Chrome, Brave and Firefox.

Access for TikTok is not made by, endorsed by or connected with TikTok or ByteDance. TikTok is a trademark of ByteDance.

## Why

TikTok's website and TikTok LIVE Studio are hard or impossible to use with a screen reader. Many buttons have no names, and much of each page is never read. Tony Gebhard, who is blind and uses NVDA, reported this to TikTok several times, with suggested fixes. Nothing changed. So this project makes them usable now, in the open, and anyone can help.

## What it does

- **On TikTok's website, in Chrome or Brave (Firefox coming soon).** A browser extension adds an accessible view on top of any TikTok page. Videos are headings, with their numbers said in full. You get a player with captions as text, comments and replies, search, TikTok Studio posts, comments and analytics, and LIVE chat read aloud. It also names TikTok's unlabeled buttons and adds headings to TikTok's own pages.
- **In TikTok LIVE Studio.** An NVDA add-on names LIVE Studio's buttons and says when you go LIVE, pause and end. It reads chat, gifts and follows aloud, with NVDA or a Windows voice. It adds keys for going LIVE, muting and the Tools.
- **A Windows program, later.** It will check for NVDA and Chrome, set up both parts for you, and keep them up to date. For this beta, you install both parts by hand.

## What you need

- Windows 10 or 11.
- NVDA 2024.1 or later. The LIVE Studio add-on needs NVDA 2025.1 or later.
- Google Chrome 137 or later, or Brave, for the website part. Microsoft Edge should work, but it has not been tested yet.
- Firefox 140 or later: the Firefox version is coming soon, from Firefox's own add-on site.
- TikTok LIVE Studio, for the add-on.

## Install

Both files are on the [Releases page](https://github.com/tonygeb23/access-for-tiktok/releases/latest). Do not download "Source code"; that is for developers. You can install one part or both.

### The website part

1. Download [AccessForTikTok-extension-0.2.0.zip](https://github.com/tonygeb23/access-for-tiktok/releases/latest/download/AccessForTikTok-extension-0.2.0.zip).
2. In Chrome, press Ctrl+J. Chrome's Downloads page opens.
3. Press Tab until you hear "Show in folder", then press Enter. File Explorer opens with the zip selected.
4. Press the Applications key and choose "Extract All".
5. Press Ctrl+A, type `C:\Access for TikTok` and press Enter. Chrome runs Access for TikTok from this folder, so do not move or delete it.
6. Go back to Chrome with Alt+Tab. Press Ctrl+L, type `chrome://extensions` and press Enter.
7. Press Tab until you hear "Developer mode". If it is off, press Space.
8. Press Tab until you hear "Load unpacked", then press Enter.
9. In the folder window, press Alt+D, type `C:\Access for TikTok` and press Enter.
10. Press Tab until you hear "Select Folder", then press Enter.
11. Go to tiktok.com and press Alt+Shift+V. The accessible view opens.

Leave Developer mode on. If you turn it off, Chrome turns Access for TikTok off too.

If a key does nothing, open `chrome://extensions/shortcuts`, find Access for TikTok, and check its keys. Chrome leaves a key empty when another extension already uses it.

In Brave, the address is `brave://extensions`, and in Microsoft Edge, `edge://extensions`. The other steps are the same.

### The LIVE Studio add-on

1. Download [AccessForTikTok-LiveStudio-0.1.0.nvda-addon](https://github.com/tonygeb23/access-for-tiktok/releases/latest/download/AccessForTikTok-LiveStudio-0.1.0.nvda-addon).
2. In Chrome, press Ctrl+J. Chrome's Downloads page opens.
3. Press Enter on `AccessForTikTok-LiveStudio-0.1.0.nvda-addon`.
4. NVDA asks whether to install it. Choose Yes.
5. NVDA asks to restart. Choose Yes.
6. Open TikTok LIVE Studio and press Alt+Shift+H to hear the keys.

[docs/TESTING.md](docs/TESTING.md#install) has the same steps with what NVDA says at each one.

### Updating

The add-on: download the new file and press Enter on it. NVDA asks whether to update it. Choose Yes, then Yes again to restart NVDA.

The website part:

1. Download the new zip.
2. Extract it to `C:\Access for TikTok` again. When Windows asks, choose "Replace the files in the destination".
3. Go to `chrome://extensions` and press "Reload" on the Access for TikTok card.

If you skip step 3, Access for TikTok picks up the new files by itself within about half an hour. It waits while you are using TikTok. Always use the same folder: Chrome treats a new folder as a new extension, and your settings start over.

The accessible view's menu tells you when a new version is out.

## Keys

On TikTok's website:

- Alt+Shift+V: open or close the accessible view.
- Alt+Shift+G: the Go to menu. Press a letter to go there, for example F for For You or S for TikTok Studio.
- Alt+Shift+L: on a LIVE page, turn reading the chat aloud on or off.
- Alt+Shift+N: on a LIVE page, say the viewers and likes.
- Alt+Shift+M: on a LIVE page, say the last chat message again.
- In the view: Escape goes back one step. H moves to the next video. Enter opens it.

The view's "Help and settings" lists every key, and says how to change one in the browser you use. In Chrome, go to `chrome://extensions/shortcuts`; in Brave, `brave://extensions/shortcuts`.

In TikTok LIVE Studio, press Alt+Shift+H for the add-on's keys. They work only while LIVE Studio is in front. The full guide is [livestudio/nvda-addon/doc/en/readme.html](livestudio/nvda-addon/doc/en/readme.html). To open it in NVDA: press NVDA+N, choose Tools, then Add-on Store. Press Ctrl+Tab until you hear "Installed add-ons". Arrow to Access for TikTok LIVE Studio, press the Applications key, then choose Help.

## Report a problem

[Open an issue](https://github.com/tonygeb23/access-for-tiktok/issues/new/choose) and choose a form. You need to be signed in to a free GitHub account. Say what you did, step by step, and what NVDA said.

For the website part, add a problem report. In the accessible view, open "Help and settings" and press "Copy a problem report", then paste it into the form. Read it first: it holds the address of the page you were on.

Never post passwords, private messages, or other people's details.

For a security problem, do not open an issue. See [SECURITY.md](SECURITY.md).

## Help build it

Anyone can help: testing, fixing things when TikTok changes, or making the words clearer.

- [CONTRIBUTING.md](CONTRIBUTING.md): how to set up, test and send a change.
- [docs/TESTING.md](docs/TESTING.md): step-by-step tests to try.
- [docs/DESIGN.md](docs/DESIGN.md): how Access for TikTok works.

## Privacy

No ads, no sign-up and no tracking. Access for TikTok sends nothing about you to TG Studios. [PRIVACY.md](PRIVACY.md) lists everything it reads, keeps and sends.

## Licence

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Tony Gebhard. From TG Studios.
