import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import dns from 'dns/promises';
import net from 'net';
import crypto from 'crypto';
import { spawn, type ChildProcess } from 'child_process';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { ZipArchive } = require('archiver') as {
  ZipArchive: new (options?: import('archiver').ArchiverOptions) => import('archiver').Archiver;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const TEMP_ROOT = path.resolve(os.tmpdir(), 'videosync-jobs');
const BIN_DIR = path.resolve(os.tmpdir(), 'videosync-bin');
const YT_DLP_PATH = path.resolve(BIN_DIR, 'yt-dlp');
const FFMPEG_PATH = '/usr/bin/ffmpeg';

fs.mkdirSync(TEMP_ROOT, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });

let ytDlpReadyPromise: Promise<string> | null = null;

async function ensureYtDlp(): Promise<string> {
  if (ytDlpReadyPromise) return ytDlpReadyPromise;

  ytDlpReadyPromise = (async () => {
    const legacyPath = '/tmp/yt-dlp';
    if (fs.existsSync(YT_DLP_PATH)) {
      return YT_DLP_PATH;
    }
    if (fs.existsSync(legacyPath)) {
      fs.copyFileSync(legacyPath, YT_DLP_PATH);
      fs.chmodSync(YT_DLP_PATH, 0o755);
      return YT_DLP_PATH;
    }

    const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp');
    if (!res.ok || !res.body) {
      throw new Error(`Không thể tải yt-dlp (${res.status})`);
    }
    const fileStream = fs.createWriteStream(YT_DLP_PATH);
    await pipeline(Readable.fromWeb(res.body as never), fileStream);
    fs.chmodSync(YT_DLP_PATH, 0o755);
    return YT_DLP_PATH;
  })().catch((err) => {
    ytDlpReadyPromise = null;
    throw err;
  });

  return ytDlpReadyPromise;
}

// --- SSRF & Path Safety Helpers ---

function isPrivateIpAddress(ip: string): boolean {
  if (!ip) return true;
  if (ip === '::1' || ip === '::') return true;

  const cleanIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip;

  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    return false;
  }

  return true;
}

async function validateExternalUrl(rawUrl: string, allowedHosts?: string[]): Promise<URL> {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048) {
    throw new Error('URL không hợp lệ');
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Định dạng URL không hợp lệ');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ giao thức http/https');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Tên miền không được phép truy cập');
  }

  if (allowedHosts && allowedHosts.length > 0) {
    const isAllowed = allowedHosts.some((allowed) => host === allowed || host.endsWith('.' + allowed));
    if (!isAllowed) {
      throw new Error(`Tên miền ${host} không nằm trong danh sách cho phép`);
    }
  }

  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) {
      throw new Error('Không được phép truy cập địa chỉ IP nội bộ');
    }
  } else {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      throw new Error('Không phân giải được tên miền');
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        throw new Error('Không được phép truy cập địa chỉ IP nội bộ');
      }
    }
  }

  return parsed;
}

function sanitizeFileName(rawName: string): string {
  const cleaned = (rawName || 'video')
    .replace(/[/\\:*?"<>|\r\n\0]/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  return cleaned || 'video';
}

function resolveContainedPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Đường dẫn không hợp lệ');
  }
  return target;
}

function detectPlatform(url: string): 'youtube' | 'tiktok' | 'facebook' | 'drive' | 'other' {
  const lower = url.toLowerCase();
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (lower.includes('tiktok.com')) return 'tiktok';
  if (lower.includes('facebook.com') || lower.includes('fb.watch') || lower.includes('fb.com')) return 'facebook';
  if (lower.includes('drive.google.com')) return 'drive';
  return 'other';
}

function extractDriveFileId(url: string): string | null {
  const match = url.match(/(?:file\/d\/|open\?id=|uc\?id=|id=)([a-zA-Z0-9_-]{20,})/);
  return match ? match[1] : null;
}

