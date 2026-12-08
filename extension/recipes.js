// Access for TikTok: recipes.
// Everything here is DATA about TikTok's website: which requests carry which
// lists, what TikTok's own unlabeled buttons do, and which bits of the page are
// headings. When TikTok changes its site, this is the part that changes. A newer
// copy can arrive from the update feed (see background.js) without reinstalling.
(function (root) {
  'use strict';
  const RECIPES = {
    version: '2026.12.08.1',

    // Where a captured list came from, matched against the request path.
    // First match wins. "mine" marks lists that are always your own posts.
    sources: [
      { match: '/api/recommend/item_list', name: 'For You' },
      { match: '/api/preload/item_list', name: 'For You' },
      { match: '/api/prefetch/explore/item_list', name: 'Suggested videos' },
      { match: '/api/following/item_list', name: 'Following' },
      { match: '/api/friends/item_list', name: 'Friends' },
      { match: '/api/explore/item_list', name: 'Explore' },
      { match: '/api/search/', name: 'Search results' },
      { match: '/api/related/item_list', name: 'Related videos' },
      { match: '/api/favorite/item_list', name: 'Favorites' },
      { match: '/api/user/collect', name: 'Favorites' },
      { match: '/api/repost/item_list', name: 'Reposts' },
      { match: '/api/liked/item_list', name: 'Liked videos' },
      { match: '/api/music/item_list', name: 'Videos with this sound' },
      { match: '/api/challenge/item_list', name: 'Videos with this hashtag' },
      { match: '/api/post/item_list', name: 'Profile videos', byAuthor: true },
      { match: '/api/item/detail', name: 'This video' },
      { match: '/tiktok/creator/manage/item_list', name: 'My posts (Studio)', mine: true },
      { match: '/tiktokstudio/api/web/comments', name: 'My videos with new comments', mine: true },
      { match: 'hydration:', name: 'This page' },
    ],

    // Comment lists, matched against the request path.
    comments: ['/api/comment/list', '/api/comment/list/reply', '/tiktokstudio/api/web/comments', '/comment/'],

    // Where "Load more" keeps its place: a request path (first match wins), the
    // name the place is kept under, and the request's id parameter. These must
    // agree with the id parameters in "api" below.
    cursors: [
      { match: '/comment/list/reply', key: 'replies', param: 'comment_id' },
      { match: '/comment/list', key: 'comments', param: 'aweme_id' },
      { match: '/post/item_list', key: 'posts', param: 'secUid' },
      { match: '/api/search/', key: 'search', param: 'keyword' },
    ],

    // The data TikTok bakes into each page: the object holding it, and the parts
    // that say who is signed in and whose profile this is.
    hydration: { scope: '__DEFAULT_SCOPE__', app: 'webapp.app-context', user: 'webapp.user-detail' },

    // Requests the "Refresh numbers" button may repeat, by view. Only lists
    // whose request brings the same videos back belong here (not For You or
    // Following). Profile lists ("My videos", "Videos by @name") are asked for
    // again through api.userPosts from their first page instead.
    refresh: {
      'My posts (Studio)': '/tiktok/creator/manage/item_list',
    },

    // Names for TikTok's own unlabeled controls, keyed by their data-e2e value.
    // Anything not listed gets a name made from its data-e2e or data-tt value.
    labels: {
      'tiktok-logo': 'TikTok home',
      'search-box-button': 'Search',
      'upload-icon': 'Upload',
      'inbox-icon': 'Inbox',
      'profile-icon': 'Profile menu',
      'nav-more-menu': 'More',
      'nav-search-icon': 'Search',
      'like-icon': 'Like',
      'browse-like-icon': 'Like',
      'comment-icon': 'Comments',
      'browse-comment-icon': 'Comments',
      'share-icon': 'Share',
      'browse-share-icon': 'Share',
      'undefined-icon': 'Save to Favorites',
      'favorite-icon': 'Save to Favorites',
      'video-music': 'Sound',
      'arrow-right': 'Next video',
      'arrow-left': 'Previous video',
      'browse-close': 'Close video',
      'video-mute': 'Mute or unmute',
      'video-play': 'Play or pause',
      'share-btn': 'Share profile',
      'settings-entrance': 'Settings',
      'edit-profile-entrance': 'Edit profile',
      'promote-post-entrance': 'Promote',
      'follow-button': 'Follow',
      'feed-follow': 'Follow',
      'browse-follow': 'Follow',
      'comment-emoji-icon': 'Emoji',
      'comment-at-icon': 'Mention someone',
      'comment-post': 'Post comment',
      'inbox-notifications': 'Notifications',
      'dm-total-unread-count': 'Unread messages',
      'room-chat-send-btn': 'Send message',
      'room-chat-emoji-btn': 'Emoji',
      'room-chat-like-btn': 'Like the LIVE',
      'room-header-follow-btn': 'Follow',
      'room-header-share-btn': 'Share this LIVE',
      'more-action-button': 'Message options',
      'volume-icon': 'Mute or unmute',
      'fullscreen-icon': 'Full screen',
      'player-settings': 'Video quality',
      'play-icon': 'Play or pause',
      'feed-navigation-next': 'Next video',
      'feed-navigation-prev': 'Previous video',
    },

    // Names for TikTok Studio's unlabeled controls, keyed by their data-tt value.
    labelsTT: {
      'Sidebar_UploadEntrance_Button': 'Upload a video',
      'Sidebar_Sidebar_a': 'Back to TikTok',
      'Header_NewHeader_Clickable': 'Account menu',
      'components_ActionCell_Clickable': 'More actions',
      'components_SearchBar_TUXTextInput': 'Search your posts',
    },

    // Image descriptions that say nothing. Images carrying these are treated as
    // decoration, and the control around them gets a real name instead.
    emptyAlt: '^(no description available|image|picture|photo|icon|button|graphic|null|undefined)?$',

    // Video cards on TikTok's own pages. Each gets a real heading (the caption,
    // as a link that opens the accessible video page) and a line with the numbers.
    cards: [
      { selector: 'article[data-e2e="recommend-list-item-container"]', level: 2, noisy: '[data-e2e="feed-video"]', noisyLabel: 'Full screen', feed: true },
      { selector: '[data-e2e="user-post-item"]', level: 3 },
      { selector: '[data-e2e="user-liked-item"]', level: 3 },
      { selector: '[data-e2e="favorites-item"]', level: 3 },
      { selector: '[data-e2e="repost-item"]', level: 3 },
      { selector: '[data-e2e="search_top-item"]', level: 3 },
      { selector: '[data-e2e="search_video-item"]', level: 3 },
      { selector: '[data-e2e="search-common-link"]', level: 3 },
      { selector: '[data-e2e="explore-item"]', level: 3 },
      { selector: '[data-e2e="challenge-item"]', level: 3 },
      { selector: '[data-e2e="music-item"]', level: 3 },
    ],
    // Where a card keeps its video id, tried in order.
    cardIdFrom: ['a[href*="/video/"]', 'a[href*="/photo/"]', '[id^="xgwrapper-"]'],
    // A card's view count, used until TikTok's own data for that video arrives.
    cardViews: '[data-e2e="video-views"]',

    // TikTok Studio's posts table: one row per post.
    studioRows: {
      row: '[data-tt="components_RowLayout_FlexRow"]',
      mustHave: '[data-tt="components_ActionCell_Clickable"]',
      link: 'a[href*="/video/"], a[href*="/photo/"]',
      columns: '[data-tt="components_PostTableHeader_TUXText"]',
    },

    // For You shows ONE action bar, for whichever video is playing.
    feedBar: {
      bar: ['[data-e2e="anchoring-engagement-vertical"]', '[class*="SectionActionBar"]'],
      like: ['[data-e2e="like-count"]', '[data-e2e="like-icon"]'],
      likeCount: ['[data-e2e="like-count"]'],
      saveCount: ['[data-e2e="favorite-count"]', '[data-e2e="undefined-count"]'],
      comments: ['[data-e2e="comment-count"]', '[data-e2e="comment-icon"]'],
      save: ['[data-e2e="favorite-count"]', '[data-e2e="undefined-icon"]', '[data-e2e="favorite-icon"]'],
      share: ['[data-e2e="share-count"]', '[data-e2e="share-icon"]'],
      follow: ['[data-e2e="feed-follow"]', '[data-e2e="follow-button"]', '[data-e2e="browse-follow"]'],
    },

    // The For You feed itself: the box that scrolls a video per screen, TikTok's
    // own next and previous buttons, and where an item keeps its place number.
    feed: {
      scroller: ['#column-list-container', '[class*="DivColumnListContainer"]'],
      next: ['[data-e2e="feed-navigation-next"]', '[data-e2e="arrow-right"]'],
      prev: ['[data-e2e="feed-navigation-prev"]', '[data-e2e="arrow-left"]'],
      indexFrom: '([0-9]+)$',
    },

    // LIVE rooms (tiktok.com/@name/live): the chat and the room's controls.
    live: {
      room: '^/@[^/]+/live',
      container: ['[data-e2e="live-chat-container"]', '[data-e2e="public-screen-container"]', '[data-e2e="live-second-screen-container"]'],
      chat: '[data-e2e="chat-message"]',
      name: '[data-e2e="message-owner-name"]',
      messageMenu: '[data-e2e="more-action-button"]',
      // Follows and shares; joins (enter-message); and rows with a viewer's name but
      // no data-e2e of their own, which is how gifts come (December 2026). "kinds"
      // below tells them apart by their words.
      social: '[data-e2e="social-message"], [data-e2e="enter-message"], [data-index] > div:not([data-e2e]):has([data-e2e="message-owner-name"]):not(:has([data-e2e="chat-message"], [data-e2e="social-message"], [data-e2e="enter-message"]))',
      gift: '[data-e2e="gift-message"], [data-e2e="chat-gift-message"]',
      kinds: { follow: 'followed', join: '\\bjoined\\b', share: '\\bshared\\b', like: '\\b(liked|tapped)\\b', gift: '\\bsent\\b' },
      hostName: '[data-e2e="room-header-anchor-name"]',
      likes: '[data-e2e="room-header-like-count"]',
      // The chat box is itself contenteditable="plaintext-only" (December 2026).
      input: ['[data-e2e="room-chat-input-field"][contenteditable]:not([contenteditable="false"])', '[data-e2e="room-chat-input-field"] [contenteditable]:not([contenteditable="false"])', '[data-e2e="room-chat-input-field"] textarea', '[data-e2e="room-chat-input-field"]'],
      send: ['[data-e2e="room-chat-send-btn"]'],
      // What TikTok shows when you must sign in first (pressing Send while signed out).
      loginPrompt: ['[data-e2e="login-modal"]', '#loginContainer'],
      like: ['[data-e2e="room-chat-like-btn"]'],
      follow: ['[data-e2e="room-header-follow-btn"]'],
    },
    // A LIVE room's viewer count, read from the page's text ("Viewers · 1.2K"),
    // unless live.viewers is given a list of selectors for it.
    liveViewersText: 'Viewers\\s*\\u00b7\\s*([\\d.,]+[KMB]?)',
    // A LIVE room's @name, from its address (group 1). Keep it in step with live.room.
    liveHostFrom: '^/@([^/]+)/live',

    // TikTok's own buttons on a video page, for Like, Save and Follow.
    actions: {
      like: ['[data-e2e="like-icon"]', '[data-e2e="browse-like-icon"]'],
      likeCount: ['[data-e2e="like-count"]', '[data-e2e="browse-like-count"]'],
      save: ['[data-e2e="undefined-icon"]', '[data-e2e="favorite-icon"]', '[data-e2e="browse-favorite-icon"]'],
      saveCount: ['[data-e2e="undefined-count"]', '[data-e2e="favorite-count"]', '[data-e2e="browse-favorite-count"]'],
      // TikTok's sign-in window, which a Like, Save, Follow or comment opens when you are signed out.
      loginPrompt: ['[data-e2e="login-modal"]', '#loginContainer'],
      follow: ['[data-e2e="browse-follow"]', '[data-e2e="follow-button"]', '[data-e2e="feed-follow"]'],
      commentBox: ['[data-e2e="comment-input"] [contenteditable="true"]', '[data-e2e="comment-input"]', 'div[contenteditable="true"]'],
      commentPost: ['[data-e2e="comment-post"]'],
    },

    // Requests the view may ask TikTok's own page to make (TikTok signs them).
    // {placeholders} are filled in; the page's usual browser details are added.
    api: {
      comments: '/api/comment/list/?aweme_id={id}&count=20&cursor={cursor}',
      replies: '/api/comment/list/reply/?item_id={id}&comment_id={cid}&count=20&cursor={cursor}',
      userPosts: '/api/post/item_list/?secUid={secUid}&count=30&cursor={cursor}&coverFormat=2',
      itemDetail: '/api/item/detail/?itemId={id}',
      search: '/api/search/item/full/?keyword={q}&offset={offset}&count=20',
    },
    // Browser details copied from TikTok's own recent requests onto ours.
    apiKeep: ['WebIdLastTime', 'aid', 'app_language', 'app_name', 'browser_language', 'browser_name', 'browser_online', 'browser_platform', 'browser_version', 'channel', 'cookie_enabled', 'data_collection_enabled', 'device_id', 'device_platform', 'focus_state', 'history_len', 'is_fullscreen', 'is_page_visible', 'language', 'odinId', 'os', 'priority_region', 'referer', 'region', 'screen_height', 'screen_width', 'tz_name', 'user_is_login', 'verifyFp', 'webcast_language'],

    // Parts of TikTok's page that should be headings, so NVDA's H key finds them.
    // "except": while For You's videos are on the page, parts inside these stay
    // as they are. For You shows the playing video's caption a second time,
    // outside the videos, and each video already has its own heading.
    headings: [
      { selector: '[data-e2e="user-title"]', level: 1 },
      { selector: '[data-e2e="browse-video-desc"]', level: 2, except: '[data-e2e="anchoring-chrome-host"], [data-e2e="anchoring-description-layer"]' },
      { selector: '[data-e2e="video-desc"]', level: 2, except: '[data-e2e="anchoring-chrome-host"], [data-e2e="anchoring-description-layer"]' },
      { selector: '[data-e2e="search-card-desc"]', level: 3 },
      { selector: '[data-e2e="comment-level-1"]', level: 4 },
    ],

    // Pages where TikTok should send a list of videos. If none arrives, the
    // health check says so, because TikTok has probably changed something.
    expectVideos: ['^/$', '^/foryou', '^/following', '^/explore', '^/@[^/]+/?$', '^/search', '^/@[^/]+/video/', '^/tiktokstudio/content'],

    // Places on TikTok the menu can jump to.
    places: {
      forYou: 'https://www.tiktok.com/foryou',
      friends: 'https://www.tiktok.com/friends',
      profile: 'https://www.tiktok.com/profile',
      messages: 'https://www.tiktok.com/messages',
      settings: 'https://www.tiktok.com/setting',
      studioHome: 'https://www.tiktok.com/tiktokstudio',
      following: 'https://www.tiktok.com/following',
      explore: 'https://www.tiktok.com/explore',
      search: 'https://www.tiktok.com/search?q=',
      studioPosts: 'https://www.tiktok.com/tiktokstudio/content',
      studioAnalytics: 'https://www.tiktok.com/tiktokstudio/analytics',
      studioComments: 'https://www.tiktok.com/tiktokstudio/comment',
      studioUpload: 'https://www.tiktok.com/tiktokstudio/upload',
      live: 'https://www.tiktok.com/live',
      myLive: 'https://www.tiktok.com/@{me}/live',
      liveProducer: 'https://livecenter.tiktok.com/producer',
      liveCenter: 'https://livecenter.tiktok.com/',
      liveRealtime: 'https://livecenter.tiktok.com/realtime',
      liveStudioDownload: 'https://www.tiktok.com/studio/download',
    },
  };

  root.TTA_RECIPES = RECIPES;
  if (typeof module !== 'undefined' && module.exports) module.exports = RECIPES;
})(typeof globalThis !== 'undefined' ? globalThis : this);
