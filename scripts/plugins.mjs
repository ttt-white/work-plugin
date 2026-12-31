import { resolve } from 'node:path';

// work-plugin is the reference SDK. Never treat its quick-note example as a build target.
export const root = resolve(import.meta.dirname, '..');
export const plugins = ['钉钉助手', '研发协作', '预览扩展', '智能测试助手', '网页自动化测试'];
// Native pages use their own build and never receive the React UI snapshot.
export const nativePlugins = ['终端'];
export const allPlugins = [...plugins, ...nativePlugins];
