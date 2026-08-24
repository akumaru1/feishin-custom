import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import Store from 'electron-store';
import { createWriteStream } from 'fs';
import { access, mkdir, rm, stat, writeFile } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pathToFileURL } from 'url';

import log from '/@/main/logger';
import {
    OfflineArtItem,
    OfflineDownloadItem,
    OfflineDownloadProgress,
    OfflineDownloadResult,
    OfflineTrackEntry,
} from '/@/shared/types/offline-types';

const libraryDir = path.join(app.getPath('userData'), 'offline-library');

const store = new Store<{
    /** `serverId::anyItemId` -> the art file's key, so a song or image id finds its album cover. */
    art: Record<string, string>;
    tracks: Record<string, OfflineTrackEntry>;
}>({
    defaults: { art: {}, tracks: {} },
    name: 'offline-tracks',
});

const key = (id: string, serverId: string) => `${serverId}::${id}`;

// electron-store writes its whole file to disk on every .set(), so a bulk download that called
// it per-track would rewrite an ever-growing JSON blob hundreds/thousands of times. Mutate these
// in-memory copies instead and flush them to disk on a debounce.
const tracksCache: Record<string, OfflineTrackEntry> = store.get('tracks', {});
const artCache: Record<string, string> = store.get('art', {});

let saveTimer: NodeJS.Timeout | null = null;
const SAVE_DEBOUNCE_MS = 1000;

const flushToDisk = () => {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
    }
    store.set('tracks', tracksCache);
    store.set('art', artCache);
};

const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushToDisk, SAVE_DEBOUNCE_MS);
};

app.on('before-quit', flushToDisk);

/**
 * Cover art lives next to the audio, one file per album. The renderer addresses it by whichever
 * id it happens to hold (album, song, image) and the alias map above resolves that to the file,
 * so no UI surface has to know what was cached - a miss just 404s into the usual placeholder.
 */
const artPath = (serverId: string, imageKey: string) =>
    path.join(libraryDir, serverId, 'art', `${encodeURIComponent(imageKey)}.img`);

const getTracks = () => tracksCache;

const broadcastProgress = (data: OfflineDownloadProgress) => {
    BrowserWindow.getAllWindows().forEach((window) => {
        window.webContents.send('offline-download-progress', data);
    });
};

// One download in flight at a time - no job system needed for a single user.
const activeDownloads = new Map<string, AbortController>();
let queue: Promise<unknown> = Promise.resolve();

const downloadOne = async (item: OfflineDownloadItem): Promise<OfflineDownloadResult> => {
    const trackKey = key(item.id, item.serverId);
    const dir = path.join(libraryDir, item.serverId);
    const ext = item.ext || 'mp3';
    const filePath = path.join(dir, `${item.id}.${ext}`);

    const controller = new AbortController();
    activeDownloads.set(trackKey, controller);

    try {
        await mkdir(dir, { recursive: true });

        const response = await fetch(item.url, { signal: controller.signal });
        if (!response.ok || !response.body) {
            throw new Error(`Download failed with status ${response.status}`);
        }

        const total = Number(response.headers.get('content-length')) || 0;
        let received = 0;

        const nodeStream = Readable.fromWeb(response.body as any);
        nodeStream.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (total > 0) {
                broadcastProgress({
                    id: item.id,
                    percent: Math.round((received / total) * 100),
                    serverId: item.serverId,
                    status: 'downloading',
                });
            }
        });

        await new Promise<void>((resolve, reject) => {
            const writeStream = createWriteStream(filePath);
            nodeStream.pipe(writeStream);
            nodeStream.on('error', reject);
            writeStream.on('error', reject);
            writeStream.on('finish', resolve);
        });

        const stats = await stat(filePath);

        const tracks = getTracks();
        // Keep playlist membership from earlier downloads - a track can sit in several playlists.
        const playlists = [
            ...(tracks[trackKey]?.playlists ?? []),
            ...(item.playlists ?? []),
        ].filter((playlist, index, all) => all.findIndex((it) => it.id === playlist.id) === index);

        tracks[trackKey] = {
            downloadedAt: new Date().toISOString(),
            ext,
            fileSize: stats.size,
            id: item.id,
            localFilePath: filePath,
            name: item.name,
            playlists,
            serverId: item.serverId,
            song: item.song,
        };
        scheduleSave();

        broadcastProgress({ id: item.id, percent: 100, serverId: item.serverId, status: 'done' });
        return { id: item.id, serverId: item.serverId, success: true };
    } catch (error) {
        await rm(filePath, { force: true }).catch(() => {});

        const canceled = controller.signal.aborted;
        log.error('Offline download failed', {
            error,
            itemId: item.id,
            serverId: item.serverId,
        });
        broadcastProgress({
            id: item.id,
            percent: 0,
            serverId: item.serverId,
            status: canceled ? 'canceled' : 'error',
        });

        return {
            error: error instanceof Error ? error.message : String(error),
            id: item.id,
            serverId: item.serverId,
            success: false,
        };
    } finally {
        activeDownloads.delete(trackKey);
    }
};

