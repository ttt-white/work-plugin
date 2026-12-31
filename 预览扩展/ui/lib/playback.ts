import {
  ADTS, CustomSource, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource,
  FLAC, Input, MATROSKA, MP3, MP4, Mp4OutputFormat, NullTarget, OGG, Output, QTFF, WAVE, WEBM,
  type EncodedPacket, type InputAudioTrack, type InputVideoTrack,
} from 'mediabunny';
import { FileSource, MiB, PreviewError } from './source';

const types: Record<string, string> = {
  m4v: 'video/mp4', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
  ogv: 'video/ogg', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac',
  oga: 'audio/ogg', ogg: 'audio/ogg', opus: 'audio/ogg; codecs=opus', aac: 'audio/aac',
};
export function isVideo(ext: string) { return types[ext]?.startsWith('video/') === true; }
const unavailable = '当前系统不支持该编码，请换用本机播放器或转换为 H.264 / AAC';

type Track = InputAudioTrack | InputVideoTrack;

async function addTrack(output: Output, track: Track) {
  if (track.isVideoTrack()) {
    const codec = await track.getCodec();
    const decoderConfig = await track.getDecoderConfig();
    if (!codec || !decoderConfig) throw new PreviewError(unavailable);
    const source = new EncodedVideoPacketSource(codec);
    output.addVideoTrack(source, {rotation: await track.getRotation()});
    return (packet: EncodedPacket) => source.add(packet, { decoderConfig });
  }
  const codec = await track.getCodec();
  const decoderConfig = await track.getDecoderConfig();
  if (!codec || !decoderConfig) throw new PreviewError(unavailable);
  const source = new EncodedAudioPacketSource(codec);
  output.addAudioTrack(source);
  return (packet: EncodedPacket) => source.add(packet, { decoderConfig });
}

function waitFor(target: EventTarget, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    function off() {
      target.removeEventListener(event, done);
      target.removeEventListener('error', fail);
      signal.removeEventListener('abort', fail);
    }
    function done() { off(); resolve(); }
    function fail() { off(); reject(signal.reason ?? new PreviewError(unavailable)); }
    signal.addEventListener('abort', fail, {once: true});
    target.addEventListener(event, done);
    target.addEventListener('error', fail);
  });
}

// Repackage original packets (no transcoding). A separate SourceBuffer for
// each track allows independent keyframe lookup and bounded prefetch on seek.
async function streamTrack(track: Track, buffer: SourceBuffer, media: HTMLMediaElement,
    position: number, epoch: number, signal: AbortSignal) {
  const sink = new EncodedPacketSink(track);
  const first = await sink.getKeyPacket(position + epoch) ?? await sink.getFirstKeyPacket();
  signal.throwIfAborted();
  if (!first) throw new PreviewError(unavailable);
  const chunks: Uint8Array[] = [];
  const collect = (data: Uint8Array) => chunks.push(data);
  const output = new Output({target: new NullTarget(), format: new Mp4OutputFormat({
    fastStart: 'fragmented', minimumFragmentDuration: 1, onFtyp: collect, onMoov: collect, onMoof: collect, onMdat: collect,
  })});
  const send = await addTrack(output, track);
  signal.throwIfAborted();
  buffer.timestampOffset = first.timestamp - epoch;
  const flush = async () => {
    signal.throwIfAborted();
    if (!chunks.length) return;
    const bytes = new Uint8Array(chunks.reduce((n, slice) => n + slice.byteLength, 0));
    let offset = 0;
    for (const slice of chunks) { bytes.set(slice, offset); offset += slice.byteLength; }
    chunks.length = 0;
    buffer.appendBuffer(bytes);
    await waitFor(buffer, 'updateend', signal);
    const ranges = buffer.buffered;
    if (!ranges.length) return;
    const end = ranges.end(ranges.length - 1);
    while (end > media.currentTime + 5) await waitFor(media, 'timeupdate', signal);
    if (ranges.start(0) + 14 < media.currentTime) {
      buffer.remove(0, media.currentTime - 8);
      await waitFor(buffer, 'updateend', signal);
    }
  };
  try {
    await output.start();
    let pending = 0;
    for await (const packet of sink.packets(first)) {
      signal.throwIfAborted();
      pending += packet.data.byteLength;
      if (pending > 48 * MiB) throw new PreviewError('关键帧间隔过大，请使用本机播放器打开');
      await send(packet.clone({ timestamp: packet.timestamp - first.timestamp }));
      if (chunks.length > 1) { pending = 0; await flush(); }
    }
    await output.finalize();
    await flush();
  } finally {
    if (output.state === 'started') await output.cancel();
  }
}

