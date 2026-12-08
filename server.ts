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

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const IS_WINDOWS = process.platform === 'win32';
const TEMP_ROOT = path.resolve(os.tmpdir(), 'videosync-jobs');
let customBinDir = process.env.VIDEOSTUDIO_BIN_DIR ? path.resolve(process.env.VIDEOSTUDIO_BIN_DIR) : '';

function getBinDir(): string {
  if (customBinDir && fs.existsSync(customBinDir)) return customBinDir;
  return path.resolve(os.tmpdir(), 'videosync-bin');
}

function getYtDlpPath(): string {
  const exeName = IS_WINDOWS ? 'yt-dlp.exe' : 'yt-dlp';
  const dir = getBinDir();
  const candidate = path.resolve(dir, exeName);
  if (fs.existsSync(candidate)) return candidate;
  return candidate;
}

function getFfmpegPath(): string {
  const exeName = IS_WINDOWS ? 'ffmpeg.exe' : 'ffmpeg';
  const dir = getBinDir();
  const bundled = path.resolve(dir, exeName);
  if (fs.existsSync(bundled)) return bundled;
  if (!IS_WINDOWS && fs.existsSync('/usr/bin/ffmpeg')) return '/usr/bin/ffmpeg';
  return '';
}

function getDenoPath(): string {
  const exeName = IS_WINDOWS ? 'deno.exe' : 'deno';
  const dir = getBinDir();
  const bundled = path.resolve(dir, exeName);
  if (fs.existsSync(bundled)) return bundled;
  return '';
}

fs.mkdirSync(TEMP_ROOT, { recursive: true });
fs.mkdirSync(getBinDir(), { recursive: true });

let ytDlpReadyPromise: Promise<string> | null = null;

function patchYtDlpYoutubeBug(binPath: string): Promise<void> {
  if (IS_WINDOWS || binPath.toLowerCase().endsWith('.exe')) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const pyScript = `
import zipfile, os
p = ${JSON.stringify(binPath)}
with open(p, 'rb') as f:
    raw = f.read()
idx = raw.find(b'PK\\x03\\x04')
if idx < 0:
    raise SystemExit(0)
shebang = raw[:idx]
needle = b"            player_ytcfg = webpage_ytcfg if client == webpage_client else {}\\n            if 'configs' not in self._configuration_arg('player_skip') and client != webpage_client:"
repl = b"            player_ytcfg = webpage_ytcfg if client == webpage_client else {}\\n            new_player_ytcfg = player_ytcfg\\n            if 'configs' not in self._configuration_arg('player_skip') and client != webpage_client:"
with zipfile.ZipFile(p, 'r') as zin:
    name = 'yt_dlp/extractor/youtube/_video.py'
    if name not in zin.namelist():
        raise SystemExit(0)
    code = zin.read(name)
    if b'new_player_ytcfg = player_ytcfg' in code or needle not in code:
        raise SystemExit(0)
    patched = code.replace(needle, repl, 1)
    tmp = p + '.tmp'
    with open(tmp, 'wb') as fout:
        fout.write(shebang)
        with zipfile.ZipFile(fout, 'w') as zout:
            for item in zin.infolist():
                data = patched if item.filename == name else zin.read(item.filename)
                zout.writestr(item, data)
os.replace(tmp, p)
os.chmod(p, 0o755)
`;
    const proc = spawn('python3', ['-c', pyScript], { shell: false });
    proc.on('error', () => resolve());
    proc.on('close', () => resolve());
  });
}

