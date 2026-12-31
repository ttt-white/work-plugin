import { decode } from 'tiff';
import { decoder } from '../lib/decode';
import { checkPixels, MiB, PreviewError } from '../lib/source';

decoder(bytes => {
  const pages = decode(bytes, { ignoreImageData: true });
  return index => {
    const info = pages[index];
    if (!info) throw new PreviewError('未找到 TIFF 页面');
    const { width, height, samplesPerPixel: channels, bitsPerSample: depth, type } = info;
    checkPixels(width, height);
    if (channels < 1 || channels > 4 || width * height * channels * depth > 160 * MiB * 8)
      throw new PreviewError('TIFF 通道数或单页尺寸超过限制，请使用本机应用打开');
    const page = decode(bytes, { pages: [index] })[0]!;
    const { data, alpha } = page;
    const picture = new ImageData(width, height);
    const out = picture.data;
    const palette = type === 3 ? page.palette : null;
    const factor = depth === 32 ? 255 : 255 / (2 ** depth - 1);
    for (let p = 0, i = 0; p < out.length; p += 4, i += channels) {
      if (palette) {
        const color = palette[data[i]!]!;
        out[p] = color[0] / 257;
        out[p + 1] = color[1] / 257;
        out[p + 2] = color[2] / 257;
      } else {
        out[p] = data[i]! * factor;
        out[p + 1] = data[i + (type === 2 ? 1 : 0)]! * factor;
        out[p + 2] = data[i + (type === 2 ? 2 : 0)]! * factor;
      }
      out[p + 3] = alpha ? data[i + channels - 1]! * factor : 255;
    }
    return {picture, count: pages.length};
  };
});
