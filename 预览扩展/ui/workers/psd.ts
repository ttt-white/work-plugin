import { getCompositeImageData, getLayerImageData, initializeCanvas, readPsd, type Layer, type PixelData } from 'ag-psd';
import { decoder, type Labels } from '../lib/decode';
import { checkPixels, MiB, PreviewError } from '../lib/source';

initializeCanvas(() => { throw new Error('Bitmap decoding only'); }, (w, h) => new ImageData(w, h));
function rgba({ width, height, data }: PixelData) {
  const result = new ImageData(width, height);
  if (data instanceof Uint8ClampedArray || data instanceof Uint8Array) result.data.set(data);
  else {
    const factor = data instanceof Uint16Array ? 1 / 257 : 255;
    for (let i = 0; i < data.length; ++i) result.data[i] = data[i]! * factor;
  }
  return result;
}

decoder(bytes => {
  const psd = readPsd(bytes, {
    useRawData: true, useImageData: true, skipThumbnail: true, skipLinkedFilesData: true,
    imageResourcesWhitelist: [], totalMemoryLimit: 256 * MiB,
  });
  const layers: Layer[] = [];
  const labels: Labels = [{ title: '合成图' }];
  function list(items: Layer[], depth: number, hidden: boolean) {
    for (const layer of [...items].reverse()) {
      if (layers.length >= 1000 || depth > 64) break;
      if (layer.children) list(layer.children, depth + 1, hidden || !!layer.hidden);
      else if (layer.rawData && (layer.right ?? 0) > (layer.left ?? 0) && (layer.bottom ?? 0) > (layer.top ?? 0)) {
        layers.push(layer);
        labels.push({ title: layer.name || '图层 ' + layers.length, depth, hidden: hidden || layer.hidden });
      }
    }
  }
  list(psd.children ?? [], 0, false);
  return index => {
    const layer = layers[index - 1];
    const width = layer ? layer.right! - layer.left! : psd.width;
    const height = layer ? layer.bottom! - layer.top! : psd.height;
    checkPixels(width, height);
    if (width * height * Math.max(8, psd.bitsPerChannel ?? 8) / 2 > 160 * MiB)
      throw new PreviewError('此图层解码后过大，请用 Photoshop 打开');
    const pixels = layer ? getLayerImageData(layer) : getCompositeImageData(psd);
    if (!pixels) throw new PreviewError(layer ? '此图层没有像素数据' : '缺少合成图，请启用最大兼容性后重新保存');
    return { picture: rgba(pixels), labels: index === 0 ? labels : undefined };
  };
});
