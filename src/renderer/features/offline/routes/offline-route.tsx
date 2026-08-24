import formatDuration from 'format-duration';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './offline-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import {
    offlineApi,
    useIsServerOnline,
    useMissingOfflineTracks,
    useOfflineTracks,
    useRefreshOfflineTracks,
} from '/@/renderer/features/offline/hooks/use-offline';
import { withOfflineArt } from '/@/renderer/features/offline/offline-art';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Stack } from '/@/shared/components/stack/stack';
import { Table } from '/@/shared/components/table/table';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { OfflineTrackEntry } from '/@/shared/types/offline-types';
import { Play } from '/@/shared/types/types';

const formatSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const OfflineRoute = () => {
    const { t } = useTranslation();
    const { addToQueueByData } = usePlayer();
    const { data: tracks, isLoading } = useOfflineTracks();
    const refreshOfflineTracks = useRefreshOfflineTracks();
    const isServerOnline = useIsServerOnline();
    const missingTracks = useMissingOfflineTracks();

    const songs = useMemo(
        // Offline, the server cover URLs are dead - point the queue at the cached local art.
        () =>
            (tracks ?? [])
                .filter((track) => track.song)
                .map((track) => (isServerOnline ? track : withOfflineArt(track)).song),
        [isServerOnline, tracks],
    );

    const handlePlay = useCallback(
        (playSongId?: string) => {
            if (!songs.length) return;
            addToQueueByData(songs, Play.NOW, playSongId);
        },
        [addToQueueByData, songs],
    );

    const handleRemove = useCallback(
        async (track: OfflineTrackEntry) => {
            await offlineApi?.remove(track.id, track.serverId);
            refreshOfflineTracks();
        },
        [refreshOfflineTracks],
    );

    return (
        <AnimatedPage>
            <PageHeader>
                <Group gap="md" p="md">
                    <Icon icon={isServerOnline ? 'download' : 'wifiOff'} size="lg" />
                    <Text size="xl" weight={600}>
                        {t('page.offline.title')}
                    </Text>
                    {!isServerOnline && (
                        <Text isMuted size="sm">
                            {t('page.offline.serverUnreachable')}
                        </Text>
                    )}
                    <Button
                        disabled={!songs.length}
                        leftSection={<Icon icon="mediaPlay" />}
                        onClick={() => handlePlay()}
                        variant="filled"
                    >
                        {t('player.play')}
                    </Button>
                </Group>
            </PageHeader>
            <ScrollArea className={styles.scrollArea}>
                {!isLoading && !tracks?.length ? (
                    <Center h="50vh">
                        <Stack align="center" gap="md">
                            <Icon icon="download" size="3rem" />
                            <Text isMuted>{t('page.offline.empty')}</Text>
                        </Stack>
                    </Center>
                ) : (
                    <Table>
                        <Table.Thead>
                            <Table.Tr>
                                <Table.Th>{t('common.title')}</Table.Th>
                                <Table.Th>{t('entity.artist_one')}</Table.Th>
                                <Table.Th>{t('entity.album_one')}</Table.Th>
                                <Table.Th>{t('common.duration')}</Table.Th>
                                <Table.Th>{t('common.size')}</Table.Th>
                                <Table.Th />
                            </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                            {tracks?.map((track) => (
                                <Table.Tr
                                    className={styles.row}
                                    key={`${track.serverId}-${track.id}`}
                                    onDoubleClick={() => handlePlay(track.song?.id)}
                                >
                                    <Table.Td>
                                        <Group gap="xs" wrap="nowrap">
                                            {track.song?.name ?? track.name}
                                            {missingTracks?.has(
                                                `${track.serverId}::${track.id}`,
                                            ) && (
                                                <Tooltip
                                                    label={t('page.offline.removedFromServer')}
                                                >
                                                    <Icon icon="warn" size="xs" />
                                                </Tooltip>
                                            )}
                                        </Group>
                                    </Table.Td>
                                    <Table.Td>{track.song?.artistName}</Table.Td>
                                    <Table.Td>{track.song?.album}</Table.Td>
                                    <Table.Td>
                                        {track.song?.duration
                                            ? formatDuration(track.song.duration)
                                            : null}
                                    </Table.Td>
                                    <Table.Td>{formatSize(track.fileSize)}</Table.Td>
                                    <Table.Td>
                                        <ActionIcon
                                            icon="delete"
                                            onClick={() => handleRemove(track)}
                                            tooltip={{ label: t('common.delete') }}
                                            variant="subtle"
                                        />
                                    </Table.Td>
                                </Table.Tr>
                            ))}
                        </Table.Tbody>
                    </Table>
                )}
            </ScrollArea>
        </AnimatedPage>
    );
};

const OfflineRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <OfflineRoute />
        </PageErrorBoundary>
    );
};

export default OfflineRouteWithBoundary;
