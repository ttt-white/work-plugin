import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const work = resolve(process.env.WORK_SOURCE || join(root, '../../应用/chat'));
const env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer' };
const helper = join(root, '.cache/probe/runtime/darwin-arm64/WorkTerminal');
const options = { cwd: work, env, stdio: 'inherit' };
execFileSync('./node_modules/.bin/mygo', ['native', 'check', 'internal/nativeview'], options);
execFileSync('go', ['run', './scripts/check/verify-native-view', ...(process.argv.includes('--manual') ? ['-manual'] : []), helper], options);
