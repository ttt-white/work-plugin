// Only messages written by the plugin may cross the Worker boundary. MCP errors
// and parser diagnostics can contain private descriptions, headers or tokens.
export class TapdError extends Error {}
export class RateLimitError extends TapdError {
  constructor(seconds = 60) {
    super('TAPD 请求过于频繁（429）。已暂停新请求，请在 ' + seconds + ' 秒后按需刷新。');
  }
}

export function requestError(error: unknown, signal?: AbortSignal): TapdError {
  if (error instanceof TapdError) return error;
  if (signal?.aborted) return new TapdError('请求已取消。');
  const message = error instanceof Error ? error.message : String(error);
  if (/\b429\b|too many requests|rate.limit|频繁|请求频率/i.test(message)) return new RateLimitError();
  if (/ENOENT/.test(message)) return new TapdError('找不到 TAPD MCP 启动程序。请确认已安装 uvx 或 mcp-server-tapd。');
  if (/timeout|timed out|超时/i.test(message)) return new TapdError('TAPD 请求超时，请检查网络后重试。');
  if (/401|403|unauthorized|forbidden|认证|授权|权限|令牌|token/i.test(message)) {
    return new TapdError('TAPD 拒绝访问，请检查 MCP 凭据和项目权限。');
  }
  if (/nick|昵称/i.test(message)) return new TapdError('未获取到用户昵称，请在 MCP 环境中设置 CURRENT_USER_NICK。');
  if (/connection closed|not connected/i.test(message)) return new TapdError('TAPD MCP 连接已断开，请重新连接。');
  return new TapdError('未能从 TAPD 获取数据，请检查 MCP 配置和网络后重试。');
}
