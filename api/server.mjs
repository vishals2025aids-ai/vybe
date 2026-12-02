import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.PORT || process.env.API_PORT || 8787);

function loadEnv(path) {
  return readFile(path, 'utf8').then(text => {
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][\w]*)\s*=\s*(.*?)\s*$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }).catch(() => {});
}

const knownTamil = /\b(tamil|anirudh|anirudh ravichander|a\.?\s*r\.?\s*rahman|ar rahman|yuvan|yuvan shankar|ilaiyaraaja|ilayaraja|harris jayaraj|sid sriram|d\.?\s*imman|santhosh narayanan|gv prakash|vijay antony|spb|s\.?\s*p\.?\s*b\.?)\b/i;
const knownEnglish = /\b(english|ed sheeran|taylor swift|the weeknd|weeknd|eminem|imagine dragons|dua lipa|coldplay|adele|bruno mars|billie eilish|ariana grande|drake|rihanna|arctic monkeys|tame impala)\b/i;
function languageFor(text) {
  if (/[\u0B80-\u0BFF]/.test(text) || knownTamil.test(text)) return 'Tamil';
  if (knownEnglish.test(text)) return 'English';
  return 'Other';
}
function duration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
function isoSeconds(value = '') {
  const parts = value.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return parts ? Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0) : 0;
}
async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000), headers: { accept: 'application/json', ...options.headers } });
  if (!response.ok) throw new Error(`Provider returned ${response.status}`);
  return response.json();
}

let spotifyToken = null;
let spotifyTokenExpires = 0;
async function getSpotifyToken() {
  if (spotifyToken && Date.now() < spotifyTokenExpires - 30000) return spotifyToken;
  const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET } = process.env;
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) throw new Error('Spotify API credentials are not configured.');
  const credentials = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64');
  const token = await fetchJson('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { authorization: `Basic ${credentials}`, 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials'
  });
  spotifyToken = token.access_token;
  spotifyTokenExpires = Date.now() + (token.expires_in || 3600) * 1000;
  return spotifyToken;
}

async function searchYouTube(q) {
  if (!process.env.YOUTUBE_API_KEY) throw new Error('YouTube Data API key is not configured.');
  const params = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: '15', q, key: process.env.YOUTUBE_API_KEY });
  const result = await fetchJson(`https://www.googleapis.com/youtube/v3/search?${params}`);
  const ids = (result.items || []).map(item => item.id?.videoId).filter(Boolean);
  let detailMap = new Map();
  if (ids.length) {
    const details = new URLSearchParams({ part: 'contentDetails', id: ids.join(','), key: process.env.YOUTUBE_API_KEY });
    const videos = await fetchJson(`https://www.googleapis.com/youtube/v3/videos?${details}`);
    detailMap = new Map((videos.items || []).map(video => [video.id, isoSeconds(video.contentDetails?.duration)]));
  }
  return (result.items || []).filter(item => item.id?.videoId).map(item => {
    const id = item.id.videoId;
    const title = item.snippet?.title || 'Untitled video';
    const artist = item.snippet?.channelTitle || 'YouTube creator';
    const channel = item.snippet?.channelTitle || '';
    return {
      id: `youtube:${id}`, title, artist, album: 'YouTube video', duration: duration(detailMap.get(id)), art: item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.medium?.url || '',
      provider: 'youtube', providerId: id, language: languageFor(`${q} ${title} ${artist}`), externalUrl: `https://www.youtube.com/watch?v=${id}`
    };
  });
}