async function ensureYtDlp(): Promise<string> {
  const targetPath = getYtDlpPath();
  if (fs.existsSync(targetPath)) {
    await patchYtDlpYoutubeBug(targetPath);
    return targetPath;
  }

  if (ytDlpReadyPromise) return ytDlpReadyPromise;

  ytDlpReadyPromise = (async () => {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (!IS_WINDOWS) {
      const legacyPath = '/tmp/yt-dlp';
      if (fs.existsSync(legacyPath)) {
        fs.copyFileSync(legacyPath, targetPath);
        fs.chmodSync(targetPath, 0o755);
        await patchYtDlpYoutubeBug(targetPath);
        return targetPath;
      }
    }

    const downloadAsset = IS_WINDOWS ? 'yt-dlp.exe' : 'yt-dlp';
    const res = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${downloadAsset}`);
    if (!res.ok || !res.body) {
      throw new Error(`Không thể tải ${downloadAsset} (${res.status})`);
    }
    const fileStream = fs.createWriteStream(targetPath);
    await pipeline(Readable.fromWeb(res.body as never), fileStream);
    if (!IS_WINDOWS) {
      fs.chmodSync(targetPath, 0o755);
      await patchYtDlpYoutubeBug(targetPath);
    }
    return targetPath;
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
  if (lower.includes('drive.google.com') || lower.includes('drive.usercontent.google.com')) return 'drive';
  return 'other';
}

function extractDriveFileId(url: string): string | null {
  const match = url.match(/(?:file\/d\/|open\?id=|uc\?id=|id=)([a-zA-Z0-9_-]{15,})/);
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

  const browserUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const downloadUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const res = await fetch(downloadUrl, {
    headers: { 'User-Agent': browserUa },
    redirect: 'follow'
  });

  if (!res.ok || !res.body) {
    throw new Error(`Không thể tải từ Google Drive (HTTP ${res.status})`);
  }

  if (res.url.includes('accounts.google.com') || res.status === 401 || res.status === 403) {
    throw new Error('File Drive đang bị khóa riêng tư (cần bật quyền "Bất kỳ ai có liên kết")');
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const cookieHeader = setCookies
      .map((c) => c.split(';')[0])
      .filter(Boolean)
      .join('; ');
    const html = await res.text();

    // Parse full hidden inputs from Google Drive virus-scan confirmation form
    const formMatch = html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i)
      || html.match(/<form[^>]*action=["'](https:\/\/drive\.usercontent\.google\.com\/download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);

    if (formMatch) {
      const actionUrl = formMatch[1].replace(/&amp;/g, '&');
      const formBody = formMatch[2];
      const params = new URLSearchParams();
      const inputRx = /<input[^>]+type=["']hidden["'][^>]*>/gi;
      let inp: RegExpExecArray | null;
      while ((inp = inputRx.exec(formBody)) !== null) {
        const tag = inp[0];
        const nameM = tag.match(/name=["']([^"']+)["']/i);
        const valM = tag.match(/value=["']([^"']*)["']/i);
        if (nameM?.[1]) {
          params.set(nameM[1], valM?.[1] ?? '');
        }
      }
      if (!params.has('confirm')) params.set('confirm', 't');
      const finalDlUrl = `${actionUrl}${actionUrl.includes('?') ? '&' : '?'}${params.toString()}`;
      const retryRes = await fetch(finalDlUrl, {
        headers: {
          'User-Agent': browserUa,
          ...(cookieHeader ? { Cookie: cookieHeader } : {})
        },
        redirect: 'follow'
      });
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

    const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/) || html.match(/name="confirm"\s+value="([^"]+)"/);
    const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/);
    if (confirmMatch) {
      const retryUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=${encodeURIComponent(confirmMatch[1])}${uuidMatch ? `&uuid=${encodeURIComponent(uuidMatch[1])}` : ''}`;
      const retryRes = await fetch(retryUrl, {
        headers: {
          'User-Agent': browserUa,
          ...(cookieHeader ? { Cookie: cookieHeader } : {})
        },
        redirect: 'follow'
      });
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
    if (/quota exceeded|too many users have viewed or downloaded/i.test(html)) {
      throw new Error('File Drive tạm thời vượt quá lượt tải cho phép của Google');
    }
    if (/Google Drive:\s*Sign-in|You need access|Request access|action="https:\/\/accounts\.google\.com/i.test(html)) {
      throw new Error('File Drive đang bị khóa riêng tư (cần bật quyền "Bất kỳ ai có liên kết")');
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

  const hasCookies = Boolean(opts.cookiesPath && fs.existsSync(opts.cookiesPath));
  const ffmpegBin = getFfmpegPath();
  const denoBin = getDenoPath();

  const runAttempt = (youtubeClientArg?: string, withRemoteEjs = false) =>
    new Promise<void>((resolve, reject) => {
      const args: string[] = [
        '-f', 'bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b[ext=mp4]/b',
        '--merge-output-format', 'mp4',
        '--no-playlist',
        '--no-warnings',
        '--newline',
        '--retries', '3',
        '--fragment-retries', '3'
      ];

      if (denoBin) {
        args.push('--js-runtimes', `deno:${denoBin}`);
      } else {
        args.push('--js-runtimes', `node:${process.execPath}`);
      }

      if (withRemoteEjs) {
        args.push('--remote-components', 'ejs:github');
      }

      if (ffmpegBin) {
        args.push('--ffmpeg-location', ffmpegBin);
      }

      if (platform === 'youtube') {
        if (youtubeClientArg) {
          args.push('--extractor-args', youtubeClientArg);
        }
      } else if (platform !== 'facebook') {
        args.push(
          '--user-agent',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        );
      }

      if (hasCookies && opts.cookiesPath) {
        args.push('--cookies', opts.cookiesPath);
      }

      args.push('-o', outputTemplate, opts.url);

      const child = spawn(ytDlpBin, args, { shell: false, windowsHide: true });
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
          const rawMsg = errLine ? errLine.replace(/^ERROR:\s*/, '').trim() : `Mã lỗi ${code}`;
          reject(new Error(rawMsg));
        }
      });
    });

  const formatYtDlpError = (rawMsg: string): Error => {
    let friendly = rawMsg;
    if (/not a bot|sign in|login|cookies|private/i.test(rawMsg)) {
      friendly = 'Cần nạp Cookies mới hoặc hợp lệ (YouTube/FB yêu cầu xác minh hoặc riêng tư)';
    } else if (/unavailable|removed|deleted|not found/i.test(rawMsg)) {
      friendly = 'Video không tồn tại hoặc đã bị xóa';
    } else if (/no video found/i.test(rawMsg)) {
      friendly = 'Không tìm thấy video công khai (thử nạp Cookies nếu video hạn chế)';
    }
    return new Error(friendly);
  };

  if (platform === 'youtube') {
    const clientAttempts: Array<{ client?: string; ejs?: boolean }> = hasCookies
      ? [
          { client: 'youtube:player_client=web,web_safari,mweb,tv', ejs: Boolean(denoBin) },
          { client: 'youtube:player_client=web_safari,mweb,tv', ejs: true },
          { client: undefined, ejs: true }
        ]
      : [
          { client: 'youtube:player_client=tv,web_safari,ios,android', ejs: false },
          { client: 'youtube:player_client=android,ios,mweb', ejs: true },
          { client: undefined, ejs: true }
        ];

    let lastErr: Error | null = null;
    for (const attempt of clientAttempts) {
      try {
        await runAttempt(attempt.client, Boolean(attempt.ejs));
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (/unavailable|removed|deleted/i.test(lastErr.message)) {
          throw formatYtDlpError(lastErr.message);
        }
      }
    }
    if (lastErr) {
      throw formatYtDlpError(lastErr.message);
    }
  } else {
    try {
      await runAttempt();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw formatYtDlpError(msg);
    }
  }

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
  outputMode: 'zip' | 'folder' | 'both';
  outputDir?: string;
  zipPath?: string;
  zipSize?: number;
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
}, 5 * 60 * 1000).unref();

