import { closeAllModals, openModal } from '@mantine/modals';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import { useIsFetchingItemListCount } from '/@/renderer/components/item-list/helpers/use-is-fetching-item-list';
import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { useListContext } from '/@/renderer/context/list-context';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { useGenreList } from '/@/renderer/features/genres/api/genres-api';
import {
    offlineApi,
    offlineArtItems,
    useRefreshOfflineTracks,
} from '/@/renderer/features/offline/hooks/use-offline';
import { FilterBar } from '/@/renderer/features/shared/components/filter-bar';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListSearchInput } from '/@/renderer/features/shared/components/list-search-input';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { SongListHeaderFilters } from '/@/renderer/features/songs/components/song-list-header-filters';
import { useSongListFilters } from '/@/renderer/features/songs/hooks/use-song-list-filters';
import { useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

interface SongListHeaderProps {
    genreId?: string;
    title?: string;
}

export const SongListHeader = ({ title }: SongListHeaderProps) => {
    return (
        <Stack gap={0}>
            <PageHeader>
                <Flex justify="space-between" w="100%">
                    <LibraryHeaderBar ignoreMaxWidth>
                        <PlayButton />
                        <PageTitle title={title} />
                        <SongListHeaderBadge />
                    </LibraryHeaderBar>
                    <Group wrap="nowrap">
                        <ListSearchInput />
                        <DownloadAllButton />
                    </Group>
                </Flex>
            </PageHeader>
            <FilterBar>
                <SongListHeaderFilters />
            </FilterBar>
        </Stack>
    );
};

const SongListHeaderBadge = () => {
    const { itemCount } = useListContext();

    const isFetching = useIsFetchingItemListCount({
        itemType: LibraryItem.SONG,
    });

    return <LibraryHeaderBar.Badge isLoading={isFetching}>{itemCount}</LibraryHeaderBar.Badge>;
};

const PlayButton = () => {
    const { customFilters } = useListContext();
    const { query } = useSongListFilters();

    const mergedQuery = useMemo(() => {
        return {
            ...query,
            ...(customFilters ?? {}),
        };
    }, [query, customFilters]);

    return <LibraryHeaderBar.PlayButton itemType={LibraryItem.SONG} listQuery={mergedQuery} />;
};

const DownloadAllButton = () => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const queryClient = useQueryClient();
    const refreshOfflineTracks = useRefreshOfflineTracks();
    const { customFilters, itemCount } = useListContext();
    const { query } = useSongListFilters();
    const [isDownloading, setIsDownloading] = useState(false);

    const mergedQuery = useMemo(
        () => ({ ...query, ...(customFilters ?? {}) }),
        [query, customFilters],
    );

    const handleDownload = useCallback(async () => {
        if (!offlineApi || !server?.id) return;

        setIsDownloading(true);

        try {
            const pageSize = 500;
            let startIndex = 0;
            let hasMore = true;
            const songs: Song[] = [];

            while (hasMore) {
                const page = await queryClient.fetchQuery({
                    ...songsQueries.list({
                        query: { ...mergedQuery, limit: pageSize, startIndex },
                        serverId: server.id,
                    }),
                    gcTime: 0,
                    staleTime: 0,
                });

                if (page?.items?.length) songs.push(...page.items);
                hasMore = Boolean(page?.items && page.items.length === pageSize);
                startIndex += pageSize;
            }

            if (!songs.length) return;

            // Skip what's already offline instead of re-fetching and re-writing every file again.
            const downloaded = await offlineApi.list();
            const downloadedKeys = new Set(
                downloaded.map((track) => `${track.serverId}::${track.id}`),
            );
            const newSongs = songs.filter(
                (song) => !downloadedKeys.has(`${server.id}::${song.id}`),
            );

            if (!newSongs.length) {
                toast.info({ message: t('page.trackList.downloadAllAlreadyDownloaded') });
                return;
            }

            const results = await offlineApi.download(
                newSongs.map((song) => ({
                    ext: song.container || 'mp3',
                    id: song.id,
                    name: song.name,
                    serverId: server.id,
                    song,
                    url: api.controller.getDownloadUrl({
                        apiClientProps: { serverId: server.id },
                        query: { id: song.id },
                    }),
                })),
            );

            await offlineApi.saveArt(offlineArtItems(songs, server.id));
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
            console.error('Failed to download library for offline playback:', error);
            toast.error({
                message: t('page.contextMenu.downloadOfflineError', { count: itemCount ?? 0 }),
            });
        } finally {
            setIsDownloading(false);
        }
    }, [itemCount, mergedQuery, queryClient, refreshOfflineTracks, server, t]);

    const confirmDownload = useCallback(() => {
        openModal({
            children: (
                <ConfirmModal
                    labels={{ cancel: t('common.cancel'), confirm: t('common.confirm') }}
                    onConfirm={() => {
                        closeAllModals();
                        handleDownload();
                    }}
                >
                    <Text>
                        {t('page.trackList.downloadAllConfirmDescription', {
                            count: itemCount ?? 0,
                        })}
                    </Text>
                </ConfirmModal>
            ),
            title: t('page.trackList.downloadAllConfirmTitle'),
        });
    }, [handleDownload, itemCount, t]);

    if (!offlineApi) return null;

    return (
        <ActionIcon
            icon="download"
            loading={isDownloading}
            onClick={confirmDownload}
            tooltip={{ label: t('page.trackList.downloadAll') }}
        />
    );
};

const PageTitle = ({ title }: { title?: string }) => {
    const { t } = useTranslation();
    const { pageKey } = useListContext();
    const pageTitle = title || t('page.trackList.title');

    switch (pageKey) {
        case ItemListKey.ALBUM_ARTIST_SONG:
            return <AlbumArtistTitle />;
        case ItemListKey.GENRE_SONG:
            return <GenreTitle />;
    }

    return <LibraryHeaderBar.Title>{pageTitle}</LibraryHeaderBar.Title>;
};

const AlbumArtistTitle = () => {
    const { id } = useListContext();
    const serverId = useCurrentServerId();

    const { data: albumArtist } = useSuspenseQuery(
        artistsQueries.albumArtistDetail({
            query: { id: id! },
            serverId: serverId,
        }),
    );

    return <LibraryHeaderBar.Title>{albumArtist?.name || '—'}</LibraryHeaderBar.Title>;
};

const GenreTitle = () => {
    const { id } = useListContext();

    const { data: genre } = useGenreList();

    const name = useMemo(() => {
        return genre?.items.find((g) => g.id === id)?.name || '—';
    }, [id, genre]);

    return <LibraryHeaderBar.Title>{name || '—'}</LibraryHeaderBar.Title>;
};
