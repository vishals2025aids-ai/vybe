import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.API_PORT = '0'
process.env.VYBE_SKIP_DOTENV = '1'
process.env.YOUTUBE_API_KEY = ''
process.env.SPOTIFY_CLIENT_ID = ''
process.env.SPOTIFY_CLIENT_SECRET = ''
process.env.JAMENDO_CLIENT_ID = ''

const realFetch = globalThis.fetch
const requests = []
let failYouTube = false
const response = data => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url)
  requests.push(url)
  if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/search')) {
    if (failYouTube) return new Response('{"error":"mock provider unavailable"}', { status: 503 })
    const tamil = url.searchParams.get('q').includes('Anirudh')
    return response({ items: [{ id: { videoId: tamil ? 'tamil-video' : 'english-video' }, snippet: { title: tamil ? 'Tamil sample track' : 'English sample track', channelTitle: tamil ? 'Anirudh Official' : 'Taylor Swift' , thumbnails: { high: { url: 'https://img.example/cover.jpg' } } } }] })
  }
  if (url.hostname === 'www.googleapis.com' && url.pathname.endsWith('/videos')) return response({ items: [{ id: url.searchParams.get('id').split(',')[0], contentDetails: { duration: 'PT3M30S' } }] })
  if (url.hostname === 'accounts.spotify.com') return response({ access_token: 'mock-token', expires_in: 3600 })
  if (url.hostname === 'api.spotify.com') {
    const tamil = url.searchParams.get('q').includes('Anirudh')
    return response({ tracks: { items: [{ id: tamil ? 'tamil-track' : 'english-track', name: tamil ? 'Tamil streaming result' : 'English streaming result', artists: [{ name: tamil ? 'Anirudh' : 'Taylor Swift' }], album: { name: 'Mock album', images: [{ url: 'https://img.example/album.jpg' }] }, duration_ms: 210000, external_urls: { spotify: `https://open.spotify.com/track/${tamil ? 'tamil-track' : 'english-track'}` } }] } })
  }
  if (url.hostname === 'api.jamendo.com') return response({ results: [{ id: 321, name: 'Licensed independent song', artist_name: 'Independent artist', album_name: 'Free listening', duration: 180, image: 'https://img.example/jamendo.jpg', audio: 'https://stream.example/track', shareurl: 'https://www.jamendo.com/track/321', licenses: { cc_type: 'CC BY' } }] })
  throw new Error(`Unexpected provider request: ${url.href}`)
}

const { server } = await import('../api/server.mjs')
if (!server.listening) await new Promise(resolve => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`
try {
  const status = await (await realFetch(`${base}/api/status`)).json()
  assert.deepEqual(status.providers, { youtube: false, spotify: false, jamendo: false })
  assert.equal(status.audioStorage, false)
  const unavailable = await (await realFetch(`${base}/api/search?q=${encodeURIComponent('Anirudh Tamil')}&language=Tamil`)).json()
  assert.equal(unavailable.language, 'Tamil')
  assert.equal(unavailable.tracks.length, 0)
  assert.equal(unavailable.providers.youtube.ok, false)
  assert.match(unavailable.providers.youtube.message, /not configured/i)
  const productionPage = await realFetch(`${base}/`)
  assert.equal(productionPage.status, 200)
  assert.match(await productionPage.text(), /<div id="root"><\/div>/)

  process.env.YOUTUBE_API_KEY = 'test-youtube-key'
  process.env.SPOTIFY_CLIENT_ID = 'test-spotify-id'
  process.env.SPOTIFY_CLIENT_SECRET = 'test-spotify-secret'
  process.env.JAMENDO_CLIENT_ID = 'test-jamendo-id'
  const configuredStatus = await (await realFetch(`${base}/api/status`)).json()
  assert.deepEqual(configuredStatus.providers, { youtube: true, spotify: true, jamendo: true })

  for (const [query, language, expectedArtist] of [['Anirudh Tamil songs', 'Tamil', 'Anirudh'], ['Taylor Swift English songs', 'English', 'Taylor Swift']]) {
    const result = await (await realFetch(`${base}/api/search?q=${encodeURIComponent(query)}&language=${language}`)).json()
    assert.equal(result.language, language)
    assert.equal(result.tracks.length, 3)
    assert.ok(result.tracks.every(track => track.language === language))
    assert.ok(result.tracks.some(track => track.provider === 'youtube' && track.artist.toLowerCase().includes(expectedArtist.toLowerCase())))
    assert.ok(result.tracks.some(track => track.provider === 'spotify' && track.artist === expectedArtist))
    const royaltyFree = result.tracks.find(track => track.provider === 'jamendo')
    assert.equal(royaltyFree.license, 'CC BY')
    assert.equal(royaltyFree.streamUrl, 'https://stream.example/track')
    assert.equal(result.providers.youtube.ok, true)
    assert.equal(result.providers.spotify.ok, true)
    assert.ok(requests.some(url => url.hostname === 'api.jamendo.com' && url.searchParams.get('lang') === (language === 'Tamil' ? 'ta' : 'en')))
  }
  failYouTube = true
  const partial = await (await realFetch(`${base}/api/search?q=${encodeURIComponent('partial provider outage')}`)).json()
  assert.equal(partial.providers.youtube.ok, false)
  assert.equal(partial.providers.spotify.ok, true)
  assert.ok(partial.tracks.some(track => track.provider === 'spotify'))
  assert.ok(requests.every(url => !/audio|download/i.test(url.pathname)), 'Search requests should only retrieve metadata, not audio.')
  const project = new URL('../', import.meta.url)
  const audioExtensions = new Set(['.mp3', '.wav', '.aac', '.flac', '.m4a', '.ogg', '.opus', '.wma'])
  async function findAudio(directory, relative = '') {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (item.isDirectory() && ['node_modules', '.git'].includes(item.name)) continue
      const next = join(directory, item.name)
      if (item.isDirectory()) { const result = await findAudio(next, join(relative, item.name)); if (result) return result }
      else if (audioExtensions.has(item.name.slice(item.name.lastIndexOf('.')).toLowerCase())) return join(relative, item.name)
    }
    return null
  }
  assert.equal(await findAudio(fileURLToPath(project)), null, 'No local audio files should exist in the project.')
  const appSource = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(appSource, /indexedDB|caches\.open|createObjectURL\s*\(/i, 'The app must not create browser-side audio storage.')
  console.log('Provider API tests passed: Tamil and English metadata search, language priority, partial failure handling, metadata-only requests, and no internal audio files or caches.')
} finally {
  server.close()
  globalThis.fetch = realFetch
}
