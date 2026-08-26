import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

import { useAppStore } from '/@/renderer/store/app.store';
import { LibraryItem } from '/@/shared/types/domain-types';

const MAX_ENTRIES = 8;

const CONTEXT_ITEM_TYPES = new Set<LibraryItem>([
    LibraryItem.ALBUM,
    LibraryItem.ALBUM_ARTIST,
    LibraryItem.PLAYLIST,
]);

/** Favorites is a virtual collection with no server-side id of its own. */
export const FAVORITES_CONTEXT_ID = 'favorites';

const CONTEXT_ROUTES: [RegExp, LibraryItem][] = [
    [/^\/playlists\/([^/]+)/, LibraryItem.PLAYLIST],
    [/^\/library\/albums\/([^/]+)/, LibraryItem.ALBUM],
    [/^\/library\/album-artists\/([^/]+)/, LibraryItem.ALBUM_ARTIST],
];

/**
 * Resolves the album/artist/playlist whose page is currently open. HashRouter puts the route in
 * location.hash, not pathname.
 */
export const inferContextFromUrl = (): null | { id: string; itemType: LibraryItem } => {
    const route = window.location.hash.replace(/^#/, '');

    if (route.startsWith('/favorites')) {
        return { id: FAVORITES_CONTEXT_ID, itemType: LibraryItem.SONG };
    }

    for (const [pattern, itemType] of CONTEXT_ROUTES) {
        const match = route.match(pattern);

        if (match) {
            return { id: match[1], itemType };
        }
    }

    return null;
};

const isPlayableContext = (id: string, itemType: LibraryItem) =>
    CONTEXT_ITEM_TYPES.has(itemType) ||
    (itemType === LibraryItem.SONG && id === FAVORITES_CONTEXT_ID);

export interface RecentlyPlayedEntry {
    id: string;
    itemType: LibraryItem;
    playedAt: number;
    serverId: string;
}

export interface RecentlyPlayedSlice {
    actions: {
        /**
         * Records the context (album/artist/playlist) that playback was started from. Ignores
         * anything that isn't a single playable context, and respects private mode.
         */
        addRecentlyPlayed: (serverId: string, ids: string[], itemType: LibraryItem) => void;
        /**
         * Records the album/artist/playlist page playback was started from, for plays that carry
         * no context of their own (picking a single song out of a list).
         */
        addRecentlyPlayedFromUrl: (serverId: string) => void;
    };
    entries: RecentlyPlayedEntry[];
}

export const useRecentlyPlayedStore = createWithEqualityFn<RecentlyPlayedSlice>()(
    persist(
        (set, get) => {
            const record = (serverId: string, id: string, itemType: LibraryItem) => {
                if (useAppStore.getState().privateMode) {
                    return;
                }

                set((state) => ({
                    entries: [
                        { id, itemType, playedAt: Date.now(), serverId },
                        ...state.entries.filter(
                            (entry) =>
                                !(
                                    entry.id === id &&
                                    entry.itemType === itemType &&
                                    entry.serverId === serverId
                                ),
                        ),
                    ].slice(0, MAX_ENTRIES),
                }));
            };

            return {
                actions: {
                    addRecentlyPlayed: (serverId, ids, itemType) => {
                        if (ids.length === 1 && isPlayableContext(ids[0], itemType)) {
                            record(serverId, ids[0], itemType);
                            return;
                        }

                        // Not a single context of its own (play-all from a list, a lone song):
                        // attribute it to the page it was played from instead.
                        get().actions.addRecentlyPlayedFromUrl(serverId);
                    },
                    addRecentlyPlayedFromUrl: (serverId) => {
                        const context = inferContextFromUrl();

                        if (context) {
                            record(serverId, context.id, context.itemType);
                        }
                    },
                },
                entries: [],
            };
        },
        {
            name: 'store_recently_played',
            partialize: (state) => ({ entries: state.entries }),
            version: 1,
        },
    ),
);

export const useRecentlyPlayedEntries = () => useRecentlyPlayedStore((state) => state.entries);

export const useRecentlyPlayedActions = () => useRecentlyPlayedStore((state) => state.actions);
