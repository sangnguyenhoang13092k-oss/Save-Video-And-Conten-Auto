export type PlatformType = 'youtube' | 'tiktok' | 'facebook' | 'drive' | 'other' | 'none';

export type VideoStatusType = 'pending' | 'ok' | 'error' | 'warning';

export interface VideoItem {
  id: number;
  link: string;
  name: string;
  originalName: string;
  tinh: string;
  tacPham: string;
  platform: PlatformType;
  status: VideoStatusType;
  message: string;
  rawData?: Record<string, string>;
}

export type SyncStatusType = 'connecting' | 'saved' | 'saving' | 'error';

export type BatchItemRunStatus = 'queued' | 'downloading' | 'done' | 'error' | 'skipped';

export type DesktopOutputMode = 'zip' | 'folder' | 'both';

export interface BatchItemState {
  id: number;
  name: string;
  link: string;
  platform: string;
  status: BatchItemRunStatus;
  progress: number;
  message: string;
  fileSize?: number;
  fileName?: string;
}

export interface BatchJobStatus {
  jobId: string;
  status: 'running' | 'completed' | 'cancelled';
  overallProgress: number;
  total: number;
  completed: number;
  failed: number;
  zipReady: boolean;
  zipSize?: number;
  outputMode?: DesktopOutputMode;
  outputDir?: string;
  items: BatchItemState[];
}

export interface DesktopConfigResponse {
  isDesktop: boolean;
  outputDir: string;
  outputMode: DesktopOutputMode;
  cookiesText: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  getConfig: () => Promise<DesktopConfigResponse>;
  pickOutputFolder: () => Promise<{ canceled: boolean; outputDir: string }>;
  setOutputMode: (mode: DesktopOutputMode) => Promise<{ outputMode: DesktopOutputMode }>;
  openFolder: (targetPath?: string) => Promise<{ ok: boolean }>;
  saveCookies: (cookiesText: string) => Promise<{ ok: boolean }>;
  openCookieLogin: (platform: 'youtube' | 'facebook') => Promise<{ cookiesText: string; count: number }>;
}

declare global {
  interface Window {
    videoStudioDesktop?: DesktopBridge;
  }
}
