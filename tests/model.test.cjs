// node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../extension/model.js');
const R = require('../extension/recipes.js');

const webItem = {
  id: '7000000000000000001', desc: 'Example Tune, a new song', createTime: 1764763200,
  author: { uniqueId: 'example.creator', nickname: 'Sam Example', verified: false },
  stats: { playCount: 640, diggCount: 25, commentCount: 0, shareCount: 5, collectCount: 2 },
  statsV2: { playCount: '640', diggCount: '25', commentCount: '0', shareCount: '5', collectCount: '2', repostCount: '0' },
  video: { duration: 45, playAddr: 'https://v16-webapp-prime.us.tiktok.com/x', subtitleInfos: [{ LanguageCodeName: 'eng-US', Url: 'https://cap/x.vtt', Format: 'webvtt', Source: 'ASR' }] },
  music: { title: 'original sound', authorName: 'Sam Example', original: true },
  isPinnedItem: true,
};
const appItem = {
  aweme_id: '7000000000000000002', desc: '', create_time: 1764720000,
  author: { unique_id: 'someone', nickname: 'Some One' },
  statistics: { play_count: 1200, digg_count: 30, comment_count: 2, share_count: 1, collect_count: 0 },
  video: { duration: 15000, play_addr: { url_list: ['https://a/b.mp4'] } },
};

test('harvest finds web and app items anywhere in a reply', () => {
  const { items } = M.harvest({ status_code: 0, data: { list: [{ item: webItem }], more: { aweme_list: [appItem] } } });
  assert.equal(items.length, 2);
  const [a, b] = items;
  assert.equal(a.id, webItem.id);
  assert.equal(a.stats.views, 640);
  assert.equal(a.captions[0].url, 'https://cap/x.vtt');
  assert.equal(a.url, 'https://www.tiktok.com/@example.creator/video/7000000000000000001');
  assert.equal(b.author.uniqueId, 'someone');
  assert.equal(b.stats.views, 1200);
  assert.equal(b.duration, 15, 'milliseconds become seconds');
  assert.equal(b.playAddr, 'https://a/b.mp4');
});

test('harvest finds comments and their replies', () => {
  const json = { comments: [{ cid: '1', text: 'Love this', user: { nickname: 'Fan', unique_id: 'fan1' }, digg_count: 3, reply_comment_total: 1, create_time: 1764720000, aweme_id: '7000000000000000001', reply_comment: [{ cid: '2', text: 'Thanks!', user: { nickname: 'Sam' }, aweme_id: '7000000000000000001' }] }] };
  const { comments, items } = M.harvest(json);
  assert.equal(items.length, 0);
  assert.equal(comments.length, 2);
  assert.match(M.commentLine(comments[0], { now: 1764720000000 }), /^Fan: Love this\. 3 likes\. 1 reply\./);
});

test('a plain object with an id is not mistaken for a video', () => {
  assert.equal(M.looksLikeItem({ id: '7000000000000000001', title: 'x' }), false);
  assert.equal(M.looksLikeItem({ id: 'abc', desc: 'x', video: {} }), false);
});

test('a video line reads caption, author, numbers, date, length', () => {
  const it = M.normalizeItem(webItem);
  const line = M.itemLine(it, 0, 18, { now: 1764720000000 });
  assert.equal(line, '1 of 18. Example Tune, a new song. by Sam Example, @example.creator. 640 views, 25 likes, 0 comments, 5 shares, 2 saves. Dec 3. 45 seconds. pinned.');
  const mine = M.itemLine(it, 0, 18, { mine: true, now: 1764720000000 });
  assert.ok(!mine.includes('@example.creator'), 'your own list does not repeat your name');
});

test('durations and counts are spoken as words NVDA reads well', () => {
  assert.equal(M.sayDuration(65), '1 minute 5 seconds');
  assert.equal(M.sayDuration(120), '2 minutes');
  assert.equal(M.sayCount(4250, 'view'), '4,250 views');
  assert.equal(M.sayCount(1, 'reply', 'replies'), '1 reply');
});

