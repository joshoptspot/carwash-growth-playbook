// Adds any new YouTube episodes to src/content/episodes, and fills in
// missing Spotify IDs on existing episodes. Runs weekly from GitHub Actions.
import fs from 'node:fs';
import path from 'node:path';

const PLAYLIST = 'PLmW8Eb6a0_CsXiUiBiaP17g20rxl3yHLi';
const SHOW = '4ZtAHnCtlILanAMSypKxuZ';
const DIR = 'src/content/episodes';
const UA = { 'User-Agent': 'Mozilla/5.0' };

const decode = (s) => s
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cleanTitle = (t) => t.replace(/^(episode|ep\.?)\s*\d+\s*:\s*/i, '').trim();
const slugify = (t) => t.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '').split('-').slice(0, 6).join('-');
const q = (s) => JSON.stringify(s);

// Existing episodes
const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.md'));
const eps = files.map((f) => {
  const text = fs.readFileSync(path.join(DIR, f), 'utf8');
  const get = (k) => (text.match(new RegExp(`^${k}:\\s*"?(.*?)"?\\s*$`, 'm')) || [])[1];
  return { file: f, text, title: get('title'), num: Number(get('episodeNumber')),
    date: get('date'), youtubeId: get('youtubeId'), spotify: get('spotifyEpisodeId') };
});
const known = new Set(eps.map((e) => e.youtubeId).filter(Boolean));
const latestDate = eps.map((e) => e.date).sort().pop();
let nextNum = Math.max(...eps.map((e) => e.num)) + 1;

// YouTube playlist feed
const xml = await (await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=${PLAYLIST}`, { headers: UA })).text();
const videos = xml.split('<entry>').slice(1).map((e) => ({
  id: e.match(/<yt:videoId>(.*?)<\/yt:videoId>/)[1],
  title: cleanTitle(decode(e.match(/<title>(.*?)<\/title>/s)[1])),
  date: e.match(/<published>(.*?)<\/published>/)[1].slice(0, 10),
  desc: decode((e.match(/<media:description>(.*?)<\/media:description>/s) || [, ''])[1]),
}));
const fresh = videos.filter((v) => !known.has(v.id) && v.date > latestDate)
  .sort((a, b) => a.date.localeCompare(b.date));

// Spotify show episodes (title -> id)
const spotify = new Map();
try {
  const html = await (await fetch(`https://open.spotify.com/embed/show/${SHOW}`, { headers: UA })).text();
  for (const m of html.matchAll(/"uri":"spotify:episode:([A-Za-z0-9]{22})"[^{}]*?"title":"((?:[^"\\]|\\.)*)"/g)) {
    spotify.set(norm(cleanTitle(JSON.parse(`"${m[2]}"`))), m[1]);
  }
  for (const m of html.matchAll(/"title":"((?:[^"\\]|\\.)*)"[^{}]*?"uri":"spotify:episode:([A-Za-z0-9]{22})"/g)) {
    const k = norm(cleanTitle(JSON.parse(`"${m[1]}"`)));
    if (!spotify.has(k)) spotify.set(k, m[2]);
  }
} catch (e) { console.log('Spotify lookup failed:', e.message); }

// Short description: opening paragraphs of the YouTube description
function summary(desc) {
  const paras = desc.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  let out = '';
  for (const p of paras) {
    if (/^(in this episode|want |text |chapters|i'm josh)/i.test(p) || /^\d+[.)]/.test(p)) break;
    out = out ? `${out} ${p}` : p;
    if (out.length >= 150) break;
  }
  return out.replace(/\s*[—–]\s*/g, ', ');
}

let changed = 0;
for (const v of fresh) {
  const sp = spotify.get(norm(v.title));
  const file = `${String(nextNum).padStart(3, '0')}-${slugify(v.title)}.md`;
  const body = ['---', `title: ${q(v.title)}`, `episodeNumber: ${nextNum}`, `date: ${q(v.date)}`,
    `description: ${q(summary(v.desc) || v.title)}`, `youtubeId: ${q(v.id)}`,
    ...(sp ? [`spotifyEpisodeId: ${q(sp)}`] : []), '---', ''].join('\n');
  fs.writeFileSync(path.join(DIR, file), body);
  console.log(`Added ${file}${sp ? '' : ' (no Spotify yet)'}`);
  nextNum++; changed++;
}

// Backfill Spotify on recent episodes that don't have it yet
for (const e of eps.filter((e) => !e.spotify && e.title)) {
  const sp = spotify.get(norm(e.title));
  if (!sp) continue;
  fs.writeFileSync(path.join(DIR, e.file),
    e.text.replace(/^youtubeId:.*$/m, (l) => `${l}\nspotifyEpisodeId: ${q(sp)}`));
  console.log(`Added Spotify to ${e.file}`); changed++;
}
if (!changed) console.log('No new episodes.');
