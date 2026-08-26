import { useQuery, UseQueryOptions } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';

import styles from './recently-played-grid.module.css';

import { DataRow, getDataRows, MemoizedItemCard } from '/@/renderer/components/item-card/item-card';
import { useDefaultItemListControls } from '/@/renderer/components/item-list/helpers/item-list-controls';
import { ItemControls } from '/@/renderer/components/item-list/types';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { AppRoute } from '/@/renderer/router/routes';
import {
    FAVORITES_CONTEXT_ID,
    RecentlyPlayedEntry,
    useRecentlyPlayedActions,
} from '/@/renderer/store';
import { IconProps } from '/@/shared/components/icon/icon';
import { TextTitle } from '/@/shared/components/text-title/text-title';
import {
    Album,
    AlbumArtist,
    LibraryItem,
    Playlist,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

// Blue fill matching the liked-album accent, white outline - fixed values rather than theme
// tokens since none of the theme's color slots produce this exact combination.
const FAVORITES_ICON_PROPS: Partial<IconProps> = {
    stroke: 'white',
    strokeWidth: 1.5,
    style: { fill: '#0558FD' },
};

/**
 * Favorites has no server-side entity to fetch, so the card is fed a stand-in item. Typed as a
 * song so the generic name-row link (which points at a detail page keyed by data.id) doesn't
 * apply - the name is instead linked to the favorites page below.
 */
const FavoritesCard = ({ entry, rows }: { entry: RecentlyPlayedEntry; rows: DataRow[] }) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const player = usePlayer();
    const { addRecentlyPlayed } = useRecentlyPlayedActions();

    const data = useMemo(
        () =>
            ({
                _itemType: LibraryItem.SONG,
                _serverId: entry.serverId,
                id: FAVORITES_CONTEXT_ID,
                imageUrl: null,
                name: t('page.sidebar.favorites'),
            }) as unknown as Song,
        [entry.serverId, t],
    );

    const favoritesRows = useMemo<DataRow[]>(
        () =>
            rows.map((row) =>
                row.id === 'name'
                    ? { ...row, format: () => <Link to={AppRoute.FAVORITES}>{data.name}</Link> }
                    : row,
            ),
        [data.name, rows],
    );

    const overrides = useMemo(
        () => ({
            onDoubleClick: () => navigate(AppRoute.FAVORITES),
            onMore: () => {},
            onPlay: ({ playType }: { playType: Play }) => {
                player.addToQueueByListQuery(
                    entry.serverId,
                    { favorite: true, sortBy: SongListSort.NAME, sortOrder: SortOrder.ASC },
                    LibraryItem.SONG,
                    playType,
                );
                addRecentlyPlayed(entry.serverId, [FAVORITES_CONTEXT_ID], LibraryItem.SONG);
            },
        }),
        [addRecentlyPlayed, entry.serverId, navigate, player],
    );

    const controls = useDefaultItemListControls({ overrides });

    return (
        <MemoizedItemCard
            controls={controls}
            data={data}
            itemType={LibraryItem.SONG}
            rows={favoritesRows}
            type="horizontal"
            unloaderIcon="favorite"
            unloaderIconProps={FAVORITES_ICON_PROPS}
        />
    );
};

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
                {entries.map((entry) =>
                    entry.id === FAVORITES_CONTEXT_ID && entry.itemType === LibraryItem.SONG ? (
                        <FavoritesCard
                            entry={entry}
                            key={`${entry.itemType}-${entry.id}`}
                            rows={rows}
                        />
                    ) : (
                        <RecentlyPlayedCard
                            controls={controls}
                            entry={entry}
                            key={`${entry.itemType}-${entry.id}`}
                            rows={rows}
                        />
                    ),
                )}
            </div>
        </div>
    );
};