function extractYouTubeId(url: string): string | null {
  const match = url.match(/(?:v=|\/shorts\/|\/embed\/|\/live\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

async function resolveShortRedirect(url: string): Promise<string> {
  try {
    await validateExternalUrl(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      }
    });
    clearTimeout(timer);
    if (res.body) {
      await res.body.cancel().catch(() => undefined);
    }
    const finalUrl = res.url || url;
    await validateExternalUrl(finalUrl);
    return finalUrl;
  } catch {
    return url;
  }
}

// --- Google Drive Direct Downloader ---

async function downloadGoogleDriveFile(url: string, destPath: string): Promise<{ filePath: string; size: number }> {
  if (url.includes('/folders/') || url.includes('folderview')) {
    throw new Error('Link thư mục Google Drive không phải file video');
  }
  const fileId = extractDriveFileId(url);
  if (!fileId) {
    throw new Error('Không tìm thấy ID file Google Drive hợp lệ');
  }

  const downloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const res = await fetch(downloadUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    },
    redirect: 'follow'
  });

  if (!res.ok || !res.body) {
    throw new Error(`Không thể tải từ Google Drive (HTTP ${res.status})`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    const html = await res.text();
    if (html.includes('accounts.google.com') || html.includes('ServiceLogin')) {
      throw new Error('File Drive đang bị khóa riêng tư (cần bật quyền "Bất kỳ ai có liên kết")');
    }
    const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/);
    const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/);
    if (confirmMatch) {
      const retryUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=${encodeURIComponent(confirmMatch[1])}${uuidMatch ? `&uuid=${encodeURIComponent(uuidMatch[1])}` : ''}`;
      const retryRes = await fetch(retryUrl, { redirect: 'follow' });
      if (!retryRes.ok || !retryRes.body) {
        throw new Error(`Không thể tải file lớn từ Drive (${retryRes.status})`);
      }
      const retryType = (retryRes.headers.get('content-type') || '').toLowerCase();
      if (retryType.includes('text/html')) {
        throw new Error('File Drive yêu cầu đăng nhập hoặc vượt quá giới hạn tải');
      }
      const out = fs.createWriteStream(destPath);
      await pipeline(Readable.fromWeb(retryRes.body as never), out);
      const stats = fs.statSync(destPath);
      return { filePath: destPath, size: stats.size };
    }
    throw new Error('Không thể tải file Drive (có thể link bị khóa quyền truy cập)');
  }

  const out = fs.createWriteStream(destPath);
  await pipeline(Readable.fromWeb(res.body as never), out);
  const stats = fs.statSync(destPath);
  if (stats.size < 1024) {
    throw new Error('File tải về từ Drive quá nhỏ hoặc bị lỗi');
  }
  return { filePath: destPath, size: stats.size };
}

// --- TikTok Direct Downloader (TikWM API + yt-dlp fallback) ---

async function downloadTikTokViaApi(
  url: string,
  destPath: string,
  onProgress?: (pct: number) => void
): Promise<{ filePath: string; size: number }> {
  const canonicalUrl = url.includes('vt.tiktok.com') || url.includes('vm.tiktok.com')
    ? await resolveShortRedirect(url)
    : url;

  const cleanUrl = canonicalUrl.split('?')[0];
  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}&hd=1`;
  const apiRes = await fetch(apiUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'application/json'
    }
  });

  if (!apiRes.ok) {
    throw new Error(`TikTok API lỗi HTTP ${apiRes.status}`);
  }

  const json = (await apiRes.json()) as {
    code?: number;
    msg?: string;
    data?: { hdplay?: string; play?: string; wmplay?: string };
  };

  const rawMediaUrl = json?.data?.hdplay || json?.data?.play || json?.data?.wmplay;
  if (json?.code !== 0 || !rawMediaUrl) {
    throw new Error(json?.msg || 'Không trích xuất được link video TikTok');
  }

  const mediaUrl = rawMediaUrl.startsWith('http') ? rawMediaUrl : `https://www.tikwm.com${rawMediaUrl}`;
  await validateExternalUrl(mediaUrl);

  if (onProgress) onProgress(30);

  const videoRes = await fetch(mediaUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Referer': 'https://www.tikwm.com/'
    },
    redirect: 'follow'
  });

  if (!videoRes.ok || !videoRes.body) {
    throw new Error(`Không thể tải stream TikTok (${videoRes.status})`);
  }

  const totalBytes = Number(videoRes.headers.get('content-length') || 0);
  let downloaded = 0;
  const out = fs.createWriteStream(destPath);
  const nodeStream = Readable.fromWeb(videoRes.body as never);

  nodeStream.on('data', (chunk: Buffer) => {
    downloaded += chunk.length;
    if (totalBytes > 0 && onProgress) {
      const pct = Math.min(98, Math.max(30, Math.round((downloaded / totalBytes) * 100)));
      onProgress(pct);
    }
  });

  await pipeline(nodeStream, out);
  const stats = fs.statSync(destPath);
  if (stats.size < 4096) {
    throw new Error('File TikTok tải về không hợp lệ');
  }
  return { filePath: destPath, size: stats.size };
}

