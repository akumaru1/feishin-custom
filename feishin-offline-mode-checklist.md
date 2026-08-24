# Feishin Offline Mode — Personal Build Checklist

## Project goal
Modify this local Feishin checkout (Electron + React + MPV, Jellyfin client) to add:
1. Download tracks/albums/playlists from Jellyfin for offline playback.
2. Play downloaded tracks with no network connection.
3. When online again, sync playlists/library state from Jellyfin server.

Scope: **personal use only** - no PR, no public fork, no upstream divergence docs.
**Read-only offline**: download + play only, no offline editing/sync-back, no conflict resolution.
Target platform: Fedora/Linux desktop build (AppImage) only - don't worry about mac/Windows.
Player backend: MPV only (that's what's actually used) - the web-player fallback path is out of scope.

---

## Phase 0: Orientation (done)

- [x] Confirmed process boundary: renderer has no FS access, all native work lives in main,
      exposed via `window.api` (`src/preload/index.ts`). See `docs/agents/architecture.md`.
- [x] Confirmed MPV runs in main process via `node-mpv` over a socket
      (`src/main/features/core/player/index.ts`) - accepts local file paths natively, no
      custom protocol handler needed.
- [x] Confirmed single injection point for playback URL resolution:
      `src/renderer/features/player/audio-player/hooks/use-stream-url.tsx`
      (`useSongUrl` / `getSongUrl`), used by `mpv-player.tsx`.
- [x] Confirmed `electron-store` is already a dependency, used for main-process settings
      persistence - reuse it instead of adding `better-sqlite3`.

---

## Phase 1: Local storage layer

- [x] Use `electron-store` for a `downloaded-tracks` store: map of
      `jellyfin_item_id -> { localFilePath, fileSize, downloadedAt, serverId }`
      (`src/main/features/core/offline/index.ts`, store name `offline-tracks`, keyed by
      `serverId::itemId` to avoid cross-server id collisions)
- [x] Store local files at `userData/offline-library/{serverId}/{itemId}.{ext}`
- [x] Add `window.api.offline.*` IPC module (list, get, remove, isDownloaded) following the
      existing preload module pattern (`src/preload/offline.ts`, wired into `src/preload/index.ts`)

---

## Phase 2: Download

- [x] Find the Jellyfin raw-download endpoint (original file, not transcode) - already existed
      as `api.controller.getDownloadUrl` (`/items/{id}/download`), reused as-is
- [x] Main-process download function: fetch -> stream to disk -> write entry to the
      `electron-store` map (`downloadOne` in `src/main/features/core/offline/index.ts`)
