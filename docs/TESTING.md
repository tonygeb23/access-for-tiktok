# Testing Access for TikTok

Thank you for helping. This guide takes about 30 minutes. You can stop at any point.

Tell us anything that is silent, has the wrong name, is read twice, or makes NVDA slow.

So far, Tony Gebhard tested it in December 2026 on TikTok LIVE Studio and on TikTok's website in Chrome, with NVDA 2026.3.1 (a test version), and it works.

## Before you start

You need:

- Windows 10 or Windows 11.
- NVDA. The website part works with NVDA 2024.1 or later. The LIVE Studio add-on needs NVDA 2025.1 or later.
- Google Chrome, version 137 or later.
- TikTok LIVE Studio, only if you want to test the LIVE Studio add-on.

You do not need a TikTok account for most steps. Steps that need one say so.

Access for TikTok never signs in for you. If a step needs you to be signed in, sign in to TikTok yourself first.

## Install

Both parts are on the project's [Releases page](https://github.com/tonygeb23/access-for-tiktok/releases/latest) on GitHub. Do not download "Source code"; that is for developers. You can install one part or both.

### The website part

1. On the Releases page, download the zip file whose name starts with "AccessForTikTok-extension".
2. Press Ctrl+J. Chrome's Downloads page opens.
3. Press Tab until NVDA says "Show in folder".
4. Press Enter. File Explorer opens, with the zip file selected.
5. Press the Applications key.
6. Choose "Extract All".
7. Press Ctrl+A.
8. Type C:\Access for TikTok
   Chrome runs Access for TikTok from this folder, so do not move or delete it later.
9. Press Enter. Windows extracts the files.
10. Press Alt+Tab until you are back in Chrome.
11. Press Ctrl+L.
12. Type chrome://extensions
13. Press Enter. Chrome opens its Extensions page.
14. Press Tab until NVDA says "Developer mode". NVDA also says whether it is on.
15. If it is off, press Space. NVDA says it is on.
16. Press Tab until NVDA says "Load unpacked, button".
17. Press Enter. A window called "Select the extension directory" opens.
18. Press Alt+D. NVDA says "Address".
19. Type C:\Access for TikTok
20. Press Enter.
21. Press Tab until NVDA says "Select Folder, button".
22. Press Enter. Chrome adds Access for TikTok to its list.

Leave Developer mode on. If you turn it off, Chrome turns Access for TikTok off too.

### The LIVE Studio add-on

1. On the Releases page, download the file that ends in ".nvda-addon".
2. Press Ctrl+J. Chrome's Downloads page opens.
3. Press Enter on the file.
4. NVDA asks whether to install "Access for TikTok LIVE Studio". Choose Yes.
5. NVDA asks to restart. Choose Yes.

## Test the website part

### The accessible view

1. Open Chrome.
2. Press Ctrl+L.
3. Type tiktok.com/explore
4. Press Enter. TikTok's Explore page opens.
5. Wait about five seconds for the page to load.
6. Press Tab. You hear "Access for TikTok: open the accessible view (Alt+Shift+V), button".
7. Press Alt+Shift+V. The accessible view opens. You hear "Menu", a heading.
8. Press Down Arrow. You hear where you are and whether you are signed in, for example "You are on Explore. Not signed in to TikTok."
9. Press Down Arrow until you hear a list of videos, such as "Explore: 16 videos, button". Your number will be different.
10. Press Enter. The list opens. You hear its heading.
11. Press H. You hear the first video's caption. It is a heading and a link.
12. Press Down Arrow. You hear its views, likes and comments. Numbers are said in full, such as "3,312 views", never "3.3K".
13. Press H. You move to the next video.
14. Press Enter on a video's caption. The video page opens. You hear its title as a heading.
15. Press 3 a few times. NVDA moves through the parts of the page: Player, Actions, Description and Comments. Some videos also have Captions.
16. After Comments, press H. Each person's name is a heading, with their comment under it.

### The player

1. On a video page, press 3 until you hear "Player".
2. Press Tab until NVDA says "Player keys". NVDA switches to focus mode.
3. Press Space. The video plays.
4. Press T. You hear how far into the video you are, for example "0:05 of 0:32".
5. Press Right Arrow. The video skips ahead 5 seconds.
6. Press Space. You hear "Paused at" and the time.
7. Press Escape. You go back to the list. If NVDA says "Browse mode" instead, press Escape again.

### The Go to menu

1. Press Alt+Shift+G. The Go to menu opens. You hear "For You (F)".
2. Press Down Arrow. You hear "Following (O)".
3. Press F. You hear "Going to For You", and the For You page opens.

### Reading any page as text

1. Press Alt+Shift+V.
2. Press B until you hear "Read this page as text, button".
3. Press Enter. You hear "This page as text", a heading. The page's words follow.
4. Press Escape until the view closes.

### TikTok's own pages

1. With the view closed, press H. Each video on TikTok's page has a heading with its caption.
2. Press B a few times. TikTok's buttons have names. None should be just "button".

### Help and settings

1. Press Alt+Shift+V.
2. Press B until you hear "Help and settings, button".
3. Press Enter. You hear "Help and settings", a heading. The keys and settings are below it.
4. Press Escape to go back.

### Watching someone's LIVE

1. Press Alt+Shift+G.
2. Press L. TikTok's LIVE page opens.
3. Open any LIVE.
4. Wait a moment. New chat messages are read aloud.
5. Press Alt+Shift+L. You hear "Chat reading off."
6. Press Alt+Shift+L again. You hear "Chat reading on, through NVDA."

### Optional: steps that change your account

These steps like, comment or follow for real. Do them only if you want to, and only on your own account. Sign in to TikTok in Chrome yourself first.

