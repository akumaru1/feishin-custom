import { Song } from '/@/shared/types/domain-types';

/** Cover art cached alongside a download so covers still render with no server reachable. */
export interface OfflineArtItem {
    /** Every id the art should also answer to - song id, image id - since UI surfaces ask by
     *  whichever one they hold. */
    aliasIds: string[];
    /** Album id when the song has one, so tracks of the same album share a single file. */
    imageKey: string;
    serverId: string;
    url: string;
}

export interface OfflineDownloadItem {
    ext: string;
    id: string;
    name: string;
    playlists?: OfflinePlaylistRef[];
    serverId: string;
    // Persisted so downloaded tracks stay browsable/playable with no server reachable
    song: Song;
    url: string;
}

export interface OfflineDownloadProgress {
    id: string;
    percent: number;
    serverId: string;
    status: 'canceled' | 'done' | 'downloading' | 'error';
}

export interface OfflineDownloadResult {
    error?: string;
    id: string;
    serverId: string;
    success: boolean;
}

/** Playlist membership can't be derived from a `Song`, so it's recorded at download time. */
export interface OfflinePlaylistRef {
    id: string;
    name: string;
}

export interface OfflineTrackEntry {
    downloadedAt: string;
    ext: string;
    fileSize: number;
    id: string;
    localFilePath: string;
    name: string;
    playlists?: OfflinePlaylistRef[];
    serverId: string;
    song: Song;
}
