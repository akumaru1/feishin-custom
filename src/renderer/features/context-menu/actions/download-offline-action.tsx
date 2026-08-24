import { useQueryClient } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import {
    offlineArtItems,
    useRefreshOfflineTracks,
} from '/@/renderer/features/offline/hooks/use-offline';
import { fetchSongsByItemType } from '/@/renderer/features/player/context/player-context';
import { useCurrentServer } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

interface DownloadOfflineActionProps {
    ids: string[];
    itemType: LibraryItem;
    // Pass when already available (song rows) to skip an extra fetch
    songs?: Song[];
}

const offlineApi = isElectron() ? window.api.offline : null;

export const DownloadOfflineAction = ({ ids, itemType, songs }: DownloadOfflineActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const queryClient = useQueryClient();
    const refreshOfflineTracks = useRefreshOfflineTracks();

    const onSelect = useCallback(async () => {
        if (!offlineApi || ids.length === 0 || !server?.id) return;

        try {
            const targetSongs =
                songs ??
                (await fetchSongsByItemType(queryClient, server.id, { id: ids, itemType }));

            if (!targetSongs.length) return;

            // ponytail: on a multi-playlist selection every track gets tagged with every
            // playlist. Context menus are effectively single-item, so not worth per-id fetches.
            const playlists =
                itemType === LibraryItem.PLAYLIST
                    ? await Promise.all(
                          ids.map(async (id) => ({
                              id,
                              name:
                                  (
                                      await api.controller.getPlaylistDetail({
                                          apiClientProps: { serverId: server.id },
                                          query: { id },
                                      })
                                  )?.name ?? id,
                          })),
                      )
                    : undefined;

            const results = await offlineApi.download(
                targetSongs.map((song) => ({
                    ext: song.container || 'mp3',
                    id: song.id,
                    name: song.name,
                    playlists,
                    serverId: server.id,
                    song,
                    url: api.controller.getDownloadUrl({
                        apiClientProps: { serverId: server.id },
                        query: { id: song.id },
                    }),
                })),
            );

            // Covers too, so the downloaded content still renders art with no server.
            await offlineApi.saveArt(offlineArtItems(targetSongs, server.id));

            refreshOfflineTracks();

            const failed = results.filter((result) => !result.success).length;

            if (failed > 0) {
                toast.error({
                    message: t('page.contextMenu.downloadOfflineError', { count: failed }),
                });
            } else {
                toast.success({
                    message: t('page.contextMenu.downloadOfflineSuccess', {
                        count: results.length,
                    }),
                });
            }
        } catch (error) {
            console.error('Failed to download items for offline playback:', error);
            toast.error({
                message: t('page.contextMenu.downloadOfflineError', { count: ids.length }),
            });
        }
    }, [ids, itemType, queryClient, refreshOfflineTracks, server, songs, t]);

    if (!offlineApi) return null;

    return (
        <ContextMenu.Item leftIcon="download" onSelect={onSelect}>
            {t('page.contextMenu.downloadOffline')}
        </ContextMenu.Item>
    );
};