- [x] Simple sequential/low-concurrency queue (no need for a robust job system - it's one user)
      - single promise chain, one download at a time
- [x] Progress reporting to renderer via IPC event (basic % is fine) - `offline-download-progress`
- [x] Clean up partial file on failure/cancel - `rm` on catch, `AbortController` per item for cancel
- [x] "Download for offline" action on track / album / playlist context menus -
      `download-offline-action.tsx`, wired into song, playlist-song, album, and playlist menus

---

## Phase 3: Playback source resolution

- [x] In `use-stream-url.tsx`: before calling `getStreamUrl`, check the offline store for
      `song.id` (+ `song._serverId`); if present, resolve to the local file path instead -
      shared `resolveSongUrl` helper used by both `useSongUrl` and `getSongUrl`, so MPV
      queue population and the waveform display both pick up offline files for free
- [ ] Manual test: download an album, disconnect network, play it fully

---

## Phase 4: Connectivity detection

- [x] Periodic ping against the configured Jellyfin server (not generic internet check) -
      `useIsServerOnline` in `src/renderer/features/offline/hooks/use-offline.ts`, a 30s
      TanStack `refetchInterval` on `controller.getServerInfo`
- [x] ~~Expose connectivity state to renderer via IPC~~ - **skipped the IPC**: the only consumer is
      the UI, so the poll lives in the renderer. No main-process pinger, and the web build gets it
      for free. Move to main only if something there ever needs the state.
- [x] When unreachable, fall back to downloaded content - the *existing* library views are still
      server-query bound (making them offline-aware means reimplementing the whole list data layer).
      Instead there is a `/offline` **Downloads** page listing everything downloaded, playable with
      no server: sidebar entry + a button on the no-network screen. The route sits outside
      `AuthenticationOutlet` so it works on a cold start with the server down.
- [x] Small "offline" indicator (sidebar entry switches to `wifiOff` + "Offline" when the ping
      fails) + downloaded-track badge (download icon in the song title cell, `title-column.tsx`)
- [x] Prerequisite discovered here: the offline store only kept a track *name*, so nothing could be
      browsed or queued offline. Entries now persist the whole `Song` object
      (`src/shared/types/offline-types.ts`, shared by main/preload/renderer - also de-duplicates the
      hand-copied interfaces). `addToQueueByData` plays them directly, no server round-trip.
- [ ] Manual test: kill the server, confirm the sidebar flips to "Offline" within ~30s and
      Downloads still plays

---

## Phase 5: Sync on reconnect

- [x] Existing TanStack Query refetch-on-reconnect already covers playlist/library metadata -
      no new code needed there. Verified: `refetchOnReconnect` isn't overridden in
      `src/renderer/lib/react-query.ts` (only `refetchOnWindowFocus: false` is set), so the
      library default (`true`) still applies.
- [x] On reconnect, check if a downloaded track still exists server-side; if not, just leave the
      local copy as-is (no auto-delete, no re-download prompt) - `useMissingOfflineTracks` in
      `use-offline.ts` probes each downloaded track with `controller.getSongDetail` while online,
      logs a warning for anything missing, and the Downloads page shows a small warning icon next
      to the title so the user can decide manually (e.g. remove it with the existing delete
      button). No auto-delete, no prompt.
- [x] Explicitly not doing: offline playlist edits, offline favorites, conflict resolution

---

## Phase 6: Minimal storage UI

- [x] ~~Settings page~~: covered by the `/offline` Downloads page from Phase 4 - it lists every
      downloaded item with a per-row remove button. No separate settings section needed.
- [x] Skip: storage quota, auto-eviction, bulk "download entire playlist" action for v1 -
      add later only if actually annoying in daily use. (Playlist/album context menu already
      downloads every song in one action via `download-offline-action.tsx`, so this is just
      declining a separate dedicated bulk-download UI, quota display, and eviction policy.)

---

## Phase 4.5: Offline access from normal library views (new)

Problem: downloaded tracks only show up under the dedicated `/offline` Downloads page.
Home, Favorites, Playlists, Albums, Artists still require a live server response, so a
downloaded track is invisible/unplayable from those views once the server is unreachable
(and there's no reason it should be *server-bound* even when online, since the file is
already local).

Goal: browsing Home/Favorites/Playlists/Albums/Artists/Album Artist should surface downloaded content
regardless of connectivity, playback already resolves to the local file via `resolveSongUrl`
(Phase 3) - the gap is purely in the *listing/browsing* layer, not playback.

- [x] ~~Extend the offline store beyond tracks: persist playlist/album/artist/album artist
      metadata~~ - **not needed for albums/artists**: every downloaded entry already persists the
      whole `Song`, which carries `albumId`/`album`/`artists`/`albumArtists`/`genres`/`imageUrl`,
      so albums and artists are *derived* from the downloaded tracks - nothing extra to keep in
      sync, no query success handlers to piggyback on. Only playlists needed storage (membership
      isn't on a `Song`): `OfflinePlaylistRef[]` per entry, recorded at download time by
      `download-offline-action.tsx` and merged/deduped in main so a track can sit in several
      playlists.
- [x] Display policy: **Option A** (downloaded subset only), as planned.
- [x] Fallback logic - done in **one place instead of per-hook**: the list hooks all funnel into
      `api.controller`, so `src/renderer/api/offline-fallback.ts` wraps the controller and, when a
      request throws, serves the same response shape from the offline library
      (`getAlbumList`/`Count`, `getAlbumDetail`, `getAlbumArtistList`/`Count`/`Detail`,
      `getArtistList`/`Count`, `getPlaylistList`/`Count`/`Detail`, `getPlaylistSongList`,
      `getSongList`/`Count`). Home, Favorites, Albums, Artists, Album Artists, Playlists and Songs
      all get it for free - no feature-tree changes, online stays the primary source.
      Guards: aborted requests re-throw, and if nothing is downloaded for that server the original
      error is re-thrown, so a genuine server error still shows an error instead of an empty
      library. Known ceiling (`ponytail:` comment in the file): results are always name-sorted
      regardless of `sortBy`.
- [x] Downloaded badge on album/artist/playlist cards - `item-card.tsx` renders a small download
      icon over the cover for any card whose id has downloaded content, via `useOfflineEntityIds`
      (song + album + artist + playlist ids). Song rows keep the `title-column.tsx` badge.
- [x] Route access decision: **works offline, cold start included**. The routes stay inside
      `AuthenticationOutlet`, but the gate itself was the blocker: on a network failure
      `use-server-authenticated.ts` redirected to `/no-network` before any list query ran, so the
      controller fallback never got a chance (this is why Home/Favorites/Playlists/Albums/Artists
      showed "Server unavailable"). It now checks the offline store first: if anything is
      downloaded for that server it sets `AuthState.VALID` and lets the app render - credentials
      are untouched and every request falls back to the offline library. `/no-network` is still
      shown when there is nothing downloaded. Note the gate re-runs whenever
      `AuthenticationOutlet` remounts, e.g. coming back from `/offline`, which is what made the
      redirect show up mid-session too.
- [x] Cover art offline - covers were still pointed at the (unreachable) server, so every card
      fell back to the placeholder icon. Art is now cached on disk by main at
      `offline-library/{serverId}/art/{albumId}.img` (one file per album) and served over a new
      `feishin-art://` protocol, registered `standard + supportFetchAPI + corsEnabled + bypassCSP`
      because the renderer image loader uses `fetch()` and the app CSP has no custom scheme in
      `connect-src`. No new store fields: the URL is derived from `serverId` + album id on both
      sides (`src/renderer/features/offline/offline-art.ts`), and a missing file just 404s into the
      usual placeholder. `offline-fallback.ts` rewrites `imageUrl` on the songs it serves, so
      albums/playlists/cards/player all pick it up. Art is fetched at download time and topped up
      by `useBackfillOfflineArt` (mounted in the sidebar) so pre-existing downloads get covers too;
      main skips anything already on disk, so the backfill is a no-op once caught up.
      Surfaces that pass an *id* rather than a URL (player bar, full-screen player, sidebar image)
      never saw that rewrite, so `ImageRequest` also grew a `fallbackUrl`: `use-native-image.ts`
      retries it when the primary fetch fails, and `item-image.tsx` sets it to the item's
      `feishin-art://` URL. That covers every id-based surface with no per-component change, and
      online is untouched because the fallback only runs after a failure. Main keeps a small alias
      map (`serverId::songId|imageId` -> album art key) so any of an item's ids resolves to the one
      cached file.
      Not done: artist images (an artist photo isn't album art - artist cards keep the placeholder)
      and orphan art cleanup when a track is removed (a few KB, left on disk).
- [ ] Manual test: go fully offline mid-session, navigate to Home/Favorites/Playlists/
      Albums/Artists, confirm downloaded items still show and play from each of those views
      (not just from `/offline`). Note: playlists only appear offline if they were downloaded
      *via the playlist context menu* after this change - membership recorded at download time.
- [ ] Manual test: cold start with server unreachable - expect the normal app with downloaded
      content in every view; `/no-network` only when nothing has been downloaded
- [ ] No automated check: repo has no test runner and adding one would mean a new dependency, so
      the derivations rest on typecheck + the manual passes above



 ---

## Phase 7: Testing

- [ ] Manual: download album -> disconnect -> play fully offline
- [ ] Manual: download playlist -> kill server mid-session -> already-downloaded tracks keep playing
- [ ] Manual: reconnect -> library/playlist views refresh, no stale/duplicate entries
- [ ] No unit test infra needed for a single-user local tool

---

## Phase 8: Packaging

- [ ] `pnpm run package:linux` still builds the AppImage cleanly (no new native deps introduced,
      since we're using `electron-store` instead of `better-sqlite3` - nothing to verify here)

---

## Decisions (settled)

- Storage: `electron-store`, not `better-sqlite3` - no need for SQL, no native compile step
- Download original files (not a fixed transcode) - simplest, matches "just play it later"
- Offline download: Electron desktop build only, MPV backend only