// --- Facebook HTML Extractor Fallback ---

async function downloadFacebookViaHtmlFallback(
  url: string,
  destPath: string,
  onProgress?: (pct: number) => void
): Promise<{ filePath: string; size: number }> {
  const canonicalUrl = url.includes('fb.watch') || url.includes('/share/')
    ? await resolveShortRedirect(url)
    : url;

  const res = await fetch(canonicalUrl, {
    headers: {
      'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    redirect: 'follow'
  });

  if (!res.ok) {
    throw new Error(`Facebook từ chối truy cập (HTTP ${res.status})`);
  }

  const html = await res.text();
  const patterns = [
    /"browser_native_hd_url":"([^"]+)"/,
    /"playable_url_quality_hd":"([^"]+)"/,
    /"browser_native_sd_url":"([^"]+)"/,
    /"playable_url":"([^"]+)"/,
    /property="og:video(?::url)?"\s+content="([^"]+)"/,
    /content="([^"]+)"\s+property="og:video(?::url)?"/
  ];

  let foundUrl = '';
  for (const rx of patterns) {
    const m = html.match(rx);
    if (m && m[1]) {
      foundUrl = m[1]
        .replace(/\\u0025/g, '%')
        .replace(/\\\//g, '/')
        .replace(/&amp;/g, '&');
      break;
    }
  }

  if (!foundUrl || !foundUrl.startsWith('http')) {
    throw new Error('Video Facebook ở chế độ riêng tư hoặc cần Cookies đăng nhập');
  }

  await validateExternalUrl(foundUrl);
  if (onProgress) onProgress(35);

  const mediaRes = await fetch(foundUrl, {
    headers: {
      'User-Agent': 'facebookexternalhit/1.1'
    },
    redirect: 'follow'
  });

  if (!mediaRes.ok || !mediaRes.body) {
    throw new Error(`Không thể tải stream Facebook (${mediaRes.status})`);
  }

  const out = fs.createWriteStream(destPath);
  await pipeline(Readable.fromWeb(mediaRes.body as never), out);
  const stats = fs.statSync(destPath);
  if (stats.size < 4096) {
    throw new Error('File Facebook tải về không hợp lệ');
  }
  return { filePath: destPath, size: stats.size };
}

// --- yt-dlp Direct Downloader ---

interface DownloadOptions {
  url: string;
  destDir: string;
  baseFileName: string;
  cookiesPath?: string;
  onProgress?: (percent: number) => void;
  onProcess?: (proc: ChildProcess) => void;
}

