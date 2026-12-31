/** Work Native View, version 0. A separate executable, not a WebView panel. */
export type NativeManifest = {
  protocolVersion: 0;
  platform: 'darwin';
  arch: 'arm64';
  executable: `runtime/darwin-arm64/${string}`;
  resources: 'resources';
};
export type NativePlugin = {
  manifestVersion: 0;
  pluginApi: 0;
  id: string;
  name: string;
  version: string;
  license?: string;
  description?: string;
  engines: { work: '>=0.1.0' };
  execution: 'trusted-native';
  capabilities: ('native:view' | 'workspace:read' | 'notifications:show')[];
  contributes: {
    panels: [{ id: string; title: string; entry: 'native.json'; frame: 'native'; icon?: string; defaultEnabled: false }];
  };
  leftSidebar: [{ panel: string; title: string; frame?: 'native'; defaultEnabled?: boolean }];
};