const enqueue = (item: OfflineDownloadItem): Promise<OfflineDownloadResult> => {
    const result = queue.then(() => downloadOne(item));
    queue = result;
    return result;
};

const saveArt = async ({ aliasIds, imageKey, serverId, url }: OfflineArtItem) => {
    const filePath = artPath(serverId, imageKey);

    for (const aliasId of aliasIds) {
        artCache[`${serverId}::${aliasId}`] = imageKey;
    }
    scheduleSave();

    try {
        // Already cached - keeps the backfill pass free of network calls.
        await access(filePath);
        return;
    } catch {
        // Not cached yet.
    }

    try {
        const response = await fetch(url);
        if (!response.ok)
            throw new Error(`Cover art request failed with status ${response.status}`);

        await mkdir(path.dirname(filePath), { recursive: true });
        await writeFile(filePath, Buffer.from(await response.arrayBuffer()));
    } catch (error) {
        log.warn('Offline cover art download failed', { error, imageKey, serverId });
    }
};

ipcMain.handle('offline-save-art', async (_event, items: OfflineArtItem[]) => {
    for (const item of items) {
        await saveArt(item);
    }
});

app.whenReady().then(() => {
    protocol.handle('feishin-art', async (request) => {
        const headers = { 'Access-Control-Allow-Origin': '*' };

        try {
            const [, serverId, imageKey] = new URL(request.url).pathname
                .split('/')
                .map(decodeURIComponent);

            // The caller may hold any of the item's ids - resolve it to the album's art file.
            const imageKeyForId = artCache[`${serverId}::${imageKey}`] ?? imageKey;

            const filePath = path.resolve(artPath(serverId, imageKeyForId));
            if (!filePath.startsWith(libraryDir + path.sep)) {
                return new Response(null, { headers, status: 403 });
            }

            const response = await net.fetch(pathToFileURL(filePath).toString());
            if (!response.ok) return new Response(null, { headers, status: 404 });

            return new Response(await response.arrayBuffer(), {
                headers: {
                    ...headers,
                    'Content-Type': response.headers.get('content-type') || 'image/jpeg',
                },
            });
        } catch {
            return new Response(null, { headers, status: 404 });
        }
    });
});

ipcMain.handle('offline-download', (_event, items: OfflineDownloadItem[]) => {
    return Promise.all(items.map((item) => enqueue(item)));
});

ipcMain.handle('offline-cancel', (_event, data: { id: string; serverId: string }) => {
    const controller = activeDownloads.get(key(data.id, data.serverId));
    controller?.abort();
    return Boolean(controller);
});

ipcMain.handle('offline-list', (): OfflineTrackEntry[] => {
    return Object.values(getTracks());
});

ipcMain.handle('offline-is-downloaded', (_event, data: { id: string; serverId: string }) => {
    return Boolean(getTracks()[key(data.id, data.serverId)]);
});

ipcMain.handle('offline-get', (_event, data: { id: string; serverId: string }) => {
    return getTracks()[key(data.id, data.serverId)] ?? null;
});

ipcMain.handle('offline-remove', async (_event, data: { id: string; serverId: string }) => {
    const tracks = getTracks();
    const trackKey = key(data.id, data.serverId);
    const entry = tracks[trackKey];
    if (!entry) return false;

    delete tracks[trackKey];
    scheduleSave();
    await rm(entry.localFilePath, { force: true }).catch(() => {});
    return true;
});
