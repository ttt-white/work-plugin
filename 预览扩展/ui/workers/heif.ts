import { heicTo } from 'heic-to/csp';
import { decoder } from '../lib/decode';

decoder(bytes => async () => ({
  picture: await heicTo({ blob: new Blob([bytes], { type: 'image/heic' }), type: 'bitmap' }),
}));
