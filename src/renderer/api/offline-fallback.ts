import isElectron from 'is-electron';

import { withOfflineArt } from '/@/renderer/features/offline/offline-art';
import { logger } from '/@/renderer/utils/logger';
import {
    Album,
    AlbumArtist,
    LibraryItem,
    Playlist,
    RelatedArtist,
    Song,
    SortOrder,
} from '/@/shared/types/domain-types';
import { OfflineTrackEntry } from '/@/shared/types/offline-types';

/**
 * Serves downloaded content when a server request fails, so the normal library views
 * (home, albums, artists, playlists, favorites, songs) keep working with no server.
 *
 * Everything is derived from the `Song` snapshots already persisted per download - no
 * separate metadata cache to keep in sync. Only downloaded items are ever listed.
 */

const offlineApi = isElectron() ? window.api.offline : null;

// Controller args/queries are per-endpoint unions; this module only reads a few common
// fields off them, so it stays untyped rather than re-declaring every query shape.
type Query = Record<string, any>;

const getEntries = async (serverId?: string): Promise<OfflineTrackEntry[]> => {
    const entries = (await offlineApi!.list()) ?? [];
    return entries
        .filter((entry) => entry.song && (!serverId || entry.serverId === serverId))
        .map(withOfflineArt);
};

const songMatches = (song: Song, query: Query) =>
    (!query.albumIds?.length || query.albumIds.includes(song.albumId)) &&
    (!query.albumArtistIds?.length ||
        song.albumArtists.some((artist) => query.albumArtistIds.includes(artist.id))) &&
    (!query.artistIds?.length ||
        [...song.artists, ...song.albumArtists].some((artist) =>
            query.artistIds.includes(artist.id),
        )) &&
    (!query.genreIds?.length || song.genres.some((genre) => query.genreIds.includes(genre.id))) &&
    (query.favorite !== true || song.userFavorite);

/**
 * ponytail: always name-sorted, whatever `sortBy` asked for - the offline set is small enough
 * that the order barely matters. Wire up the real sort maps if it ever does.
 */
const respond = <T extends { name: string }>(items: T[], query: Query = {}) => {
    const term = query.searchTerm?.toLowerCase();

    const filtered = term ? items.filter((item) => item.name.toLowerCase().includes(term)) : items;
    filtered.sort((a, b) => a.name.localeCompare(b.name));

    if (query.sortOrder === SortOrder.DESC) {
        filtered.reverse();
    }

    const startIndex = query.startIndex ?? 0;

    return {
        items: filtered.slice(startIndex, startIndex + (query.limit ?? filtered.length)),
        startIndex,
        totalRecordCount: filtered.length,
    };
};

const getSongs = (entries: OfflineTrackEntry[], query: Query = {}) =>
    entries.map((entry) => entry.song).filter((song) => songMatches(song, query));

const getAlbums = (entries: OfflineTrackEntry[], query: Query = {}): Album[] => {
    const albums = new Map<string, Album>();

    for (const song of getSongs(entries, query)) {
        const album = albums.get(song.albumId);

        if (album) {
            album.duration = (album.duration ?? 0) + song.duration;
            album.songCount = (album.songCount ?? 0) + 1;
            album.songs!.push(song);
            continue;
        }

        albums.set(song.albumId, {
            _itemType: LibraryItem.ALBUM,
            _serverId: song._serverId,
            _serverType: song._serverType,
            albumArtistName: song.albumArtistName,
            albumArtists: song.albumArtists,
            artists: song.artists,
            comment: null,
            createdAt: song.createdAt,
            duration: song.duration,
            explicitStatus: song.explicitStatus,
            genres: song.genres,
            id: song.albumId,
            imageId: song.imageId,
            imageUrl: song.imageUrl,
            isCompilation: song.compilation,
            lastPlayedAt: song.lastPlayedAt,
            mbzId: song.mbzAlbumId,
            mbzReleaseGroupId: null,
            name: song.album ?? song.name,
            originalDate: null,
            originalYear: song.releaseYear ?? 0,
            participants: song.participants,
            playCount: song.playCount,
            recordLabels: [],
            releaseDate: song.releaseDate,
            releaseType: null,
            releaseTypes: [],
            releaseYear: song.releaseYear,
            size: song.size,
            songCount: 1,
            songs: [song],
            sortName: song.album ?? song.name,
            tags: song.tags,
            trackYearRange: null,
            updatedAt: song.updatedAt,
            userFavorite: false,
            userRating: null,
            version: null,
        });
    }

    return [...albums.values()];
};