1. Open a video page in the accessible view, as above.
2. Press 3 until you hear "Actions".
3. Press B until you hear "Like" and the number of likes.
4. Press Enter. You hear "Liked." and the number of likes.
5. Press Enter again. You hear "Like removed."
6. Press E until you hear "Write a comment".
7. Press Enter. NVDA switches to focus mode.
8. Type a short comment.
9. Press Tab. You hear "Post comment".
10. Press Enter. You hear "Comment posted." Your comment is now public on that video.

## Test the LIVE Studio add-on

### Without going LIVE

1. Open TikTok LIVE Studio.
2. Go to the studio: the main window, with the Go LIVE button.
3. Press Alt+Shift+H. A window with the list of keys opens.
4. Press Escape to close it.
5. Press Alt+Shift+S. You hear "Not LIVE.", then a line about your computer (CPU and memory), then "LIVE numbers:" and your numbers.
6. Press Tab along the top of the window. You hear, in order: "LIVE title and settings" with your title, "LIVE Center", "Notification center", "Studio Assistant", "Support and feedback", "Settings", "Your account", "Minimize", "Maximize or restore", "Close LIVE Studio". Do not press the last one.
   - You may also hear "Share your LIVE". Do not press it.
   - With unread notifications, you hear "Notification center, 3 unread" (your number).
   - A few buttons get two Tab stops. Both stops press the same button.
7. If NVDA is in focus mode, press NVDA+Space. NVDA says "Browse mode".
8. Press B to move by buttons. You hear names such as "Enhance with effects, makeup, and more", "Sound effects", "Record", "Audio mixer", "Speaker mute, on or off". None should be just "button".
9. Press B until you hear "Audio mixer".
10. Press Enter. The mixer opens. Each source has "Mute or unmute (name)" and "Options for (name)". Its slider says "(name) volume" and a percent.
11. Press Enter on "Audio mixer" again to close it.
12. Press B until you hear "Scene options".
13. Press Enter. You hear a menu: "Rename", "Add theme", "Duplicate scene", and more. "Move to top" says "unavailable".
14. Press Escape.
15. Press B until you hear "LIVE title and settings".
16. Press Enter. You hear "LIVE settings dialog". In it you find: the "LIVE title" box, "Topic", the two cover choices, "About me", "Choose who can watch this LIVE" with its choice, and switches with their names.
17. Press Tab until you hear "Cancel", then press Enter.
18. Press B until you hear "Settings".
19. Press Enter. On each page, the lists, switches and sliders have names, and lists say their choice.
20. Press Tab until you hear "Close dialog", then press Enter.
21. Press Alt+Shift+T. A list of LIVE Studio's Tools opens.
22. Press Escape to close it without opening a tool.
23. Press Alt+Shift+C. You hear "Not reading chat."
24. Press Alt+Shift+C again. You hear "Reading chat aloud."

### Optional: in a LIVE, only on your own account

These steps go LIVE for real, and people may see and hear you. Do them only if you want to, and only on your own account.

1. Hold Alt+Shift+G down for two seconds, then let go. You hear "You are not LIVE. Press Alt+Shift+G again within 4 seconds to go LIVE." once. You do not go LIVE.
2. Wait 5 seconds.
3. Press Alt+Shift+G twice. You hear "Going LIVE." LIVE Studio may show the LIVE settings first.
4. When the LIVE starts, you hear "You are LIVE."
5. Ask someone to type in your chat. Their messages are read aloud.
6. If someone sends a gift, you hear it once, for example "Sam sent Rose x3".
7. Press Alt+Shift+R. You hear the newest message again.
8. Press Alt+Shift+Up Arrow. You hear an older message. Alt+Shift+Down Arrow goes to newer ones.
9. Press Alt+Shift+K. You move to the chat box.
10. Type a message.
11. Press Enter. The message shows in your chat.
12. Press Alt+Shift+M. You hear "Microphone mute pressed.", then LIVE Studio's own message if it shows one.
13. Press Alt+Shift+M again to unmute. Holding the key down switches it only once.
14. Press Alt+Shift+Q. You hear "Quiet." Chat is no longer read aloud, but Alt+Shift+R still reads the newest message.
15. Press Alt+Shift+Q again to hear chat again.
16. If many messages come at once, you hear how many more there were, then the newest three.
17. To end, press Alt+Shift+G twice. You hear "End and Pause menu."
18. Use the arrow keys until you hear "End LIVE".
19. Press Enter. LIVE Studio asks "End streaming?"
20. Press Tab until you hear "End now".
21. Press Enter. You hear "LIVE ended."

## How to report a problem

1. Sign in to GitHub. An account is free.
2. Open [the issue forms](https://github.com/tonygeb23/access-for-tiktok/issues/new/choose).
3. Choose "Something is wrong".
4. Fill it in.

In the form, say:

- What you did, step by step.
- What you heard.
- What you expected to hear.
- Your NVDA version. Press NVDA+N, then choose Help, then About.
- Your Chrome version. In Chrome, press Ctrl+L, type chrome://version and press Enter.
- For the LIVE Studio add-on, your LIVE Studio version.

For the website part, a problem report helps a lot:

1. Press Alt+Shift+V.
2. Press B until you hear "Help and settings, button".
3. Press Enter.
4. Press B until you hear "Copy a problem report".
5. Press Enter. You hear "Problem report copied."
6. Paste it into the form. Read it first, and take out anything you want to keep private.

Never post passwords, stream keys or private messages. Do not post other people's chat messages or names without asking them.

Access for TikTok is not made by, endorsed by or connected with TikTok or ByteDance. TikTok is a trademark of ByteDance.
