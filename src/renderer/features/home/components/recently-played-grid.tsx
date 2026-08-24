import { useQuery, UseQueryOptions } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './recently-played-grid.module.css';

import { DataRow, getDataRows, MemoizedItemCard } from '/@/renderer/components/item-card/item-card';
import { useDefaultItemListControls } from '/@/renderer/components/item-list/helpers/item-list-controls';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { RecentlyPlayedEntry } from '/@/renderer/store';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import { Album, AlbumArtist, LibraryItem, Playlist } from '/@/shared/types/domain-types';

const RecentlyPlayedCard = ({
    controls,
    entry,
    rows,
}: {
    controls: ItemControls;
    entry: RecentlyPlayedEntry;
    rows: DataRow[];
}) => {
    const args = { query: { id: entry.id }, serverId: entry.serverId };

    // The detail is almost always already cached from wherever playback was started
    const { data, isError } = useQuery(
        (entry.itemType === LibraryItem.PLAYLIST
            ? playlistsQueries.detail(args)
            : entry.itemType === LibraryItem.ALBUM_ARTIST
              ? artistsQueries.albumArtistDetail(args)
              : albumQueries.detail(args)) as UseQueryOptions<
            Album | AlbumArtist | null | Playlist
        >,
    );

    // Entry points at something the server no longer has (deleted playlist, removed album)
    if (isError) {
        return null;
    }

    return (
        <MemoizedItemCard
            controls={controls}
            data={data ?? undefined}
            imageFetchPriority="high"
            itemType={entry.itemType}
            rows={rows}
            type="horizontal"
            withControls
        />
    );
};

export const RecentlyPlayedGrid = ({ entries }: { entries: RecentlyPlayedEntry[] }) => {
    const { t } = useTranslation();
    const controls = useDefaultItemListControls();
    const rows = useMemo(() => getDataRows('poster').filter((row) => row.id === 'name'), []);

    return (
        <div className={styles.container}>
            <TextTitle fw={700} isNoSelect order={3}>
                {t('page.home.recentlyPlayed')}
            </TextTitle>
            <div className={styles.grid}>
                {entries.map((entry) => (
                    <RecentlyPlayedCard
                        controls={controls}
                        entry={entry}
                        key={`${entry.itemType}-${entry.id}`}
                        rows={rows}
                    />
                ))}
            </div>
        </div>
    );
};