function inside(ranges: TimeRanges, time: number) {
  for (let i = 0; i < ranges.length; ++i) if (ranges.start(i) <= time && time < ranges.end(i)) return true;
  return false;
}

export function playFile(media: HTMLMediaElement, file: FileSource, describe: (text: string) => void) {
  let url = '';
  let input: Input | undefined;
  let pump: AbortController | undefined;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const attach = (source: Blob | MediaSource) => {
    signal.throwIfAborted();
    if (!(source instanceof Blob)) {
      // WebKit can attach a MediaSource directly, but rejects its blob:
      // URL in an opaque preview origin. Other engines use the URL form.
      try { media.srcObject = source; return; } catch { /* unsupported */ }
    }
    url = URL.createObjectURL(source);
    media.src = url;
  };
  async function stream() {
    const source = new CustomSource({
      getSize: () => file.size, prefetchProfile: 'fileSystem', maxCacheSize: 6 * MiB,
      read: async (start, end) => {
        signal.throwIfAborted();
        return new Uint8Array(await file.read(start, end - start));
      },
    });
    input = new Input({source, formats: [MP4, QTFF, WEBM, MATROSKA, MP3, OGG, ADTS, FLAC, WAVE]});
    const tracks = (await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])).filter((t): t is Track => !!t);
    if (!tracks.length) return false;
    const codecs = await Promise.all(tracks.map(track => track.getCodecParameterString()));
    const mimes = tracks.map((track, i) => track.type + '/mp4; codecs="' + codecs[i] + '"');
    if (!mimes.every(type => MediaSource.isTypeSupported(type))) return false;
    const duration = await input.getDurationFromMetadata(tracks);
    if (!duration || !Number.isFinite(duration)) return false;
    const epoch = await input.getFirstTimestamp(tracks);
    const mse = new MediaSource();
    attach(mse);
    await waitFor(mse, 'sourceopen', signal);
    mse.duration = duration - epoch;
    const buffers = mimes.map(type => mse.addSourceBuffer(type));
    describe(codecs.map(c => c?.split('.')[0]?.toUpperCase()).join(' · ') + '  /  分段播放');
    function restart() {
      pump?.abort();
      const run = new AbortController();
      pump = run;
      const time = media.currentTime;
      void Promise.all(buffers.map(async (buffer, i) => {
        if (buffer.updating) buffer.abort();
        if (buffer.buffered.length) {
          buffer.remove(0, Infinity);
          await waitFor(buffer, 'updateend', run.signal);
        }
        await streamTrack(tracks[i]!, buffer, media, time, epoch, run.signal);
      })).then(() => {
        if (!run.signal.aborted && mse.readyState === 'open') mse.endOfStream();
      }).catch(e => {
        if (!run.signal.aborted) { run.abort(); file.fail(e, unavailable); }
      });
    }
    media.addEventListener('seeking', () => {
      if (!inside(media.buffered, media.currentTime) && media.currentTime < media.duration) restart();
    }, {signal});
    restart();
    return true;
  }
  async function open() {
    file.check(16 * 1024);
    if ((file.size > 8 * MiB || file.ext === 'mkv') && typeof MediaSource !== 'undefined') {
      try { if (await stream()) return; }
      catch (error) { if (url || signal.aborted) throw error; }
      input?.dispose();
    }
    if (file.size > 160 * MiB) throw new PreviewError('此编码无法分段播放且文件超过 160 MiB，请使用本机播放器打开');
    const data = await file.all(160);
    attach(new Blob([data], {type: types[file.ext]}));
  }
  media.addEventListener('error', () => file.fail(null, unavailable), {signal});
  void open().catch(e => { if (!signal.aborted) file.fail(e, unavailable); });
  return () => {
    lifetime.abort();
    pump?.abort();
    input?.dispose();
    media.pause();
    media.srcObject = null;
    media.removeAttribute('src');
    media.load();
    if (url) URL.revokeObjectURL(url);
  };
}
