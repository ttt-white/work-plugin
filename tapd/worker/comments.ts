import { itemKey, type CommentResult, type CommentSubmission } from '../shared/protocol.ts';
import { record, trimCache, workspace_id } from './data.ts';
import { requestError, TapdError } from './errors.ts';
import type { Tool } from './mcp.ts';
import type { TapdReader } from './tapd.ts';

// The official MCP passes block-level HTML through its Markdown converter.
// Escape the user's entire message first so pasted markup, links and Markdown
// stay literal. Only these paragraph and line break tags come from the plugin.
export function commentBody(text: string) {
  const safe = text.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return '<p>' + safe.replace(/\r\n?|\n/g, '<br />') + '</p>';
}

export class CommentWriter {
  readonly disabledReason: string;
  private readonly reader: TapdReader;
  private readonly call: Tool;
  private readonly author?: string;
  private readonly pending = new Set<string>();
  private readonly used = new Map<string, true>();

  constructor(reader: TapdReader, call: Tool, available: boolean, author?: string) {
    this.reader = reader;
    this.call = call;
    this.author = author;
    this.disabledReason = !available
      ? '当前 MCP 未提供新增评论工具，请在 TAPD 中评论。'
      : author === ''
        ? '使用公司 API 账号时，请在 MCP 配置中设置 CURRENT_USER_NICK 后重新连接。'
        : '';
  }

  async submit(input: CommentSubmission, signal: AbortSignal): Promise<CommentResult> {
    if (this.disabledReason) throw new TapdError(this.disabledReason);
    const key = itemKey(input);
    if (this.pending.has(key)) throw new TapdError('这张工单的评论正在提交。');
    if (this.used.has(input.submissionId)) throw new TapdError('该次提交已处理，请刷新评论核对。');
    this.pending.add(key);
    this.used.set(input.submissionId, true);
    trimCache(this.used, 512);
    try {
      // Confirm this ID is readable as the selected type before the single write.
      try {
        await this.reader.one(input, signal);
        signal.throwIfAborted();
      } catch (error) {
        return { status: 'failed', message: '未提交评论。' + requestError(error, signal).message };
      }
      const entry_type = input.kind === 'story' ? 'stories' : 'bug';
      const description = commentBody(input.text);
      const options = { entry_id: input.id, entry_type, description, ...(this.author && { author: this.author }) };
      try {
        const response = await this.call('create_comments', { workspace_id, options }, signal);
        this.reader.invalidateComments(input);
        const data = record(record(response).data);
        const raw = record(data.Comment ?? data);
        // Some servers return only the new ID. Never substitute a missing ID
        // or accept a receipt for a different project, issue, or remark.
        const comment = this.reader.comment(input, { workspace_id, ...options, ...raw });
        if (!comment.remark) return { status: 'posted', comment };
      } catch (error) {
        const reason = requestError(error, signal).message;
        if (/拒绝访问|昵称|过于频繁/.test(reason)) return { status: 'failed', message: reason };
      }
      return { status: 'unknown', message: '未能确认评论是否提交成功。请先刷新评论或到 TAPD 核对，避免重复提交。' };
    } finally {
      this.pending.delete(key);
    }
  }
}
