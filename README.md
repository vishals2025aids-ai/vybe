# VYBE

A responsive React + Vite music discovery app with YouTube, Spotify, and Jamendo provider integrations, favorites, playlists, search, and genre browsing. Provider results contain metadata and provider IDs only; audio is played through provider embeds or a provider stream URL and is never written to the project or browser storage by VYBE.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Copy `.env.example` to `.env` and add the provider API credentials you have configured.
3. Run `npm install`, then `npm run dev`. This starts the Vite frontend and the local metadata API server.
4. To create a production build, run `npm run build`, then `npm start`; the production server listens on port 8787 by default.

Set `YOUTUBE_API_KEY` for YouTube Data API search, `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` for Spotify metadata, and optionally `JAMENDO_CLIENT_ID` for independent/royalty-free catalog search. `SPOTIFY_MARKET` defaults to `IN`. Credentials remain on the server. With missing credentials, VYBE reports the provider as unavailable and keeps local sample songs available. YouTube plays in the official YouTube IFrame Player; Spotify uses its official embed; Jamendo tracks use the provider's returned stream URL with `preload="none"`. Provider playback may include provider-controlled ads and restrictions.

Favorites, playlists, recent tracks, and provider metadata are stored in browser localStorage. No audio blobs, downloads, or media cache are created by VYBE. Artwork and fonts load from their external providers.

Run `npm run test:providers` for the provider integration checks. They test missing-key behavior, mocked Tamil and English provider responses, partial provider failures, production page serving, and scan for local audio files. Live provider searches and playback require real credentials, network access, and any provider account or playback requirements.
