import { ipcRenderer, type IpcRendererEvent } from 'electron';

import {
    OfflineArtItem,
    OfflineDownloadItem,
    OfflineDownloadProgress,
    OfflineDownloadResult,
    OfflineTrackEntry,
} from '/@/shared/types/offline-types';

const list = (): Promise<OfflineTrackEntry[]> => ipcRenderer.invoke('offline-list');

const isDownloaded = (id: string, serverId: string): Promise<boolean> =>
    ipcRenderer.invoke('offline-is-downloaded', { id, serverId });

const get = (id: string, serverId: string): Promise<null | OfflineTrackEntry> =>
    ipcRenderer.invoke('offline-get', { id, serverId });

const remove = (id: string, serverId: string): Promise<boolean> =>
    ipcRenderer.invoke('offline-remove', { id, serverId });

const download = (items: OfflineDownloadItem[]): Promise<OfflineDownloadResult[]> =>
    ipcRenderer.invoke('offline-download', items);

const saveArt = (items: OfflineArtItem[]): Promise<void> =>
    ipcRenderer.invoke('offline-save-art', items);

const cancel = (id: string, serverId: string): Promise<boolean> =>
    ipcRenderer.invoke('offline-cancel', { id, serverId });

const onProgress = (cb: (data: OfflineDownloadProgress) => void) => {
    const listener = (_event: IpcRendererEvent, data: OfflineDownloadProgress) => cb(data);
    ipcRenderer.on('offline-download-progress', listener);

    return () => ipcRenderer.removeListener('offline-download-progress', listener);
};

export const offline = {
    cancel,
    download,
    get,
    isDownloaded,
    list,
    onProgress,
    remove,
    saveArt,
};

export type Offline = typeof offline;