async function downloadWithYtDlp(opts: DownloadOptions, platform: string): Promise<{ filePath: string; size: number }> {
  const ytDlpBin = await ensureYtDlp();
  const safeName = sanitizeFileName(opts.baseFileName);
  const outputTemplate = resolveContainedPath(opts.destDir, `${safeName}.%(ext)s`);

  const args: string[] = [
    '-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b',
    '--merge-output-format', 'mp4',
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--retries', '3',
    '--fragment-retries', '3',
    '--js-runtimes', `node:${process.execPath}`
  ];

  if (fs.existsSync(FFMPEG_PATH)) {
    args.push('--ffmpeg-location', FFMPEG_PATH);
  }

  if (platform === 'youtube') {
    args.push('--extractor-args', 'youtube:player_client=ios,android,web');
  } else if (platform !== 'facebook') {
    args.push(
      '--user-agent',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    );
  }

  if (opts.cookiesPath && fs.existsSync(opts.cookiesPath)) {
    args.push('--cookies', opts.cookiesPath);
  }

  args.push('-o', outputTemplate, opts.url);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(ytDlpBin, args, { shell: false });
    if (opts.onProcess) opts.onProcess(child);

    let stderrBuf = '';
    const parseProgress = (chunk: string) => {
      const lines = chunk.split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (m && opts.onProgress) {
          const pct = Math.min(99, Math.max(0, Math.round(parseFloat(m[1]))));
          opts.onProgress(pct);
        }
      }
    };

    child.stdout.on('data', (data: Buffer) => parseProgress(data.toString()));
    child.stderr.on('data', (data: Buffer) => {
      const text = data.toString();
      stderrBuf += text;
      parseProgress(text);
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        const errLine = stderrBuf
          .split(/\r?\n/)
          .filter((l) => l.includes('ERROR:'))
          .pop();
        let friendly = errLine ? errLine.replace(/^ERROR:\s*/, '').trim() : `Mã lỗi ${code}`;
        if (/not a bot|sign in|login|cookies|private/i.test(friendly)) {
          friendly = 'Cần nạp Cookies (YouTube/FB yêu cầu xác minh hoặc riêng tư)';
        } else if (/unavailable|removed|deleted|not found/i.test(friendly)) {
          friendly = 'Video không tồn tại hoặc đã bị xóa';
        } else if (/no video found/i.test(friendly)) {
          friendly = 'Không tìm thấy video công khai (thử nạp Cookies nếu video hạn chế)';
        }
        reject(new Error(friendly));
      }
    });
  });

  const expectedMp4 = resolveContainedPath(opts.destDir, `${safeName}.mp4`);
  if (fs.existsSync(expectedMp4)) {
    return { filePath: expectedMp4, size: fs.statSync(expectedMp4).size };
  }

  const files = fs.readdirSync(opts.destDir);
  const matched = files.find((f) => f.startsWith(safeName + '.') && !f.endsWith('.part') && !f.endsWith('.ytdl'));
  if (!matched) {
    throw new Error('Không tìm thấy file video sau khi tải');
  }
  const foundPath = resolveContainedPath(opts.destDir, matched);
  return { filePath: foundPath, size: fs.statSync(foundPath).size };
}

async function downloadVideoUnified(opts: DownloadOptions): Promise<{ filePath: string; size: number }> {
  await validateExternalUrl(opts.url);
  const platform = detectPlatform(opts.url);
  const safeName = sanitizeFileName(opts.baseFileName);
  const destMp4 = resolveContainedPath(opts.destDir, `${safeName}.mp4`);

  if (platform === 'drive') {
    if (opts.onProgress) opts.onProgress(20);
    const result = await downloadGoogleDriveFile(opts.url, destMp4);
    if (opts.onProgress) opts.onProgress(100);
    return result;
  }

  if (platform === 'tiktok') {
    try {
      const result = await downloadTikTokViaApi(opts.url, destMp4, opts.onProgress);
      if (opts.onProgress) opts.onProgress(100);
      return result;
    } catch {
      const result = await downloadWithYtDlp(opts, 'tiktok');
      if (opts.onProgress) opts.onProgress(100);
      return result;
    }
  }

  if (platform === 'facebook') {
    const targetUrl =
      opts.url.includes('fb.watch') || opts.url.includes('/share/')
        ? await resolveShortRedirect(opts.url)
        : opts.url;
    try {
      const result = await downloadWithYtDlp({ ...opts, url: targetUrl }, 'facebook');
      if (opts.onProgress) opts.onProgress(100);
      return result;
    } catch (ytErr) {
      try {
        const result = await downloadFacebookViaHtmlFallback(targetUrl, destMp4, opts.onProgress);
        if (opts.onProgress) opts.onProgress(100);
        return result;
      } catch {
        throw ytErr;
      }
    }
  }

  const result = await downloadWithYtDlp(opts, platform);
  if (opts.onProgress) opts.onProgress(100);
  return result;
}

// --- Batch Job Manager ---

interface BatchItemState {
  id: number;
  name: string;
  link: string;
  platform: string;
  status: 'queued' | 'downloading' | 'done' | 'error' | 'skipped';
  progress: number;
  message: string;
  fileName?: string;
  filePath?: string;
  fileSize?: number;
}

interface BatchJob {
  jobId: string;
  jobDir: string;
  cookiesPath?: string;
  rangeLabel: string;
  createdAt: number;
  status: 'running' | 'completed' | 'cancelled';
  cancelled: boolean;
  items: BatchItemState[];
  activeProcs: Set<ChildProcess>;
}

const batchJobs = new Map<string, BatchJob>();

setInterval(() => {
  const now = Date.now();
  for (const [jobId, job] of batchJobs.entries()) {
    if (now - job.createdAt > 45 * 60 * 1000 && job.status !== 'running') {
      fs.rmSync(job.jobDir, { recursive: true, force: true });
      batchJobs.delete(jobId);
    }
  }
}, 5 * 60 * 1000);

