import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'

let youtubeApiPromise
let spotifyApiPromise
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (!youtubeApiPromise) youtubeApiPromise = new Promise(resolve => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT) }
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      document.head.appendChild(script)
    }
  })
  return youtubeApiPromise
}
function loadSpotifyApi() {
  if (window.SpotifyIframeApi) return Promise.resolve(window.SpotifyIframeApi)
  if (!spotifyApiPromise) spotifyApiPromise = new Promise((resolve, reject) => {
    const previous = window.onSpotifyIframeApiReady
    window.onSpotifyIframeApiReady = api => { previous?.(api); window.SpotifyIframeApi = api; resolve(api) }
    let script = document.querySelector('script[src="https://open.spotify.com/embed/iframe-api/v1"]')
    if (!script) { script = document.createElement('script'); script.src = 'https://open.spotify.com/embed/iframe-api/v1'; script.async = true; document.head.appendChild(script) }
    script.addEventListener('error', () => reject(new Error('Spotify Embed API could not be loaded.')), { once: true })
  })
  return spotifyApiPromise
}

export const YouTubeEmbed = forwardRef(function YouTubeEmbed({ videoId, playing, volume, onEnded, onReady, onPlaybackState, onError }, ref) {
  const host = useRef(null)
  const player = useRef(null)
  const ready = useRef(false)
  const playingRef = useRef(playing)
  const volumeRef = useRef(volume)
  const callbacks = useRef({ onEnded, onReady, onPlaybackState, onError })
  playingRef.current = playing
  volumeRef.current = volume
  callbacks.current = { onEnded, onReady, onPlaybackState, onError }
  useImperativeHandle(ref, () => ({
    playVideo: () => { if (ready.current) { player.current?.unMute?.(); player.current?.setVolume?.(Number(volumeRef.current)); player.current?.playVideo?.() } },
    pauseVideo: () => { if (ready.current) player.current?.pauseVideo?.() },
    next: () => player.current?.nextVideo?.(), previous: () => player.current?.previousVideo?.(),
    setVolume: value => { if (ready.current) { if (Number(value) > 0) player.current?.unMute?.(); player.current?.setVolume?.(Number(value)) } },
    getCurrentTime: () => player.current?.getCurrentTime?.() || 0,
    getDuration: () => player.current?.getDuration?.() || 0, seekTo: value => player.current?.seekTo?.(value, true)
  }), [])
  useEffect(() => {
    let disposed = false
    ready.current = false
    loadYouTubeApi().then(YT => {
      if (disposed || !host.current) return
      player.current = new YT.Player(host.current, {
        width: '100%', height: '200', videoId,
        playerVars: { autoplay: 1, controls: 1, enablejsapi: 1, origin: window.location.origin, playsinline: 1, rel: 0 },
        events: {
          onReady: event => {
            ready.current = true
            event.target.unMute?.()
            event.target.setVolume?.(Number(volumeRef.current))
            if (playingRef.current) event.target.playVideo?.()
            callbacks.current.onReady?.(event.target)
          },
          onStateChange: event => {
            if (event.data === YT.PlayerState.ENDED) callbacks.current.onEnded?.()
            if (event.data === YT.PlayerState.PLAYING) callbacks.current.onPlaybackState?.(true)
            if (event.data === YT.PlayerState.PAUSED) callbacks.current.onPlaybackState?.(false)
          },
          onError: event => {
            console.error('YouTube Player error:', event.data)
            callbacks.current.onPlaybackState?.(false)
            callbacks.current.onError?.(event.data)
          }
        }
      })
    }).catch(err => {
      console.error('YouTube IFrame API load error:', err)
      callbacks.current.onPlaybackState?.(false)
      callbacks.current.onError?.('API_LOAD_FAILED')
    })
    return () => { disposed = true; ready.current = false; player.current?.destroy?.(); player.current = null }
  }, [videoId])
  useEffect(() => {
    if (!ready.current || !player.current?.playVideo) return
    if (playing) {
      player.current.unMute?.()
      player.current.setVolume?.(Number(volumeRef.current))
      player.current.playVideo()
    } else {
      player.current.pauseVideo()
    }
  }, [playing, videoId])
  useEffect(() => {
    if (!ready.current || !player.current?.setVolume) return
    if (Number(volume) > 0) player.current.unMute?.()
    player.current.setVolume(Number(volume))
  }, [volume])
  return <div className="provider-embed youtube-embed"><div ref={host} /><a href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`} target="_blank" rel="noreferrer">Open on YouTube ↗</a></div>
})

export const SpotifyEmbed = forwardRef(function SpotifyEmbed({ track, playing, onPlaybackState, onProgress, onEnded, onError }, ref) {
  const host = useRef(null)
  const controller = useRef(null)
  const callbacks = useRef({ onPlaybackState, onProgress, onEnded, onError })
  const ended = useRef(false)
  callbacks.current = { onPlaybackState, onProgress, onEnded, onError }
  useImperativeHandle(ref, () => ({
    play: () => controller.current?.play(), pause: () => controller.current?.pause(), togglePlay: () => controller.current?.togglePlay(),
    restart: () => controller.current?.restart(), seek: seconds => controller.current?.seek(seconds)
  }), [])
  useEffect(() => {
    let disposed = false
    ended.current = false
    loadSpotifyApi().then(api => {
      if (disposed || !host.current) return
      api.createController(host.current, { uri: `spotify:track:${track.providerId}`, width: '100%', height: '152' }, embed => {
        if (disposed) return embed.destroy()
        controller.current = embed
        embed.addListener('playback_started', () => { ended.current = false; callbacks.current.onPlaybackState?.(true) })
        embed.addListener('playback_update', event => {
          const data = event.data || {}
          callbacks.current.onPlaybackState?.(!data.isPaused && !data.isBuffering)
          if (data.duration) callbacks.current.onProgress?.(Math.min(100, data.position / data.duration * 100))
          if (data.duration && data.position >= data.duration - 800 && !ended.current) { ended.current = true; callbacks.current.onEnded?.() }
        })
        if (playing) embed.play()
      })
    }).catch(error => callbacks.current.onError?.(error))
    return () => { disposed = true; controller.current?.destroy?.(); controller.current = null }
  }, [track.providerId])
  useEffect(() => { if (!controller.current) return; if (playing) controller.current.play(); else controller.current.pause() }, [playing, track.providerId])
  return <div className="provider-embed spotify-embed"><div ref={host}/><a href={track.externalUrl} target="_blank" rel="noreferrer">Open in Spotify ↗</a></div>
})

export function JamendoEmbed({ track, playing, volume, onReady, onEnded, onPlaybackState }) {
  const audio = useRef(null)
  useEffect(() => { if (!audio.current) return; audio.current.volume = volume / 100; if (playing) audio.current.play().catch(() => {}); else audio.current.pause() }, [playing, volume, track.id])
  return <div className="provider-embed jamendo-embed"><audio ref={node => { audio.current = node; if (node) onReady?.(node) }} src={track.streamUrl || undefined} controls preload="none" onPlay={()=>onPlaybackState?.(true)} onPause={()=>onPlaybackState?.(false)} onEnded={onEnded} onError={()=>onPlaybackState?.(false)} aria-label={`Jamendo player for ${track.title}`} /><small>Streamed from Jamendo. Playback and licensing follow the provider’s terms.</small><a href={track.externalUrl} target="_blank" rel="noreferrer">Open track and license ↗</a></div>
}
