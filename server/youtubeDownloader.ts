import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Ytdl } from '@distube/ytdl-core';
import { MEDIA_DIR, resolveSafeSubpath } from './security.ts';
import { slugifyVietnamese, type SavedMediaRecord } from './clipEngine.ts';

interface YouTubeFormatLike {
  itag?: number;
  url?: string;
  qualityLabel?: string;
  container?: string;
  hasVideo?: boolean;
  hasAudio?: boolean;
  mimeType?: string;
  audioBitrate?: number;
  bitrate?: number;
  height?: number;
  width?: number;
  contentLength?: string;
}

function getFormatHeight(f: YouTubeFormatLike): number {
  if (typeof f.height === 'number' && Number.isFinite(f.height) && f.height > 0) {
    return f.height;
  }
  const match = (f.qualityLabel || '').match(/(\d{3,4})p/i);
  return match ? parseInt(match[1], 10) : 0;
}

function runFfmpegMerge(videoPath: string, audioPath: string, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      [
        '-y',
        '-i',
        videoPath,
        '-i',
        audioPath,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { shell: false }
    );

    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg thoát với mã ${code}: ${stderr.slice(-240)}`));
      }
    });
  });
}

async function downloadStreamToFile(
  streamUrl: string,
  destPath: string,
  contentLengthStr?: string
): Promise<void> {
  const totalBytes = contentLengthStr ? parseInt(contentLengthStr, 10) : 0;
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  if (Number.isFinite(totalBytes) && totalBytes > 0 && totalBytes <= 250 * 1024 * 1024) {
    const chunkSize = 2 * 1024 * 1024;
    const ranges: Array<[number, number]> = [];
    for (let start = 0; start < totalBytes; start += chunkSize) {
      ranges.push([start, Math.min(start + chunkSize - 1, totalBytes - 1)]);
    }

    const parts = new Array<Buffer>(ranges.length);
    const concurrency = 4;
    for (let i = 0; i < ranges.length; i += concurrency) {
      const batch = ranges.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async ([s, e], offset) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 30000);
          try {
            const resp = await fetch(streamUrl, {
              headers: {
                'User-Agent': ua,
                Range: `bytes=${s}-${e}`,
              },
              signal: controller.signal,
            });
            if (!resp.ok && resp.status !== 206) {
              throw new Error(`Không thể tải phân đoạn YouTube (HTTP ${resp.status}).`);
            }
            parts[i + offset] = Buffer.from(await resp.arrayBuffer());
          } finally {
            clearTimeout(timer);
          }
        })
      );
    }

    const merged = Buffer.concat(parts);
    if (merged.byteLength === 0) {
      throw new Error('Luồng dữ liệu YouTube bị rỗng.');
    }
    await fs.writeFile(destPath, merged);
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const resp = await fetch(streamUrl, {
      headers: { 'User-Agent': ua },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Không thể tải luồng YouTube (HTTP ${resp.status}).`);
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new Error('Luồng dữ liệu YouTube bị rỗng.');
    }
    await fs.writeFile(destPath, buf);
  } finally {
    clearTimeout(timer);
  }
}

function pickBestYouTubeStreams(formats: readonly YouTubeFormatLike[], preferredQuality = 'highest') {
  const withUrl = formats.filter((f) => Boolean(f.url));
  const MAX_SAFE_BYTES = 240 * 1024 * 1024;

  const combined = withUrl
    .filter((f) => f.hasVideo && f.hasAudio && f.container === 'mp4')
    .sort((a, b) => (getFormatHeight(b) - getFormatHeight(a)) || ((b.bitrate || 0) - (a.bitrate || 0)))[0];

  // Video-only H.264 (avc1) MP4 streams for universal Android/iOS/Web playback, sorted highest resolution first
  const avcVideos = withUrl
    .filter((f) => f.hasVideo && !f.hasAudio && f.container === 'mp4' && (f.mimeType || '').includes('avc1'))
    .sort((a, b) => (getFormatHeight(b) - getFormatHeight(a)) || ((b.bitrate || 0) - (a.bitrate || 0)));

  const fallbackMp4Videos = withUrl
    .filter((f) => f.hasVideo && !f.hasAudio && f.container === 'mp4')
    .sort((a, b) => (getFormatHeight(b) - getFormatHeight(a)) || ((b.bitrate || 0) - (a.bitrate || 0)));

  const videoPool = avcVideos.length > 0 ? avcVideos : fallbackMp4Videos;
  const safeSizePool = videoPool.filter((f) => {
    const bytes = f.contentLength ? parseInt(f.contentLength, 10) : 0;
    return !Number.isFinite(bytes) || bytes <= MAX_SAFE_BYTES;
  });
  const candidatePool = safeSizePool.length > 0 ? safeSizePool : videoPool;

  const normalizedPref = (preferredQuality || 'highest').toLowerCase();
  const preferred =
    normalizedPref === 'highest' || normalizedPref === 'best'
      ? candidatePool[0]
      : candidatePool.find((f) => f.qualityLabel === preferredQuality) ||
        candidatePool.find((f) => f.qualityLabel === '1080p') ||
        candidatePool.find((f) => f.qualityLabel === '720p') ||
        candidatePool.find((f) => f.qualityLabel === '480p') ||
        candidatePool[0];

  const mp4Audios = withUrl
    .filter((f) => !f.hasVideo && f.hasAudio && f.container === 'mp4')
    .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0));
  const anyAudios = withUrl
    .filter((f) => !f.hasVideo && f.hasAudio)
    .sort((a, b) => (b.audioBitrate || 0) - (a.audioBitrate || 0));

  const audio = mp4Audios[0] || anyAudios[0];

  return { combined, video: preferred, audio };
}

