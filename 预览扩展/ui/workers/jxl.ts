import decode, { init } from '@jsquash/jxl/decode.js';
import encoded from 'virtual:jxl-decoder';
import { decoder } from '../lib/decode';

decoder(bytes => async () => {
  const wasmBinary = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  await init({ wasmBinary });
  return { picture: await decode(bytes) };
});
