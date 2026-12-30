export const connectionKey = 'build-center.connection.v1';
export type PluginConnection = { mode: 'plugin'; url: string; authorization: string };
export type ConnectionSettings = { mode: 'local' } | PluginConnection;
export type ConnectionInfo = { mode: 'local' | 'plugin'; url: string; hasAuthorization: boolean };
export type ConnectionUpdate =
  | { mode: 'local' }
  | { mode: 'plugin'; url: string; authorization?: string; clearAuthorization?: boolean };
