import { spawn } from 'node:child_process'
import { renameSync, rmSync } from 'node:fs'

// Preserve wall-clock time between changes. The browser sends a JPEG only
// when a new frame is drawn. The encoder fills any static intervals at 30 fps.
export function recordEgoVideo(destination: string, env: NodeJS.ProcessEnv) {
  const binary = process.env.WB_EGO_FFMPEG || 'ffmpeg'
  const codec =
    process.env.WB_EGO_VIDEOTOOLBOX === '1'
      ? ['-c:v', 'h264_videotoolbox', '-realtime', '1', '-allow_sw', '1', '-b:v', '6M']
      : ['-c:v', 'libx264', '-preset', 'superfast', '-crf', '18', '-threads', '2']
  const tmp = destination + '.tmp.mp4'
  const encoder = spawn(
    binary,
    [
      '-nostdin',
      '-v',
      'error',
      // Bound both decoding and scaling. FFmpeg otherwise creates a pool per
      // tab sized for the whole Mac, starving the browser during parallel runs.
      '-filter_threads',
      '1',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-framerate',
      '30',
      '-i',
      'pipe:0',
      '-an',
      '-vf',
      'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1',
      ...codec,
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-g',
      '50',
      tmp,
    ],
    { env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] },
  )
  const done = new Promise<boolean>((resolve) => {
    encoder.once('error', () => resolve(false))
    encoder.once('close', (code) => resolve(code === 0))
  })
  encoder.stdin.on('error', () => {
    /* Missing or unsupported local encoder. */
  })
  let last: Buffer | undefined,
    start = 0,
    frames = 0,
    scheduled = 0,
    blocked = false,
    finishing = false
  // One entry per image, regardless of the number of repeated frames. Allow
  // the encoder to catch up after a burst instead of shortening the video.
  const queue: { image: Buffer; until: number }[] = []
  function flush() {
    if (blocked || encoder.stdin.destroyed) return
    while (queue.length) {
      const segment = queue[0]!
      while (frames < segment.until) {
        frames++
        if (!encoder.stdin.write(segment.image)) {
          blocked = true
          encoder.stdin.once('drain', () => {
            blocked = false
            flush()
          })
          return
        }
      }
      queue.shift()
    }
    if (finishing) encoder.stdin.end()
  }
  function fill(until: number) {
    if (!last || encoder.stdin.destroyed) return
    const target = Math.min(180 * 30, Math.round((until - start) * 30))
    if (target <= scheduled) return
    scheduled = target
    const tail = queue.at(-1)
    if (tail && (tail.image === last || queue.length >= 30)) tail.until = target
    else queue.push({ image: last, until: target })
    flush()
  }
  const interval = setInterval(() => fill(Date.now() / 1000 - 0.06), 35)
  return {
    get startedAt() {
      return Math.round(start * 1000)
    },
    push(data: string, at: number) {
      const now = Date.now() / 1000
      const timestamp = Number.isFinite(at) && Math.abs(at - now) < 3 ? at : now
      if (!last) start = timestamp
      fill(timestamp)
      last = Buffer.from(data, 'base64')
    },
    async finish() {
      clearInterval(interval)
      fill(Date.now() / 1000 + 0.1)
      finishing = true
      flush()
      const timeout = setTimeout(() => encoder.kill('SIGKILL'), 10000)
      const success = await done
      clearTimeout(timeout)
      if (success && frames > 0) {
        renameSync(tmp, destination)
        return true
      }
      rmSync(tmp, { force: true })
      return false
    },
  }
}