async function runBatchJob(job: BatchJob): Promise<void> {
  const CONCURRENCY = 2;
  const queue = job.items.filter((it) => it.status === 'queued');
  let cursor = 0;

  async function worker() {
    while (cursor < queue.length && !job.cancelled) {
      const idx = cursor++;
      const item = queue[idx];
      if (!item || job.cancelled) break;

      item.status = 'downloading';
      item.progress = 5;
      item.message = 'Đang kết nối & tải video...';

      let currentProc: ChildProcess | null = null;
      try {
        const result = await downloadVideoUnified({
          url: item.link,
          destDir: job.jobDir,
          baseFileName: item.name,
          cookiesPath: job.cookiesPath,
          onProgress: (pct) => {
            if (!job.cancelled) {
              item.progress = pct;
              item.message = pct >= 99 ? 'Đang đóng gói MP4...' : `Đang tải ${pct}%`;
            }
          },
          onProcess: (proc) => {
            currentProc = proc;
            job.activeProcs.add(proc);
          }
        });

        if (currentProc) job.activeProcs.delete(currentProc);

        if (job.cancelled) {
          item.status = 'error';
          item.message = 'Đã hủy';
          break;
        }

        item.status = 'done';
        item.progress = 100;
        item.filePath = result.filePath;
        item.fileName = path.basename(result.filePath);
        item.fileSize = result.size;
        item.message = 'Đã tải & đổi tên xong';
      } catch (err) {
        if (currentProc) job.activeProcs.delete(currentProc);
        item.status = 'error';
        item.progress = 0;
        item.message = err instanceof Error ? err.message : 'Lỗi không xác định';
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, queue.length)) }, () => worker()));

  if (job.cancelled) {
    job.status = 'cancelled';
  } else {
    job.status = 'completed';
  }
}

// --- Fast & Accurate Link Checker ---

