import { checkPixels, PreviewError } from './source';

export type Labels = { title: string; depth?: number; hidden?: boolean }[];
export type Picture = ImageData | ImageBitmap;
export type Decoded = { picture: Picture; count?: number; labels?: Labels };
export type Result = Decoded | { error: string };
export type Decode = (index: number) => Decoded | Promise<Decoded>;

// A preview owns one isolated Worker. The file is transferred once and kept
// there for lazy layer/page reads, never cloned per page or per zoom level.
export function decoder(open: (source: ArrayBuffer) => Decode) {
  let decode: Decode;
  self.onmessage = async ({ data }: MessageEvent<{ bytes?: ArrayBuffer; index: number }>) => {
    try {
      if (data.bytes) decode = open(data.bytes);
      const result = await decode(data.index);
      const { picture } = result;
      checkPixels(picture.width, picture.height);
      const transferable = picture instanceof ImageData ? picture.data.buffer : picture;
      self.postMessage(result, { transfer: [transferable] });
    } catch (error) {
      self.postMessage({ error: error instanceof PreviewError ? error.message : '无法解码图片，请确认格式、色彩模式和文件完整性' });
    }
  };
}