async function buildBatchZipArchive(job: BatchJob): Promise<void> {
  const doneItems = job.items.filter((it) => it.status === 'done' && it.filePath && fs.existsSync(it.filePath));
  if (doneItems.length === 0) return;

  const zipName = `Video_Dong_Bo_STT_${job.rangeLabel}.zip`;
  const targetDir =
    job.outputDir && fs.existsSync(job.outputDir) && (job.outputMode === 'both' || job.outputMode === 'zip')
      ? job.outputDir
      : job.jobDir;
  const targetZipPath = resolveContainedPath(targetDir, zipName);

  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(targetZipPath);
    const archive = new ZipArchive({ zlib: { level: 0 } });

    out.on('close', () => resolve());
    out.on('error', (err) => reject(err));
    archive.on('error', (err: Error) => reject(err));

    archive.pipe(out);
    for (const item of doneItems) {
      if (item.filePath && item.fileName) {
        archive.file(item.filePath, { name: item.fileName });
      }
    }
    archive.finalize();
  });

  if (fs.existsSync(targetZipPath)) {
    job.zipPath = targetZipPath;
    job.zipSize = fs.statSync(targetZipPath).size;
  }
}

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

        let finalPath = result.filePath;
        const baseName = path.basename(result.filePath);

        if ((job.outputMode === 'folder' || job.outputMode === 'both') && job.outputDir && fs.existsSync(job.outputDir)) {
          const destTarget = resolveContainedPath(job.outputDir, baseName);
          if (path.resolve(result.filePath) !== path.resolve(destTarget)) {
            fs.copyFileSync(result.filePath, destTarget);
          }
          finalPath = destTarget;
        }

        item.status = 'done';
        item.progress = 100;
        item.filePath = finalPath;
        item.fileName = baseName;
        item.fileSize = result.size;
        item.message = job.outputMode === 'folder' ? 'Đã lưu vào thư mục' : 'Đã tải & đổi tên xong';
      } catch (err) {
        if (currentProc) job.activeProcs.delete(currentProc);
        item.status = 'error';
        item.progress = 0;
        item.message = err instanceof Error ? err.message : 'Lỗi không xác định';
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, queue.length)) }, () => worker()));

  if (!job.cancelled && (job.outputMode === 'zip' || job.outputMode === 'both')) {
    try {
      await buildBatchZipArchive(job);
    } catch (zipErr) {
      console.error('Failed to pre-build ZIP archive:', zipErr);
    }
  }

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

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };

    // Fast direct download probe (Range 0-0 avoids pulling video body)
    try {
      const dlController = new AbortController();
      const dlTimer = setTimeout(() => dlController.abort(), 7000);
      const dlRes = await fetch(
        `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`,
        {
          method: 'GET',
          headers: { ...headers, Range: 'bytes=0-0' },
          redirect: 'follow',
          signal: dlController.signal
        }
      );
      clearTimeout(dlTimer);
      const dlType = (dlRes.headers.get('content-type') || '').toLowerCase();
      if (dlRes.url.includes('accounts.google.com') || dlRes.status === 401 || dlRes.status === 403) {
        await dlRes.body?.cancel().catch(() => undefined);
        return { ok: false, message: 'Drive bị khóa riêng tư (chưa mở quyền xem)' };
      }
      if ((dlRes.status === 200 || dlRes.status === 206) && !dlType.includes('text/html')) {
        await dlRes.body?.cancel().catch(() => undefined);
        return { ok: true, message: 'Drive công khai (OK)' };
      }
      if (dlType.includes('text/html') && dlRes.ok) {
        const dlHtml = await dlRes.text();
        if (/id="download-form"|confirm=[0-9A-Za-z_-]+|name="confirm"/.test(dlHtml)) {
          return { ok: true, message: 'Drive công khai (OK)' };
        }
        if (/quota exceeded|too many users have viewed or downloaded/i.test(dlHtml)) {
          return { ok: false, message: 'Drive vượt quá lượt tải giới hạn của Google' };
        }
      } else {
        await dlRes.body?.cancel().catch(() => undefined);
      }
    } catch {
      // Fall through to viewer check
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: controller.signal
      });
      clearTimeout(timer);

      if (res.url.includes('accounts.google.com') || res.status === 401 || res.status === 403) {
        return { ok: false, message: 'Drive bị khóa riêng tư (chưa mở quyền xem)' };
      }
      if (res.status === 404 || res.status === 410) {
        return { ok: false, message: 'File Drive không tồn tại hoặc đã bị xóa' };
      }

      const text = await res.text();
      const ogTitleMatch =
        text.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
        text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
      const ogTitle = ogTitleMatch ? ogTitleMatch[1].trim() : '';
      const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
      const pageTitle = titleMatch ? titleMatch[1].trim() : '';

      if (/Google Drive:\s*Sign-in|Access denied|You need access|Request access|Bạn cần có quyền truy cập|Yêu cầu quyền truy cập/i.test(pageTitle)) {
        return { ok: false, message: 'Drive bị khóa riêng tư (chưa mở quyền xem)' };
      }
      if (!ogTitle && /You need access|Request access|Bạn cần có quyền truy cập|Yêu cầu quyền truy cập|"accessDenied"/i.test(text)) {
        return { ok: false, message: 'Drive bị khóa riêng tư (chưa mở quyền xem)' };
      }
      if (/Sorry, the file you have requested does not exist|Tệp bạn yêu cầu không tồn tại/i.test(text)) {
        return { ok: false, message: 'File Drive không tồn tại hoặc đã bị xóa' };
      }
      if (ogTitle) {
        return { ok: true, message: 'Drive công khai (OK)', title: ogTitle };
      }
      return res.ok
        ? { ok: true, message: 'Drive công khai (OK)' }
        : { ok: false, message: `Lỗi Drive (HTTP ${res.status})` };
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
    const denoBin = getDenoPath();
    const args: string[] = [
      '--dump-single-json',
      '--no-download',
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', denoBin ? `deno:${denoBin}` : `node:${process.execPath}`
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

export interface ServerStartOptions {
  port?: number;
  host?: string;
  distDir?: string;
  binDir?: string;
  isProd?: boolean;
}

export async function startServer(options: ServerStartOptions = {}) {
  if (options.binDir) {
    customBinDir = path.resolve(options.binDir);
    fs.mkdirSync(customBinDir, { recursive: true });
  }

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
    res.json({ ok: true, mode: 'node', platform: process.platform });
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
    const rawOutputDir = typeof req.body?.outputDir === 'string' ? req.body.outputDir.trim() : '';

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

      if (rawOutputDir && req.body?.saveToFolder === true) {
        const resolvedOut = path.resolve(rawOutputDir);
        fs.mkdirSync(resolvedOut, { recursive: true });
        const destTarget = resolveContainedPath(resolvedOut, downloadName);
        fs.copyFileSync(result.filePath, destTarget);
        fs.rmSync(workDir, { recursive: true, force: true });
        res.json({ ok: true, savedPath: destTarget, fileName: downloadName, size: result.size });
        return;
      }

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
      const rawMode = String(req.body?.outputMode || 'zip');
      const outputMode: 'zip' | 'folder' | 'both' =
        rawMode === 'folder' || rawMode === 'both' ? rawMode : 'zip';
      const rawOutputDir = typeof req.body?.outputDir === 'string' ? req.body.outputDir.trim() : '';

      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Danh sách video trống' });
        return;
      }

      let resolvedOutputDir: string | undefined;
      if ((outputMode === 'folder' || outputMode === 'both') && rawOutputDir) {
        resolvedOutputDir = path.resolve(rawOutputDir);
        fs.mkdirSync(resolvedOutputDir, { recursive: true });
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
        outputMode: resolvedOutputDir ? outputMode : 'zip',
        outputDir: resolvedOutputDir,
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
      zipReady: job.status === 'completed' && completed > 0 && (job.outputMode === 'zip' || job.outputMode === 'both'),
      zipSize: job.zipSize,
      outputMode: job.outputMode,
      outputDir: job.outputDir,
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

  // 7. Download Single ZIP Archive Containing All Renamed Videos (Pre-built on disk with Content-Length)
  app.get('/api/batch/:jobId/zip', async (req: Request, res: Response) => {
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

    try {
      if (!job.zipPath || !fs.existsSync(job.zipPath)) {
        await buildBatchZipArchive(job);
      }
    } catch (zipErr) {
      console.error('On-demand ZIP build error:', zipErr);
    }

    const zipName = `Video_Dong_Bo_STT_${job.rangeLabel}.zip`;
    if (job.zipPath && fs.existsSync(job.zipPath)) {
      const size = fs.statSync(job.zipPath).size;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(size));
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Disposition', `attachment; filename="${zipName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);
      fs.createReadStream(job.zipPath).pipe(res);
      return;
    }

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
    const stat = fs.statSync(item.filePath);
    const fileName = item.fileName || `${item.name}.mp4`;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="video.mp4"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    fs.createReadStream(item.filePath).pipe(res);
  });

  // 9. Windows PC Installer Info & Direct Download Bundle
  app.get('/api/pc-info', (_req: Request, res: Response) => {
    const releaseDir = path.resolve(__dirname, 'release');
    let exeName = '';
    let exeSize = 0;
    if (fs.existsSync(releaseDir)) {
      const files = fs.readdirSync(releaseDir);
      const found = files.find((f) => f.toLowerCase().endsWith('.exe'));
      if (found) {
        const full = path.resolve(releaseDir, found);
        exeName = found;
        exeSize = fs.statSync(full).size;
      }
    }
    res.json({ hasBuiltExe: Boolean(exeName), exeName, exeSize });
  });

  app.get('/api/download-pc', (req: Request, res: Response) => {
    const mode = String(req.query?.mode || 'bundle');
    const releaseDir = path.resolve(__dirname, 'release');

    if (mode === 'exe' && fs.existsSync(releaseDir)) {
      const files = fs.readdirSync(releaseDir);
      const found = files.find((f) => f.toLowerCase().endsWith('.exe'));
      if (found) {
        const exePath = path.resolve(releaseDir, found);
        const stat = fs.statSync(exePath);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `attachment; filename="${found}"; filename*=UTF-8''${encodeURIComponent(found)}`);
        fs.createReadStream(exePath).pipe(res);
        return;
      }
      res.status(404).json({ error: 'Chưa có file .exe dựng sẵn trên máy chủ này.' });
      return;
    }

    const zipName = 'VideoStudio_Conten_Windows_PC.zip';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (err: Error) => {
      console.error('PC bundle archiver error:', err);
      if (!res.headersSent) res.status(500).end();
    });
    archive.pipe(res);

    const rootDir = __dirname;
    const includeFiles = [
      'package.json',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'server.ts',
      '.npmrc',
      '.gitignore',
      'Build_Windows_EXE.bat',
      'README.md'
    ];
    for (const rel of includeFiles) {
      const full = path.resolve(rootDir, rel);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        archive.file(full, { name: `VideoStudio_Conten/${rel}` });
      }
    }

    const walkAndAddDir = (dirRel: string, ignoreSegments: string[]) => {
      const absBase = path.resolve(rootDir, dirRel);
      if (!fs.existsSync(absBase)) return;
      const walk = (currAbs: string, currRel: string) => {
        for (const entry of fs.readdirSync(currAbs, { withFileTypes: true })) {
          const nextRel = `${currRel}/${entry.name}`;
          if (ignoreSegments.some((ig) => nextRel === ig || nextRel.includes(`/${ig}`) || entry.name === ig)) {
            continue;
          }
          const nextAbs = path.resolve(currAbs, entry.name);
          if (entry.isDirectory()) {
            walk(nextAbs, nextRel);
          } else if (entry.isFile()) {
            archive.file(nextAbs, { name: `VideoStudio_Conten/${nextRel}` });
          }
        }
      };
      walk(absBase, dirRel);
    };

    walkAndAddDir('src', ['aistudio']);
    walkAndAddDir('desktop', ['node_modules', 'dist-web', 'dist-server', 'bin', 'icon.ico']);
    walkAndAddDir('scripts', []);
    archive.finalize();
  });

  const isProd = options.isProd ?? process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = options.distDir ? path.resolve(options.distDir) : path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const listenPort = options.port ?? DEFAULT_PORT;
  const listenHost = options.host ?? '0.0.0.0';

  return await new Promise<{ app: express.Express; server: ReturnType<express.Express['listen']>; port: number }>((resolve) => {
    const httpServer = app.listen(listenPort, listenHost, () => {
      const addr = httpServer.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : listenPort;
      console.log(`VideoStudio & Conten server running at http://${listenHost}:${boundPort}`);
      resolve({ app, server: httpServer, port: boundPort });
    });
  });
}

if (process.env.VIDEOSTUDIO_EMBEDDED !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
