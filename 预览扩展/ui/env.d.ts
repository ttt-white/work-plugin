/// <reference types="vite/client" />
declare module 'virtual:jxl-decoder' {
  const base64: string;
  export default base64;
}
declare module 'virtual:office-wasm' {
  export function parserURL(): Promise<string>;
}