test('captions parse from WebVTT', () => {
  const cues = M.parseVtt('WEBVTT\n\n\n00:00:00.380 --> 00:00:01.300\nHello, everyone.\n\n00:00:01.301 --> 00:00:04.781\nThis is an example caption.\n');
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello, everyone.');
  assert.ok(Math.abs(cues[1].end - 4.781) < 1e-6);
});

test('the page reader joins labels with their numbers', () => {
  const lines = M.readerLines('Last 7 days\nOverview\nVideo views\n4.1K\n+2.0K\n(95.2%)\nProfile views\n18\n+5\n(38.5%)\nComments\n--\n0\n(--)\nTraffic source\nFor You\n88.4%');
  assert.deepEqual(lines, ['Last 7 days', 'Overview', 'Video views: 4.1K, +2.0K (95.2%)', 'Profile views: 18, +5 (38.5%)', 'Comments: --, 0 (--)', 'Traffic source', 'For You: 88.4%']);
});

test('requests map to the right list names', () => {
  assert.equal(M.sourceName('https://www.tiktok.com/api/recommend/item_list/?x=1', R).name, 'For You');
  assert.equal(M.sourceName('https://www.tiktok.com/api/post/item_list/?x=1', R).byAuthor, true);
  assert.equal(M.isCommentUrl('https://www.tiktok.com/api/comment/list/?aweme_id=1', R), true);
  assert.equal(M.isCommentUrl('https://www.tiktok.com/tiktokstudio/api/web/commentsV2?x', R), true);
});

test('profile facts come from the page data', () => {
  const p = M.profileFrom({ __DEFAULT_SCOPE__: { 'webapp.app-context': { user: { uniqueId: 'example.creator', nickName: 'Sam' } }, 'webapp.user-detail': { userInfo: { user: { uniqueId: 'example.creator', nickname: 'Sam Example', signature: 'Example bio' }, stats: { followerCount: 1200, followingCount: 150, heartCount: 8000, videoCount: 35 } } } } });
  assert.equal(p.me.uniqueId, 'example.creator');
  assert.equal(p.profile.followers, 1200);
  assert.equal(p.profile.videos, 35);
});

test('TikTok Studio comments carry their video, and both are understood', () => {
  const json = { hasMore: false, cursor: '0', comments: [{
    commentId: '7100000000000000001', createTime: 1764763200, hasCreatorLiked: true, likeCount: 1, replyCount: 0, text: 'Great song!',
    user: { nickname: 'Alex Sample', uniqueId: 'alex.sample', uid: '1' },
    item: { itemId: '7000000000000000003', desc: 'A short example video.', playAddr: ['https://v16/x.mp4'], playCount: '2100', likeCount: '40', commentCount: '6', shareCount: '1', favoriteCount: '3', duration: 30 },
  }] };
  const { items, comments } = M.harvest(json);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].videoId, '7000000000000000003');
  assert.equal(comments[0].likedByCreator, true);
  assert.equal(items.length, 1);
  assert.equal(items[0].stats.views, 2100);
  assert.equal(items[0].stats.saves, 3);
  assert.equal(items[0].playAddr, 'https://v16/x.mp4');
});

test('headings and the lines under them', () => {
  const it = M.normalizeItem(webItem);
  assert.equal(M.title(it), 'Example Tune, a new song');
  assert.equal(M.numbersLine(it), '640 views, 25 likes, 0 comments');
  assert.match(M.detailsLine(it, { now: 1764720000000 }), /^By Sam Example, @example\.creator\. 5 shares, 2 saves\. Posted Dec 3\. 45 seconds\. pinned\.$/);
  const long = M.normalizeItem({ ...webItem, desc: 'word '.repeat(60) });
  assert.ok(M.title(long).length <= 121 && M.title(long).endsWith('…'));
});
