// Access for TikTok: model.
// Turns whatever JSON TikTok sends into plain videos, comments and profiles.
// It looks for the SHAPE of a video or a comment anywhere in a reply rather
// than trusting one request name, so a renamed request still works.
(function (root) {
  'use strict';

  const num = (v) => {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const first = (...vals) => { for (const v of vals) if (v !== undefined && v !== null && v !== '') return v; return null; };
  const firstUrl = (addr) => {
    if (!addr) return null;
    if (typeof addr === 'string') return addr;
    if (Array.isArray(addr.url_list) && addr.url_list.length) return addr.url_list[0];
    if (Array.isArray(addr.UrlList) && addr.UrlList.length) return addr.UrlList[0];
    return null;
  };

  // Web format: { id, desc, author:{uniqueId}, stats:{playCount}, video:{playAddr} }
  // App/Studio format: { aweme_id, desc, author:{unique_id}, statistics:{play_count}, video:{play_addr:{url_list}} }
  function looksLikeItem(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const id = o.id || o.aweme_id || o.item_id || o.itemId;
    if (!id || !/^\d{8,}$/.test(String(id))) return false;
    const hasDesc = typeof o.desc === 'string' || typeof o.description === 'string';
    const hasMedia = !!(o.video || o.stats || o.statistics || o.statsV2 || o.imagePost || o.image_post_info || o.playAddr || o.playCount !== undefined);
    return hasDesc && hasMedia;
  }

  function normalizeItem(o) {
    const a = o.author && typeof o.author === 'object' ? o.author : {};
    const s = o.statsV2 || o.stats || o.statistics || o.item_stats || o;
    const v = o.video || {};
    const uniqueId = first(a.uniqueId, a.unique_id, o.authorUniqueId, typeof o.author === 'string' ? o.author : null);
    const id = String(first(o.id, o.aweme_id, o.item_id, o.itemId));
    const subs = (v.subtitleInfos || v.subtitle_infos || []).map((x) => ({
      lang: first(x.LanguageCodeName, x.language_code_name, x.LanguageID),
      url: first(x.Url, x.url),
      format: first(x.Format, x.format),
      source: first(x.Source, x.source),
    })).filter((x) => x.url);
    let duration = num(first(v.duration, o.duration));
    if (duration && duration > 3600) duration = Math.round(duration / 1000); // some replies give milliseconds
    const music = o.music || {};
    const isPhoto = !!(o.imagePost || o.image_post_info);
    return {
      id,
      desc: String(first(o.desc, o.description, '') || '').trim(),
      author: {
        uniqueId: uniqueId ? String(uniqueId) : null,
        nickname: first(a.nickname, a.nick_name, null),
        verified: !!a.verified,
        secUid: first(a.secUid, a.sec_uid, null),
      },
      hashtags: (o.textExtra || o.text_extra || []).map((t) => t.hashtagName || t.hashtag_name).filter(Boolean),
      createTime: num(first(o.createTime, o.create_time)),
      duration,
      isPhoto,
      stats: {
        views: num(first(s.playCount, s.play_count, s.view_count)),
        likes: num(first(s.diggCount, s.digg_count, s.like_count, s.likeCount)),
        comments: num(first(s.commentCount, s.comment_count)),
        shares: num(first(s.shareCount, s.share_count)),
        saves: num(first(s.collectCount, s.collect_count, s.favoriteCount)),
        reposts: num(first(s.repostCount, s.repost_count)),
      },
      playAddr: firstUrl(first(v.playAddr, v.play_addr, v.downloadAddr, v.download_addr, Array.isArray(o.playAddr) ? o.playAddr[0] : o.playAddr)),
      captions: subs,
      music: { title: first(music.title, null), author: first(music.authorName, music.author, null), original: !!music.original },
      pinned: !!(o.isPinnedItem || o.is_top),
      private: !!(o.privateItem || o.secret),
      underReview: !!o.isReviewing,
      liked: !!o.digged,
      saved: o.collected === undefined && o.isCollected === undefined ? null : !!(o.collected ?? o.isCollected),
      url: uniqueId ? `https://www.tiktok.com/@${uniqueId}/${isPhoto ? 'photo' : 'video'}/${id}` : `https://www.tiktok.com/video/${id}`,
    };
  }

  function looksLikeComment(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    return !!(o.cid || o.comment_id || o.commentId) && typeof (o.text ?? o.content) === 'string';
  }

  function normalizeComment(o) {
    const u = o.user || o.author || {};
    return {
      id: String(first(o.cid, o.comment_id, o.commentId)),
      text: String(first(o.text, o.content, '')),
      author: {
        uniqueId: first(u.unique_id, u.uniqueId, null),
        nickname: first(u.nickname, u.nick_name, null),
      },
      likes: num(first(o.digg_count, o.diggCount, o.like_count, o.likeCount)),
      replies: num(first(o.reply_comment_total, o.reply_count, o.replyCommentTotal, o.replyCount)),
      createTime: num(first(o.create_time, o.createTime)),
      videoId: first(o.aweme_id, o.item_id, o.awemeId, o.item && o.item.itemId, null),
      parentId: (() => { const p = first(o.reply_id, o.replyId, null); return p && String(p) !== '0' ? String(p) : null; })(),
      likedByCreator: !!(o.is_author_digged || o.hasCreatorLiked),
      pinned: !!o.author_pin || !!o.stick_position,
    };
  }

  // Walk any JSON value and collect items and comments wherever they sit.
  function harvest(json) {
    const items = [];
    const comments = [];
    const seen = new Set();
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 12) return;
      if (seen.has(node)) return;
      seen.add(node);
      if (looksLikeItem(node)) { items.push(normalizeItem(node)); return; }
      if (looksLikeComment(node)) {
        comments.push(normalizeComment(node));
        // replies can sit inside a comment
        if (Array.isArray(node.reply_comment)) for (const r of node.reply_comment) walk(r, depth + 1);
        if (node.item && typeof node.item === 'object') walk(node.item, depth + 1);
        return;
      }
      if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1); return; }
      for (const k of Object.keys(node)) walk(node[k], depth + 1);
    };
    walk(json, 0);
    return { items, comments };
  }

  // Profile header facts, from the page's own baked-in data. The names of its
  // parts come from recipes.hydration when given.
  function profileFrom(json, recipes) {
    try {
      const H = (recipes && recipes.hydration) || {};
      const scope = json[H.scope || '__DEFAULT_SCOPE__'] || json;
      const ud = scope[H.user || 'webapp.user-detail'];
      const app = scope[H.app || 'webapp.app-context'];
      const out = {};
      if (app && app.user && app.user.uniqueId) out.me = { uniqueId: app.user.uniqueId, nickname: app.user.nickName || app.user.nickname || null, secUid: app.user.secUid || null };
      // The page's own data is there but names nobody: signed out.
      else if (app && typeof app === 'object') out.signedOut = true;
      if (ud && ud.userInfo && ud.userInfo.user) {
        const u = ud.userInfo.user;
        const s = ud.userInfo.statsV2 || ud.userInfo.stats || {};
        out.profile = {
          uniqueId: u.uniqueId, nickname: u.nickname, bio: u.signature || '', verified: !!u.verified,
          followers: num(s.followerCount), following: num(s.followingCount), likes: num(s.heartCount ?? s.heart),
          videos: num(s.videoCount), friends: num(s.friendCount),
        };
      }
      return out;
    } catch (_) { return {}; }
  }

  function sourceName(url, recipes) {
    for (const s of recipes.sources) if (url.includes(s.match)) return s;
    return null;
  }

  function isCommentUrl(url, recipes) {
    return recipes.comments.some((m) => url.includes(m));
  }

  // ---------- words NVDA reads ----------
  const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : (many || one + 's')}`;

  // A number TikTok showed rounded ("3.3K") is said as "about 3.3 thousand",
  // never as a made-up exact count.
  function sayAbout(n) {
    const [unit, word] = n >= 1e9 ? [1e9, ' billion'] : n >= 1e6 ? [1e6, ' million'] : n >= 1e3 ? [1e3, ' thousand'] : [1, ''];
    return `about ${(n / unit).toLocaleString('en-US', { maximumFractionDigits: 1 })}${word}`;
  }

  function sayCount(n, one, many, approx) {
    if (n === null || n === undefined) return null;
    if (approx) return `${sayAbout(n)} ${many || one + 's'}`;
    return plural(n, one, many);
  }

  function sayDuration(sec) {
    if (!sec && sec !== 0) return null;
    sec = Math.round(sec);
    const m = Math.floor(sec / 60), s = sec % 60;
    if (!m) return plural(s, 'second');
    return s ? `${plural(m, 'minute')} ${plural(s, 'second')}` : plural(m, 'minute');
  }

  function sayDate(epochSec, now) {
    if (!epochSec) return null;
    const d = new Date(epochSec * 1000);
    const n = now ? new Date(now) : new Date();
    const opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== n.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-US', opts);
  }

  // approx: which numbers TikTok showed rounded, e.g. { views: true }.
  function sayStats(st, approx) {
    const a = approx || {};
    return [
      sayCount(st.views, 'view', null, a.views), sayCount(st.likes, 'like', null, a.likes), sayCount(st.comments, 'comment', null, a.comments),
      sayCount(st.shares, 'share', null, a.shares), sayCount(st.saves, 'save', null, a.saves),
    ].filter(Boolean).join(', ');
  }

  // One line per video, most important first: caption, who, numbers, when, how long.
  function itemLine(it, index, total, opts) {
    opts = opts || {};
    const parts = [];
    parts.push(it.desc ? it.desc : (it.isPhoto ? 'Photo post with no caption' : 'No caption'));
    if (!opts.mine && it.author.uniqueId) parts.push(`by ${it.author.nickname && it.author.nickname !== it.author.uniqueId ? it.author.nickname + ', ' : ''}@${it.author.uniqueId}`);
    const st = sayStats(it.stats, it.approx);
    if (st) parts.push(st);
    const when = sayDate(it.createTime, opts.now);
    if (when) parts.push(when);
    const len = sayDuration(it.duration);
    if (len && !it.isPhoto) parts.push(len);
    const flags = [it.pinned && 'pinned', it.private && 'private', it.underReview && 'under review', it.isPhoto && 'photos'].filter(Boolean);
    if (flags.length) parts.push(flags.join(', '));
    return (index !== undefined ? `${index + 1} of ${total}. ` : '') + parts.join('. ') + '.';
  }

  // The short line under a video's heading: the three numbers people ask for first.
  function numbersLine(it) {
    const a = it.approx || {};
    const s = [sayCount(it.stats.views, 'view', null, a.views), sayCount(it.stats.likes, 'like', null, a.likes), sayCount(it.stats.comments, 'comment', null, a.comments)].filter(Boolean).join(', ');
    return s.charAt(0).toUpperCase() + s.slice(1); // it starts a sentence: "About 3.3 thousand views"
  }

  // The line after that: who, when, how long, and anything unusual.
  function detailsLine(it, opts) {
    opts = opts || {};
    const parts = [];
    if (!opts.mine && it.author.uniqueId) parts.push(`By ${it.author.nickname && it.author.nickname !== it.author.uniqueId ? it.author.nickname + ', ' : ''}@${it.author.uniqueId}`);
    const a = it.approx || {};
    const more = [sayCount(it.stats.shares, 'share', null, a.shares), sayCount(it.stats.saves, 'save', null, a.saves)].filter(Boolean).join(', ');
    if (more) parts.push(more);
    const when = sayDate(it.createTime, opts.now);
    if (when) parts.push(`Posted ${when}`);
    const len = sayDuration(it.duration);
    if (len && !it.isPhoto) parts.push(len);
    const flags = [it.pinned && 'pinned', it.private && 'private', it.underReview && 'under review', it.isPhoto && 'photos'].filter(Boolean);
    if (flags.length) parts.push(flags.join(', '));
    return parts.join('. ') + (parts.length ? '.' : '');
  }

  // A caption short enough to be a heading. The full caption is shown on the video page.
  function title(it, max) {
    max = max || 120;
    let t = (it.desc || '').replace(/\s+/g, ' ').trim();
    if (!t) return it.isPhoto ? 'Photo post with no caption' : (it.author.uniqueId ? `Video by @${it.author.uniqueId}, no caption` : 'No caption');
    if (t.length > max) t = t.slice(0, max).replace(/\s+\S*$/, '') + '…';
    return t;
  }

  function commentLine(c, opts) {
    const who = c.author.nickname || (c.author.uniqueId ? '@' + c.author.uniqueId : 'Someone');
    const bits = [`${who}: ${c.text}`];
    if (c.likes) bits.push(sayCount(c.likes, 'like'));
    if (c.replies) bits.push(sayCount(c.replies, 'reply', 'replies'));
    const when = sayDate(c.createTime, opts && opts.now);
    if (when) bits.push(when);
    return bits.join('. ') + '.';
  }

  // WebVTT captions to a list of { start, end, text }.
  function parseVtt(text) {
    const cues = [];
    const toSec = (t) => { const p = t.trim().split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    for (const block of String(text).replace(/\r/g, '').split(/\n\n+/)) {
      const lines = block.split('\n');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->');
      const t = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (t) cues.push({ start: toSec(a), end: toSec(b.split(' ').filter(Boolean)[0]), text: t });
    }
    return cues;
  }

  // Turn a page's visible text into readable lines: a label followed by its
  // numbers becomes one line ("Video views: 3.3K, +3.2K (2,524.8%)").
  function readerLines(text) {
    const raw = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
    const numeric = /^([+\-−$€£]?\s?[\d.,]+\s?[KMBkmb%]?|\((--|[^)]*%)\)|--|[+\-−]?\d+(\.\d+)?%)$/;
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const line = raw[i];
      if (!numeric.test(line)) {
        const nums = [];
        while (i + 1 < raw.length && numeric.test(raw[i + 1])) nums.push(raw[++i]);
        out.push(nums.length ? `${line}: ${nums.join(', ').replace(/, \(/g, ' (')}` : line);
      } else {
        out.push(line);
      }
    }
    // drop immediate repeats (TikTok often prints a label twice)
    return out.filter((l, i) => l !== out[i - 1]);
  }

  const api = { looksLikeItem, normalizeItem, looksLikeComment, normalizeComment, harvest, profileFrom, sourceName, isCommentUrl, sayCount, sayDuration, sayDate, sayStats, itemLine, numbersLine, detailsLine, title, commentLine, parseVtt, readerLines };
  root.TTA_MODEL = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
