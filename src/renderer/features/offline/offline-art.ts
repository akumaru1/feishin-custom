import isElectron from 'is-electron';

import { Song } from '/@/shared/types/domain-types';
import { OfflineTrackEntry } from '/@/shared/types/offline-types';

/**
 * Cover art for downloaded tracks is cached on disk by the main process and served over the
 * `feishin-art://` scheme, so covers still render with no server reachable.
 *
 * The URL is derived from ids alone - no lookup, no stored path: main resolves a song, album or
 * image id to the album's cached file. Art that was never cached just 404s, which the image
 * component already renders as the usual placeholder.
 */

/** One file per album, so tracks of the same album share their cover. */
export const offlineArtKey = (song: Song) => song.albumId || song.id;

export const offlineArtUrl = (serverId: string, imageKey: string) =>
    `feishin-art://art/${encodeURIComponent(serverId)}/${encodeURIComponent(imageKey)}`;

/** Points a downloaded track's song at its local cover instead of the (unreachable) server one. */
export const withOfflineArt = (entry: OfflineTrackEntry): OfflineTrackEntry => ({
    ...entry,
    song: {
        ...entry.song,
        imageUrl: offlineArtUrl(entry.serverId, offlineArtKey(entry.song)),
    },
});

/** Image fallback for any item id, used when the server copy can't be loaded. */
export const offlineArtFallbackUrl = (
    serverId: string | undefined,
    id: null | string | undefined,
) => (isElectron() && serverId && id ? offlineArtUrl(serverId, id) : undefined);