export async function downloadYouTubeMp4ToTemp(videoUrl: string, preferredQuality = 'highest'): Promise<{
  filePath: string;
  title: string;
  qualityLabel: string;
  cleanup: () => Promise<void>;
}> {
  const ytdl = new Ytdl();
  const info = await ytdl.getInfo(videoUrl);
  const title = info.videoDetails?.title || 'youtube_video';
  const formats = (info.formats || []) as readonly YouTubeFormatLike[];

  const { combined, video, audio } = pickBestYouTubeStreams(formats, preferredQuality);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'localclip-yt-'));
  const cleanup = async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  };

  try {
    const canMergeHighRes = Boolean(video?.url && audio?.url);
    const combinedIsAsGood =
      Boolean(combined?.url) &&
      (!canMergeHighRes || (video ? getFormatHeight(combined!) >= getFormatHeight(video) : true));

    if (combined?.url && combinedIsAsGood) {
      const outPath = path.join(tmpDir, 'output.mp4');
      await downloadStreamToFile(combined.url, outPath, combined.contentLength);
      return {
        filePath: outPath,
        title,
        qualityLabel: combined.qualityLabel || '360p',
        cleanup,
      };
    }

    if (video?.url && audio?.url) {
      try {
        const vPath = path.join(tmpDir, 'video.mp4');
        const aPath = path.join(tmpDir, `audio.${audio.container || 'm4a'}`);
        const outPath = path.join(tmpDir, 'merged.mp4');

        await Promise.all([
          downloadStreamToFile(video.url, vPath, video.contentLength),
          downloadStreamToFile(audio.url, aPath, audio.contentLength),
        ]);

        await runFfmpegMerge(vPath, aPath, outPath);

        return {
          filePath: outPath,
          title,
          qualityLabel: video.qualityLabel || 'HD',
          cleanup,
        };
      } catch (mergeErr) {
        if (combined?.url) {
          const outPath = path.join(tmpDir, 'output.mp4');
          await downloadStreamToFile(combined.url, outPath, combined.contentLength);
          return {
            filePath: outPath,
            title,
            qualityLabel: combined.qualityLabel || '360p',
            cleanup,
          };
        }
        throw mergeErr;
      }
    }

    throw new Error('Không tìm thấy luồng hình/tiếng phù hợp cho video YouTube này.');
  } catch (err) {
    await cleanup();
    throw err;
  }
}

export async function saveYouTubeMp4ToVault(videoUrl: string, preferredQuality = 'highest'): Promise<SavedMediaRecord> {
  const result = await downloadYouTubeMp4ToTemp(videoUrl, preferredQuality);
  try {
    const safePlatform = 'youtube';
    const platformDir = resolveSafeSubpath(MEDIA_DIR, safePlatform);
    await fs.mkdir(platformDir, { recursive: true });

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
    const timePart = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const rand = Math.random().toString(36).slice(2, 6);
    const safeTitle = slugifyVietnamese(result.title).slice(0, 36);

    let filename = `youtube_${safeTitle}_${result.qualityLabel}_${datePart}_${timePart}_${rand}.mp4`;
    let counter = 2;
    while (true) {
      const dest = resolveSafeSubpath(platformDir, filename);
      try {
        await fs.access(dest);
        filename = `youtube_${safeTitle}_${result.qualityLabel}_${datePart}_${timePart}_${rand}-${counter}.mp4`;
        counter += 1;
      } catch {
        break;
      }
    }

    const destPath = resolveSafeSubpath(platformDir, filename);
    const buf = await fs.readFile(result.filePath);
    await fs.writeFile(destPath, buf);

    const record: SavedMediaRecord = {
      id: `${safePlatform}/${filename}`,
      platform: safePlatform,
      filename,
      sizeBytes: buf.byteLength,
      savedAt: new Date().toISOString(),
      sourceUrl: videoUrl,
      format: 'mp4',
      downloadPath: `/api/media/file/${encodeURIComponent(safePlatform)}/${encodeURIComponent(filename)}`,
    };

    const indexFile = resolveSafeSubpath(MEDIA_DIR, 'media_index.json');
    let list: SavedMediaRecord[] = [];
    try {
      list = JSON.parse(await fs.readFile(indexFile, 'utf8')) as SavedMediaRecord[];
    } catch {
      list = [];
    }
    list.unshift(record);
    await fs.writeFile(indexFile, JSON.stringify(list, null, 2), 'utf8');

    return record;
  } finally {
    await result.cleanup();
  }
}