async function checkSingleLink(
  link: string,
  cookiesPath?: string
): Promise<{ ok: boolean; message: string; title?: string; needsCookies?: boolean }> {
  if (!link || !link.trim()) {
    return { ok: false, message: 'Thiếu link video' };
  }

  try {
    await validateExternalUrl(link);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Link không hợp lệ' };
  }

  const platform = detectPlatform(link);

  // 1. Google Drive
  if (platform === 'drive') {
    if (link.includes('/folders/') || link.includes('folderview')) {
      return { ok: false, message: 'Lỗi: Link thư mục (không phải file)' };
    }
    const id = extractDriveFileId(link);
    if (!id) {
      return { ok: false, message: 'Sai định dạng link Drive' };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal
      });
      clearTimeout(timer);
      const text = await res.text();
      if (text.includes('ServiceLogin') || text.includes('You need access') || text.includes('Request access')) {
        return { ok: false, message: 'Drive bị khóa riêng tư (chưa mở quyền xem)' };
      }
      return { ok: true, message: 'Drive công khai (OK)' };
    } catch {
      return { ok: true, message: 'Drive hợp lệ' };
    }
  }

  // 2. YouTube (Fast oEmbed + thumbnail check — avoids false bot-check failures on public links)
  if (platform === 'youtube') {
    const videoId = extractYouTubeId(link);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(link)}&format=json`,
        { signal: controller.signal }
      );
      clearTimeout(timer);

      if (oembedRes.ok) {
        const info = (await oembedRes.json()) as { title?: string };
        return {
          ok: true,
          message: cookiesPath ? 'YouTube công khai (OK)' : 'Link hợp lệ (OK)',
          title: info.title
        };
      }

      if (oembedRes.status === 401 || oembedRes.status === 403) {
        return { ok: false, message: 'Video YouTube riêng tư / tắt nhúng', needsCookies: true };
      }
      if (oembedRes.status === 404 || oembedRes.status === 400) {
        return { ok: false, message: 'Video YouTube không tồn tại / đã xóa' };
      }
    } catch {
      // Fallback to thumbnail check below
    }

    if (videoId) {
      try {
        const thumbRes = await fetch(`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`, {
          method: 'HEAD'
        });
        if (thumbRes.ok) {
          return { ok: true, message: 'Link hợp lệ (OK)' };
        }
        return { ok: false, message: 'Video YouTube không tồn tại hoặc riêng tư' };
      } catch {
        return { ok: false, message: 'Lỗi kết nối khi kiểm tra YouTube' };
      }
    }
    return { ok: false, message: 'Định dạng link YouTube không hợp lệ' };
  }

  // 3. TikTok (Resolve redirect + TikWM API check)
  if (platform === 'tiktok') {
    const canonicalUrl = link.includes('vt.tiktok.com') || link.includes('vm.tiktok.com')
      ? await resolveShortRedirect(link)
      : link;
    const cleanUrl = canonicalUrl.split('?')[0];

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(cleanUrl)}`, {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as { code?: number; msg?: string; data?: { title?: string; play?: string } };
        if (json?.code === 0 && json?.data?.play) {
          return { ok: true, message: 'TikTok sẵn sàng (OK)', title: json.data.title };
        }
      }
    } catch {
      // fallback to oembed
    }

    try {
      const oRes = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(cleanUrl)}`);
      if (oRes.ok) {
        const data = (await oRes.json()) as { title?: string };
        return { ok: true, message: 'TikTok công khai (OK)', title: data.title };
      }
      return { ok: false, message: 'Video TikTok riêng tư hoặc không tồn tại' };
    } catch {
      return { ok: false, message: 'Không thể kiểm tra link TikTok' };
    }
  }

  // 4. Facebook (Resolve share/watch + yt-dlp check without Mozilla UA override + HTML fallback)
  const targetUrl =
    platform === 'facebook' && (link.includes('fb.watch') || link.includes('/share/'))
      ? await resolveShortRedirect(link)
      : link;

  try {
    const ytDlpBin = await ensureYtDlp();
    const args: string[] = [
      '--dump-single-json',
      '--no-download',
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', `node:${process.execPath}`
    ];
    if (cookiesPath && fs.existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }
    args.push(targetUrl);

    const info = await new Promise<{ title?: string }>((resolve, reject) => {
      const child = spawn(ytDlpBin, args, { shell: false });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('Quá thời gian kiểm tra'));
      }, 15000);

      child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
      child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          try {
            const parsed = JSON.parse(stdout);
            resolve({ title: parsed.title });
          } catch {
            resolve({});
          }
        } else {
          const errLine = stderr.split(/\r?\n/).filter((l) => l.includes('ERROR:')).pop() || 'Không truy cập được video';
          reject(new Error(errLine.replace(/^ERROR:\s*/, '').trim()));
        }
      });
    });

    return { ok: true, message: 'Sẵn sàng tải (OK)', title: info.title };
  } catch (err) {
    if (platform === 'facebook') {
      try {
        const fbRes = await fetch(targetUrl, {
          headers: { 'User-Agent': 'facebookexternalhit/1.1' },
          redirect: 'follow'
        });
        if (fbRes.ok) {
          const html = await fbRes.text();
          if (/playable_url|browser_native_|og:video/.test(html)) {
            return { ok: true, message: 'Facebook công khai (OK)' };
          }
        }
      } catch {
        // ignore fallback failure
      }
    }

    const msg = err instanceof Error ? err.message : 'Lỗi kiểm tra';
    if (/private|sign in|login|cookies|no video found/i.test(msg)) {
      return { ok: false, message: 'Video riêng tư hoặc cần Cookies', needsCookies: true };
    }
    if (/unavailable|removed|not found/i.test(msg)) {
      return { ok: false, message: 'Video không tồn tại / đã xóa' };
    }
    return { ok: false, message: msg.slice(0, 80) };
  }
}

// --- Express App Setup ---

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.use('/api', (req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  ensureYtDlp().catch((err) => console.warn('yt-dlp pre-warm notice:', err));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, mode: 'node' });
  });

  // 1. Google Sheets CSV Proxy
  app.post('/api/sheets-proxy', async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.url || '');
      await validateExternalUrl(rawUrl, ['docs.google.com', 'sheets.googleapis.com']);

      const sheetIdMatch = rawUrl.match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (!sheetIdMatch) {
        res.status(400).json({ error: 'Link Google Sheets không hợp lệ.' });
        return;
      }
      const sheetId = sheetIdMatch[1];
      const gidMatch = rawUrl.match(/[#&?]gid=([0-9]+)/);
      const gid = gidMatch ? gidMatch[1] : '0';

      const csvExportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
      const response = await fetch(csvExportUrl, { redirect: 'follow' });
      if (!response.ok) {
        res.status(400).json({ error: 'Không thể truy cập Google Sheets. Hãy đảm bảo đã bật "Bất kỳ ai có liên kết đều có thể xem".' });
        return;
      }
      const csvText = await response.text();
      if (csvText.trim().startsWith('<!DOCTYPE html') && csvText.includes('ServiceLogin')) {
        res.status(403).json({ error: 'Google Sheets đang ở chế độ riêng tư. Hãy bật chia sẻ công khai.' });
        return;
      }
      res.json({ csvText });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi đọc Google Sheets' });
    }
  });

  // 2. Chunk-friendly Fast Link Checker
  app.post('/api/check-links', async (req: Request, res: Response) => {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText.trim() : '';

    if (items.length === 0) {
      res.json({ results: [] });
      return;
    }

    const tempCheckDir = resolveContainedPath(TEMP_ROOT, `check-${crypto.randomUUID()}`);
    fs.mkdirSync(tempCheckDir, { recursive: true });
    let cookiesPath: string | undefined;

    try {
      if (cookiesText) {
        cookiesPath = resolveContainedPath(tempCheckDir, 'cookies.txt');
        fs.writeFileSync(cookiesPath, cookiesText, 'utf8');
      }

      const CONCURRENCY = 5;
      const results: Array<{ id: number; ok: boolean; message: string; title?: string; needsCookies?: boolean }> = [];
      let cursor = 0;

      async function worker() {
        while (cursor < items.length) {
          const item = items[cursor++];
          if (!item) break;
          if (!item.link) {
            results.push({ id: Number(item.id), ok: false, message: 'Thiếu link video' });
            continue;
          }
          const checkRes = await checkSingleLink(String(item.link), cookiesPath);
          results.push({ id: Number(item.id), ...checkRes });
        }
      }

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()));
      res.json({ results });
    } finally {
      fs.rmSync(tempCheckDir, { recursive: true, force: true });
    }
  });

  // 3. Direct Single Video Download
  app.post('/api/download-single', async (req: Request, res: Response) => {
    req.setTimeout(0);
    res.setTimeout(0);

    const url = String(req.body?.url || '').trim();
    const filename = sanitizeFileName(String(req.body?.filename || 'video'));
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText.trim() : '';

    if (!url) {
      res.status(400).json({ error: 'Thiếu link video' });
      return;
    }

    const workDir = resolveContainedPath(TEMP_ROOT, `single-${crypto.randomUUID()}`);
    fs.mkdirSync(workDir, { recursive: true });

    try {
      let cookiesPath: string | undefined;
      if (cookiesText) {
        cookiesPath = resolveContainedPath(workDir, 'cookies.txt');
        fs.writeFileSync(cookiesPath, cookiesText, 'utf8');
      }

      const result = await downloadVideoUnified({
        url,
        destDir: workDir,
        baseFileName: filename,
        cookiesPath
      });

      const ext = path.extname(result.filePath) || '.mp4';
      const downloadName = `${filename}${ext}`;
      const encodedName = encodeURIComponent(downloadName);

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(result.size));
      res.setHeader('Content-Disposition', `attachment; filename="video${ext}"; filename*=UTF-8''${encodedName}`);

      const stream = fs.createReadStream(result.filePath);
      stream.on('close', () => {
        fs.rmSync(workDir, { recursive: true, force: true });
      });
      stream.on('error', () => {
        fs.rmSync(workDir, { recursive: true, force: true });
      });
      stream.pipe(res);
    } catch (err) {
      fs.rmSync(workDir, { recursive: true, force: true });
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tải video này' });
    }
  });

  // 4. Start Batch Download Job
  app.post('/api/batch/start', async (req: Request, res: Response) => {
    try {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      const rangeFrom = Number(req.body?.rangeFrom || 1);
      const rangeTo = Number(req.body?.rangeTo || rawItems.length);
      const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText.trim() : '';

      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Danh sách video trống' });
        return;
      }

      const jobId = crypto.randomUUID();
      const jobDir = resolveContainedPath(TEMP_ROOT, `batch-${jobId}`);
      fs.mkdirSync(jobDir, { recursive: true });

      let cookiesPath: string | undefined;
      if (cookiesText) {
        cookiesPath = resolveContainedPath(jobDir, 'cookies.txt');
        fs.writeFileSync(cookiesPath, cookiesText, 'utf8');
      }

      const items: BatchItemState[] = rawItems.map((it: { id: number; name: string; link: string }) => {
        const link = String(it.link || '').trim();
        const name = sanitizeFileName(String(it.name || `video_${it.id}`));
        const platform = link ? detectPlatform(link) : 'none';
        return {
          id: Number(it.id),
          name,
          link,
          platform,
          status: link ? 'queued' : 'skipped',
          progress: 0,
          message: link ? 'Đang chờ tải...' : 'Bỏ qua (chưa có link)'
        };
      });

      const job: BatchJob = {
        jobId,
        jobDir,
        cookiesPath,
        rangeLabel: `${rangeFrom}_den_${rangeTo}`,
        createdAt: Date.now(),
        status: 'running',
        cancelled: false,
        items,
        activeProcs: new Set()
      };

      batchJobs.set(jobId, job);

      runBatchJob(job).catch((err) => {
        console.error('Batch job error:', err);
        job.status = 'completed';
      });

      res.json({ jobId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể khởi tạo tiến trình tải' });
    }
  });

  // 5. Poll Batch Job Progress
  app.get('/api/batch/:jobId/status', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(jobId)) {
      res.status(400).json({ error: 'Job ID không hợp lệ' });
      return;
    }
    const job = batchJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình tải' });
      return;
    }

    const total = job.items.filter((i) => i.status !== 'skipped').length;
    const completed = job.items.filter((i) => i.status === 'done').length;
    const failed = job.items.filter((i) => i.status === 'error').length;
    const overallProgress = total > 0
      ? Math.round(
          job.items
            .filter((i) => i.status !== 'skipped')
            .reduce((sum, i) => sum + (i.status === 'done' || i.status === 'error' ? 100 : i.progress), 0) / total
        )
      : 100;

    res.json({
      jobId: job.jobId,
      status: job.status,
      overallProgress,
      total,
      completed,
      failed,
      zipReady: job.status === 'completed' && completed > 0,
      items: job.items.map((it) => ({
        id: it.id,
        name: it.name,
        link: it.link,
        platform: it.platform,
        status: it.status,
        progress: it.progress,
        message: it.message,
        fileSize: it.fileSize,
        fileName: it.fileName
      }))
    });
  });

  // 6. Cancel Batch Job
  app.post('/api/batch/:jobId/cancel', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const job = batchJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình' });
      return;
    }
    job.cancelled = true;
    job.status = 'cancelled';
    for (const proc of job.activeProcs) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    res.json({ ok: true });
  });

  // 7. Download Single ZIP Archive Containing All Renamed Videos
  app.get('/api/batch/:jobId/zip', (req: Request, res: Response) => {
    req.setTimeout(0);
    res.setTimeout(0);

    const jobId = String(req.params.jobId || '');
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(jobId)) {
      res.status(400).json({ error: 'Job ID không hợp lệ' });
      return;
    }
    const job = batchJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Tiến trình đã hết hạn hoặc không tồn tại' });
      return;
    }

    const doneItems = job.items.filter((it) => it.status === 'done' && it.filePath && fs.existsSync(it.filePath));
    if (doneItems.length === 0) {
      res.status(400).json({ error: 'Chưa có video nào tải thành công để đóng gói' });
      return;
    }

    const zipName = `Video_Dong_Bo_STT_${job.rangeLabel}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);

    const archive = new ZipArchive({ zlib: { level: 0 } });
    archive.on('error', (err: Error) => {
      console.error('Archiver error:', err);
      if (!res.headersSent) res.status(500).end();
    });

    archive.pipe(res);
    for (const item of doneItems) {
      if (item.filePath && item.fileName) {
        archive.file(item.filePath, { name: item.fileName });
      }
    }
    archive.finalize();
  });

  // 8. Download Individual Completed File from Batch Job
  app.get('/api/batch/:jobId/file/:itemId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const itemId = Number(req.params.itemId);
    const job = batchJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình' });
      return;
    }
    const item = job.items.find((it) => it.id === itemId);
    if (!item || !item.filePath || !fs.existsSync(item.filePath)) {
      res.status(404).json({ error: 'Không tìm thấy file video' });
      return;
    }
    const fileName = item.fileName || `${item.name}.mp4`;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="video.mp4"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    fs.createReadStream(item.filePath).pipe(res);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VideoSync Studio server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
