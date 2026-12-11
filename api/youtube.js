// Runs on Vercel's server. The API key lives in the YOUTUBE_API_KEY environment variable, never in the page.
const CHANNEL = 'UCedB4-A5wjCsXPlclRIFPGQ';
const BASE = 'https://www.googleapis.com/youtube/v3/';

async function yt(path, params) {
  const u = new URL(BASE + path);
  Object.entries({ ...params, key: process.env.YOUTUBE_API_KEY }).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await fetch(u);
  if (!r.ok) throw new Error(path + ' failed with status ' + r.status);
  return r.json();
}

async function videoIds(playlist, max) {
  const out = [];
  let token;
  while (out.length < max) {
    const d = await yt('playlistItems', { part: 'contentDetails', playlistId: playlist, maxResults: 50, ...(token && { pageToken: token }) });
    out.push(...d.items.map((i) => i.contentDetails.videoId));
    token = d.nextPageToken;
    if (!token) break;
  }
  return out.slice(0, max);
}

async function details(ids, kind) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const d = await yt('videos', { part: 'snippet,statistics', id: ids.slice(i, i + 50).join(',') });
    d.items.forEach((v) => {
      const t = v.snippet.thumbnails;
      out.push({
        id: v.id,
        title: v.snippet.title,
        date: v.snippet.publishedAt,
        thumb: (t.medium || t.default).url,
        views: v.statistics.viewCount !== undefined ? Number(v.statistics.viewCount) : null,
        url: (kind === 'short' ? 'https://www.youtube.com/shorts/' : 'https://www.youtube.com/watch?v=') + v.id,
      });
    });
  }
  return out.sort((a, b) => new Date(b.date) - new Date(a.date));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.YOUTUBE_API_KEY) return res.status(503).json({ error: 'YOUTUBE_API_KEY is not set on the server' });
  try {
    const c = await yt('channels', { part: 'statistics,contentDetails', id: CHANNEL });
    const ch = c.items && c.items[0];
    if (!ch) throw new Error('Channel not found');
    const s = ch.statistics;
    const id = CHANNEL.slice(2);

    // YouTube keeps a long-videos list (UULF) and a Shorts list (UUSH) for every channel.
    // This avoids guessing Shorts by video length.
    let videos = [];
    let shorts = [];
    let shortsOk = true;
    try { videos = await details(await videoIds('UULF' + id, 150), 'video'); } catch (e) { videos = []; }
    if (!videos.length) {
      videos = await details(await videoIds(ch.contentDetails.relatedPlaylists.uploads, 150), 'video');
      shortsOk = false;
    }
    if (shortsOk) {
      try { shorts = await details(await videoIds('UUSH' + id, 50), 'short'); } catch (e) { shortsOk = false; }
    }

    const top = [...videos, ...shorts].filter((v) => v.views !== null).sort((a, b) => b.views - a.views).slice(0, 3);

    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({
      updated: new Date().toISOString(),
      stats: {
        subscribers: s.hiddenSubscriberCount ? null : Number(s.subscriberCount),
        views: Number(s.viewCount),
        videos: Number(s.videoCount),
      },
      videos: videos.slice(0, 24),
      shorts: shortsOk ? shorts.slice(0, 24) : null,
      top,
    });
  } catch (e) {
    res.status(502).json({ error: 'Could not load YouTube data' });
  }
};
