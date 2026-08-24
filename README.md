## Changes

Personal fork, maintained independently.

### Recently Played

Replaces the Genres row at the top of the dashboard with a Spotify-style 2x4 grid of what you've actually been playing (album/artist/playlist), backed by a local playback-history store (`recently-played.store.ts`) instead of server-side stats. Falls back to the server's own recently-played sort until enough local history builds up.

### Library fixes

- **Disc/track order**: descending sorts (e.g. release date) no longer reverse the disc/track order within an album. Jellyfin applies one sort direction to every field in a multi-field sort, so results are now re-sorted locally to keep disc/track ascending regardless.
- **Artist album queueing**: playing an artist from a card or list row now queues albums newest-first, matching the order the artist detail page already used instead of raw API order.

## Screenshots

<a href="./media/changes_preview.png"><img src="./media/changes_preview.png" width="49.5%"/></a>

---

## Offline mode

Personal-use addition (Fedora/Linux AppImage build, MPV backend only - web-player fallback is out of scope). Read-only: download + play, no offline editing or conflict resolution.

- **Download**: "Download for offline" on track/album/playlist context menus. Files are saved to `userData/offline-library/{serverId}/` and tracked via `electron-store` (no `better-sqlite3`).
- **Playback**: `use-stream-url.tsx` resolves to the local file automatically when one exists - no network needed.
- **Connectivity**: the app pings the configured Jellyfin server every 30s (renderer-side only). When it's unreachable, the sidebar flips to "Offline" and a `/offline` Downloads page lists everything downloaded and playable.
- **Offline browsing everywhere**: Home, Favorites, Albums, Artists, Album Artists, Playlists and Songs also fall back to the offline library when a server request fails (`src/renderer/api/offline-fallback.ts`), so downloaded content shows up in normal views, not just `/offline`. Downloaded items get a small badge (song rows, album/artist/playlist cards). Cover art is cached locally and served over a custom `feishin-art://` protocol.
- **Cold start offline**: if anything is downloaded, the app opens normally (not `/no-network`) with the offline library serving every view.
- **Reconnect**: existing TanStack Query refetch-on-reconnect handles library/playlist refresh. Downloaded tracks that no longer exist server-side get a warning icon on the Downloads page (no auto-delete).
- **Known gaps**: playlists only show up offline if downloaded via the playlist context menu (membership is recorded at download time); no artist images offline; no storage quota/auto-eviction; offline-fallback list results are always name-sorted regardless of the requested sort.