async function searchSpotify(q) {
  const token = await getSpotifyToken();
  const params = new URLSearchParams({ q, type: 'track', limit: '15', market: process.env.SPOTIFY_MARKET || 'IN' });
  const result = await fetchJson(`https://api.spotify.com/v1/search?${params}`, { headers: { authorization: `Bearer ${token}` } });
  return (result.tracks?.items || []).map(track => ({
    id: `spotify:${track.id}`, title: track.name, artist: (track.artists || []).map(artist => artist.name).join(', ') || 'Unknown artist',
    album: track.album?.name || 'Unknown album', duration: duration((track.duration_ms || 0) / 1000), art: track.album?.images?.[0]?.url || '',
    provider: 'spotify', providerId: track.id, language: languageFor(`${q} ${track.name} ${(track.artists || []).map(artist => artist.name).join(' ')}`),
    externalUrl: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`
  }));
}

async function searchJamendo(q, language) {
  if (!process.env.JAMENDO_CLIENT_ID) throw new Error('Jamendo API client ID is not configured.');
  const params = new URLSearchParams({ client_id: process.env.JAMENDO_CLIENT_ID, format: 'json', limit: '10', search: q, include: 'licenses', audioformat: 'mp31' });
  if (language === 'Tamil') params.set('lang', 'ta');
  if (language === 'English') params.set('lang', 'en');
  const result = await fetchJson(`https://api.jamendo.com/v3.0/tracks/?${params}`);
  return (result.results || []).map(track => {
    const licenseData = track.licenses;
    const licenses = Array.isArray(licenseData) ? licenseData : licenseData ? [licenseData] : [];
    const license = track.license_ccurl || licenses.map(item => item.cc_type || item.name || item.id).filter(Boolean).join(', ');
    return {
      id: `jamendo:${track.id}`, title: track.name, artist: track.artist_name || 'Independent artist', album: track.album_name || 'Single',
      duration: duration(track.duration), art: track.album_image || track.image || '', provider: 'jamendo', providerId: String(track.id),
      language: languageFor(`${q} ${track.name} ${track.artist_name || ''}`), externalUrl: track.shareurl || `https://www.jamendo.com/track/${track.id}`,
      streamUrl: track.audio || null, license
    };
  });
}

function sendJson(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
  response.end(JSON.stringify(data));
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const server = createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method === 'OPTIONS') { response.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'content-type' }); return response.end(); }
  if (url.pathname === '/api/status') return sendJson(response, 200, {
    providers: { youtube: Boolean(process.env.YOUTUBE_API_KEY), spotify: Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET), jamendo: Boolean(process.env.JAMENDO_CLIENT_ID) },
    audioStorage: false
  });
  if (url.pathname === '/api/search') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 160);
    const language = url.searchParams.get('language') || 'all';
    if (!q) return sendJson(response, 400, { error: 'Enter a song, artist, or album to search.', tracks: [], providers: {} });
    const priorityLanguage = language === 'all' ? languageFor(q) : language;
    const providers = await Promise.allSettled([searchYouTube(q), searchSpotify(q), searchJamendo(q, priorityLanguage)]);
    const names = ['youtube', 'spotify', 'jamendo'];
    const status = {};
    const tracks = [];
    providers.forEach((result, index) => {
      const name = names[index];
      status[name] = result.status === 'fulfilled' ? { ok: true, count: result.value.length } : { ok: false, message: result.reason?.message || 'Provider unavailable.' };
      if (result.status === 'fulfilled') tracks.push(...result.value);
    });
    tracks.sort((a, b) => (priorityLanguage !== 'all' && a.language === priorityLanguage ? -1 : 0) - (priorityLanguage !== 'all' && b.language === priorityLanguage ? -1 : 0));
    return sendJson(response, 200, { tracks, providers: status, language: priorityLanguage });
  }
  if (url.pathname.startsWith('/api/')) return sendJson(response, 404, { error: 'API route not found.' });

  const requested = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const distRoot = join(root, 'dist');
  const file = normalize(join(distRoot, requested));
  const withinDist = relative(distRoot, file);
  if (isAbsolute(withinDist) || withinDist === '..' || withinDist.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) { response.writeHead(403); return response.end('Forbidden'); }
  try {
    const info = await stat(file);
    const target = info.isFile() ? file : join(distRoot, 'index.html');
    response.writeHead(200, { 'content-type': mime[extname(target)] || 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(await readFile(target));
  } catch {
    try {
      const fallback = join(distRoot, 'index.html');
      response.writeHead(200, { 'content-type': mime['.html'], 'cache-control': 'no-store' });
      response.end(await readFile(fallback));
    } catch {
      response.writeHead(404); response.end('Not found. Run npm run build first.');
    }
  }
});

if (process.env.VYBE_SKIP_DOTENV !== '1') {
  await loadEnv(join(root, '.env'));
  await loadEnv(join(root, '../.env'));
}
server.listen(port, process.env.API_HOST || '0.0.0.0', () => console.log(`VYBE API and production server listening on http://localhost:${port}`));
export { server };
