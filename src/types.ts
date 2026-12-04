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
  items: BatchItemState[];
}
