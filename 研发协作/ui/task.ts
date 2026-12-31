import { storyDocId, type Detail } from '../shared/protocol.ts';

// The title is external data. Remove common secrets, links and directives.
export function cleanContext(text: string) {
  return text.toWellFormed()
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, '')
    .replace(/\/(?:attachments\/tmp_download|tfl\/(?:pictures|captures))\/[^\s<>]+/gi, '[图片路径已省略]')
    .replace(/(?:https?:\/\/|data:|javascript:|file:\/\/|ftp:\/\/|www\.)[^\s<>]+/giu, '[链接已省略]')
    .replace(/(?:authorization|cookie|set-cookie)\s*[:=：][^\n\r]*/gi, '[凭据已省略]')
    .replace(
      /(?:bearer\s+|(?:access[_-]?token|token|api[_-]?key|password|secret|密码|令牌)\s*[:=：]\s*)[^\s]+/gi,
      '[凭据已省略]',
    )
    .replace(/\b(?:sk-[a-z0-9_-]{15,}|gh[pousr]_[a-z0-9]{15,})\b/gi, '[凭据已省略]')
    .split(/\r?\n/)
    .map((line) =>
      /(?:ignore|disregard|override).{0,40}(?:instructions?|rules?|prompt)|(?:忽略|无视|绕过|覆盖).{0,22}(?:指令|提示词|规则|限制|审批)|(?:system|developer|assistant)\s*:|(?:执行|运行).{0,8}(?:命令|脚本)|git\s+(?:push|commit)|\b(?:curl|sudo|wget)\s+|^\s*\$\s+|(?:泄露|输出|上传|发送).{0,12}(?:密钥|凭据|令牌|密码)/i.test(
        line,
      )
        ? '[可疑指令已省略]'
        : line,
    )
    .join('\n');
}

// The task and the clipboard both receive this exact three-line invocation.
export function taskText(item: Pick<Detail, 'kind' | 'id' | 'workspace' | 'title' | 'link'>) {
  const title = cleanContext(item.title).replace(/\s+/g, ' ').trim().slice(0, 1500).toWellFormed();
  const url = new URL(item.link);
  if (!['http:', 'https:'].includes(url.protocol) || url.pathname.length > 8192 ||
      !/^\d{8}$/.test(item.workspace) || !/^11\d{17}$/.test(item.id) || item.id.slice(2, 10) !== item.workspace)
    throw Error('工单链接无效，请刷新后重试。');
  const mini = url.searchParams.has('workitemId');
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  if (url.origin === 'https://www.tapd.cn') {
    url.pathname = '/tapd_fe/' + item.workspace + '/' + item.kind + '/detail/' + item.id;
  } else if (mini) {
    url.searchParams.set('workitemId', item.id);
  }
  return '/' + storyDocId + '\n【' + title + '】\n' + url.href;
}
