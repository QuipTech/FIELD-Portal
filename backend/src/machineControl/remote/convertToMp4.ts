import { spawn } from 'child_process';
import { setPriority } from 'os';

// A recording of hours takes a while; past this ffmpeg is stuck.
const TIMEOUT_MS = 6 * 60 * 60 * 1000;

// What iOS plays: H.264 (yuv420p, even dimensions) and AAC, with the index
// at the front. The browser's WebM has an irregular frame rate and may have
// gaps in its sound. Two threads at low priority leave the API responsive.
export const mp4Arguments = (input: string, output: string): string[] => [
  '-nostdin',
  '-loglevel', 'error',
  '-y',
  '-i', input,
  '-map', '0:v:0',
  '-map', '0:a:0?',
  '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
  '-fpsmax', '30',
  '-c:v', 'libx264',
  '-preset', 'veryfast',
  '-crf', '23',
  '-pix_fmt', 'yuv420p',
  '-threads', '2',
  '-af', 'aresample=async=1',
  '-c:a', 'aac',
  '-b:a', '128k',
  '-movflags', '+faststart',
  output,
];

export const convertToMp4 = (input: string, output: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.env.FFMPEG_PATH || 'ffmpeg',
      mp4Arguments(input, output),
      { stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS },
    );
    if (child.pid) {
      try {
        setPriority(child.pid, 10);
      } catch {
        // Normal priority then.
      }
    }
    let errors = '';
    child.stderr.on('data', (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(`ffmpeg exited with ${signal ?? code}: ${errors}`)),
    );
  });