const getArtists = (
    entries: OfflineTrackEntry[],
    pick: (song: Song) => RelatedArtist[],
    query: Query = {},
): AlbumArtist[] => {
    const artists = new Map<string, AlbumArtist>();
    const albumIds = new Map<string, Set<string>>();

    for (const song of getSongs(entries, query)) {
        for (const related of pick(song)) {
            const artist = artists.get(related.id);

            if (artist) {
                artist.duration = (artist.duration ?? 0) + song.duration;
                artist.songCount = (artist.songCount ?? 0) + 1;
            } else {
                artists.set(related.id, {
                    _itemType: LibraryItem.ALBUM_ARTIST,
                    _serverId: song._serverId,
                    _serverType: song._serverType,
                    albumCount: 0,
                    biography: null,
                    duration: song.duration,
                    genres: song.genres,
                    id: related.id,
                    imageId: related.imageId,
                    imageUrl: related.imageUrl,
                    lastPlayedAt: null,
                    mbz: null,
                    name: related.name,
                    playCount: null,
                    similarArtists: null,
                    songCount: 1,
                    userFavorite: related.userFavorite,
                    userRating: null,
                });
                albumIds.set(related.id, new Set());
            }

            albumIds.get(related.id)!.add(song.albumId);
        }
    }

    for (const artist of artists.values()) {
        artist.albumCount = albumIds.get(artist.id)!.size;
    }

    return [...artists.values()];
};

const getPlaylists = (entries: OfflineTrackEntry[]): Playlist[] => {
    const playlists = new Map<string, Playlist>();

    for (const entry of entries) {
        for (const ref of entry.playlists ?? []) {
            const playlist = playlists.get(ref.id);

            if (playlist) {
                playlist.duration = (playlist.duration ?? 0) + entry.song.duration;
                playlist.songCount = (playlist.songCount ?? 0) + 1;
                playlist.size = (playlist.size ?? 0) + entry.fileSize;
                continue;
            }

            playlists.set(ref.id, {
                _itemType: LibraryItem.PLAYLIST,
                _serverId: entry.serverId,
                _serverType: entry.song._serverType,
                description: null,
                duration: entry.song.duration,
                genres: [],
                id: ref.id,
                imageId: entry.song.imageId,
                imageUrl: entry.song.imageUrl,
                name: ref.name,
                owner: null,
                ownerId: null,
                public: null,
                size: entry.fileSize,
                songCount: 1,
            });
        }
    }

    return [...playlists.values()];
};

const playlistSongs = (entries: OfflineTrackEntry[], playlistId: string) =>
    entries
        .filter((entry) => entry.playlists?.some((playlist) => playlist.id === playlistId))
        .map((entry) => entry.song);

type Fallback = (query: Query, entries: OfflineTrackEntry[]) => unknown;

const fallbacks = {
    getAlbumArtistDetail: (query, entries) =>
        getArtists(entries, (song) => song.albumArtists).find((artist) => artist.id === query.id) ??
        null,
    getAlbumArtistList: (query, entries) =>
        respond(
            getArtists(entries, (song) => song.albumArtists, query),
            query,
        ),
    getAlbumArtistListCount: (query, entries) =>
        getArtists(entries, (song) => song.albumArtists, query).length,
    getAlbumDetail: (query, entries) => getAlbums(entries).find((album) => album.id === query.id),
    getAlbumList: (query, entries) => respond(getAlbums(entries, query), query),
    getAlbumListCount: (query, entries) => getAlbums(entries, query).length,
    getArtistList: (query, entries) =>
        respond(
            getArtists(entries, (song) => song.artists, query),
            query,
        ),
    getArtistListCount: (query, entries) =>
        getArtists(entries, (song) => song.artists, query).length,
    getPlaylistDetail: (query, entries) =>
        getPlaylists(entries).find((playlist) => playlist.id === query.id),
    getPlaylistList: (query, entries) => respond(getPlaylists(entries), query),
    getPlaylistListCount: (_query, entries) => getPlaylists(entries).length,
    getPlaylistSongList: (query, entries) => respond(playlistSongs(entries, query.id), query),
    getSongList: (query, entries) => respond(getSongs(entries, query), query),
    getSongListCount: (query, entries) => getSongs(entries, query).length,
} satisfies Record<string, Fallback>;

/**
 * Wraps the controller so the endpoints above retry from the offline library when the
 * server call throws. Nothing downloaded for that server = the original error, so genuine
 * failures still surface instead of showing an empty library.
 */
export const withOfflineFallback = <T extends Record<string, any>>(base: T): T => {
    if (!offlineApi) return base;

    return Object.fromEntries(
        Object.entries(base).map(([name, fn]) => {
            const fallback = fallbacks[name as keyof typeof fallbacks] as Fallback | undefined;

            if (!fallback) return [name, fn];

            return [
                name,
                async (args: Query) => {
                    try {
                        return await fn(args);
                    } catch (error) {
                        if (args?.apiClientProps?.signal?.aborted) throw error;

                        const entries = await getEntries(args?.apiClientProps?.serverId);
                        if (!entries.length) throw error;

                        // undefined = that specific item isn't downloaded, so keep the error
                        // rather than handing a detail view empty data.
                        const offline = fallback(args?.query ?? {}, entries);
                        if (offline === undefined) throw error;

                        logger.warn('Serving offline library after request failure', {
                            endpoint: name,
                            error: error instanceof Error ? error.message : String(error),
                        });

                        return offline;
                    }
                },
            ];
        }),
    ) as T;
};
