import { useQuery, useQueryClient } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { useCallback } from 'react';

import { controller } from '/@/renderer/api/controller';
import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { offlineArtKey } from '/@/renderer/features/offline/offline-art';
import { useCurrentServerId } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { OfflineArtItem, OfflineTrackEntry } from '/@/shared/types/offline-types';

export const offlineApi = isElectron() ? window.api.offline : null;

const OFFLINE_TRACKS_KEY = ['offline', 'tracks'] as const;

const selectIds = (tracks: OfflineTrackEntry[]) =>
    new Set(tracks.map((track) => `${track.serverId}::${track.id}`));

/** Song, album, artist and playlist ids that have at least one downloaded track. */
const selectEntityIds = (tracks: OfflineTrackEntry[]) => {
    const ids = new Set<string>();

    for (const track of tracks) {
        const add = (id: string) => ids.add(`${track.serverId}::${id}`);

        add(track.id);
        add(track.song.albumId);
        [...track.song.artists, ...track.song.albumArtists].forEach((artist) => add(artist.id));
        track.playlists?.forEach((playlist) => add(playlist.id));
    }

    return ids;
};

// Big enough for the full-screen player, small enough to keep the cache cheap.
const ART_SIZE = 500;

/** Cover art to cache for a set of songs, deduplicated per album. */
export const offlineArtItems = (songs: Song[], serverId: string): OfflineArtItem[] => {
    const items = new Map<string, OfflineArtItem>();

    for (const song of songs) {
        const imageKey = offlineArtKey(song);
        if (items.has(imageKey)) continue;

        const url = getItemImageUrl({
            id: imageKey,
            imageUrl: song.imageUrl,
            itemType: song.albumId ? LibraryItem.ALBUM : LibraryItem.SONG,
            serverId,
            size: ART_SIZE,
        });

        if (url) {
            items.set(imageKey, { aliasIds: [], imageKey, serverId, url });
        }
    }

    // Songs of an album share its art, and any of their ids may be what a view asks by.
    for (const song of songs) {
        const item = items.get(offlineArtKey(song));
        item?.aliasIds.push(song.id, ...(song.imageId ? [song.imageId] : []));
    }

    return [...items.values()];
};

export const useOfflineTracks = () =>
    useQuery({
        enabled: Boolean(offlineApi),
        queryFn: () => offlineApi!.list(),
        queryKey: OFFLINE_TRACKS_KEY,
        staleTime: Infinity,
    });

/** Set of `serverId::id` keys, or undefined when offline downloads aren't available. */
export const useOfflineIds = () =>
    useQuery({
        enabled: Boolean(offlineApi),
        queryFn: () => offlineApi!.list(),
        queryKey: OFFLINE_TRACKS_KEY,
        select: selectIds,
        staleTime: Infinity,
    }).data;

/** Set of `serverId::id` keys for any item type, or undefined when downloads aren't available. */
export const useOfflineEntityIds = () =>
    useQuery({
        enabled: Boolean(offlineApi),
        queryFn: () => offlineApi!.list(),
        queryKey: OFFLINE_TRACKS_KEY,
        select: selectEntityIds,
        staleTime: Infinity,
    }).data;

export const useRefreshOfflineTracks = () => {
    const queryClient = useQueryClient();

    return useCallback(
        () => queryClient.invalidateQueries({ queryKey: OFFLINE_TRACKS_KEY }),
        [queryClient],
    );
};

// ponytail: renderer-side poll instead of a main-process pinger - the only consumer is the UI,
// and this way the web build gets it too. Move to main only if something there needs the state.
export const useIsServerOnline = () => {
    const serverId = useCurrentServerId();

    const { data } = useQuery({
        enabled: Boolean(serverId),
        queryFn: async () => {
            try {
                await controller.getServerInfo({ apiClientProps: { serverId } });
                return true;
            } catch {
                return false;
            }
        },
        queryKey: ['server-online', serverId],
        refetchInterval: 30 * 1000,
        refetchIntervalInBackground: true,
        staleTime: 0,
    });

    // Assume online until a ping actually fails.
    return data ?? true;
};

/**
 * Read-only check: while online, see which downloaded tracks no longer exist server-side.
 * Never deletes or re-downloads anything - just surfaces it so the Downloads page can show
 * an indicator and the user can decide manually whether it matters.
 */
export const useMissingOfflineTracks = () => {
    const isServerOnline = useIsServerOnline();
    const { data: tracks } = useOfflineTracks();

    const { data } = useQuery({
        enabled: Boolean(offlineApi) && isServerOnline && Boolean(tracks?.length),
        queryFn: async () => {
            const results = await Promise.allSettled(
                (tracks ?? []).map((track) =>
                    controller.getSongDetail({
                        apiClientProps: { serverId: track.serverId },
                        query: { id: track.id },
                    }),
                ),
            );

            const missing = new Set<string>();
            results.forEach((result, index) => {
                const track = tracks![index];
                if (result.status === 'rejected') {
                    missing.add(`${track.serverId}::${track.id}`);
                    logger.warn('Downloaded track no longer found on server', {
                        error:
                            result.reason instanceof Error
                                ? result.reason.message
                                : String(result.reason),
                        id: track.id,
                        name: track.name,
                        serverId: track.serverId,
                    });
                }
            });
            return missing;
        },
        queryKey: ['offline', 'missing-check', tracks?.map((track) => track.id).join(',')],
        staleTime: 5 * 60 * 1000,
    });

    return data;
};

/**
 * Top up cover art for downloads that don't have it yet - tracks downloaded before art was
 * cached at all, or whose art fetch failed at the time. Main skips anything already on disk,
 * so once caught up this makes no network calls.
 */
export const useBackfillOfflineArt = () => {
    const isServerOnline = useIsServerOnline();
    const { data: tracks } = useOfflineTracks();

    useQuery({
        enabled: Boolean(offlineApi) && isServerOnline && Boolean(tracks?.length),
        queryFn: async () => {
            const songsByServer = new Map<string, Song[]>();

            for (const track of tracks ?? []) {
                const songs = songsByServer.get(track.serverId) ?? [];
                songs.push(track.song);
                songsByServer.set(track.serverId, songs);
            }

            for (const [serverId, songs] of songsByServer) {
                await offlineApi!.saveArt(offlineArtItems(songs, serverId));
            }

            return true;
        },
        queryKey: ['offline', 'art-backfill', tracks?.length],
        staleTime: Infinity,
    });
};
