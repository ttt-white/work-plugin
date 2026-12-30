import { itemKey, person, type Identity, type Requests, type Timesheet, type TimesheetForm, type TimesheetResult, type TimesheetSubmission } from '../shared/protocol.ts';
import { timeSpentKey, timesheetMemoLimit, timesheetPageSize, validSpentDate, validTimeSpent } from '../shared/timesheets.ts';
import { rows, trimCache, validId, value, workspace_id, type Raw } from './data.ts';
import { requestError, TapdError } from './errors.ts';
import type { Method, Tool } from './mcp.ts';
import type { TapdReader } from './tapd.ts';

export class Timesheets {
  private readonly pending = new Set<string>();
  private readonly used = new Map<string, true>();
  private readonly reader: TapdReader;
  private readonly call: Tool;
  private readonly has: (name: Method) => boolean;
  constructor(reader: TapdReader, call: Tool, has: (name: Method) => boolean) {
    this.reader = reader; this.call = call; this.has = has;
  }

  private parse(target: Identity, raw: Raw): Timesheet {
    const id = value(raw.id), date = value(raw.spentdate), owner = value(raw.owner);
    const duration = typeof raw.timespent === 'number' || typeof raw.timespent === 'string' ? String(raw.timespent) : '';
    if (String(raw.workspace_id) !== target.workspace || value(raw.entity_id) !== target.id || raw.entity_type !== target.kind || !validId(id))
      throw new TapdError('花费记录不属于当前项目或工单。');
    if (!validSpentDate(date) || !owner || !/^\d+(?:\.\d+)?$/.test(duration) || !Number.isFinite(Number(duration)))
      throw new TapdError('花费记录的数据不完整，请在 TAPD 核对。');
    return { id, owner, date, duration, memo: value(raw.memo, 16000), modified: value(raw.modified) };
  }

  async list(input: Requests['tapd.timesheets'][0], signal: AbortSignal) {
    if (!this.has('get_timesheets')) throw new TapdError('当前 MCP 未提供花费工时查询工具。');
    const options = {
      entity_type: input.kind, entity_id: input.id, include_parent_story_timesheet: 0, is_delete: 0,
      fields: 'id,workspace_id,entity_type,entity_id,owner,spentdate,timespent,memo,modified',
      order: 'spentdate desc,id desc', page: input.page, limit: timesheetPageSize,
      ...(input.date && { spentdate: input.date }), ...(input.owner && { owner: input.owner }),
    };
    const batch = rows(await this.call('get_timesheets', { workspace_id, options }, signal), 'Timesheet');
    const records = batch.map((r) => this.parse(input, r));
    if (records.some((r) => (input.date && r.date !== input.date) || (input.owner && r.owner !== input.owner)) || new Set(records.map((r) => r.id)).size !== records.length)
      throw new TapdError('花费记录与查询条件不匹配，请刷新后重试。');
    return { records, hasMore: batch.length === timesheetPageSize, updatedAt: Date.now() };
  }

  private async members(signal: AbortSignal) {
    const response = await this.call('get_workspace_users', { workspace_id, options: { fields: 'user,name' } }, signal);
    const members = rows(response, 'WorkspaceUser').map((r) => value(r.user)).filter(Boolean);
    return [...new Set(members)].sort((a, b) => a.localeCompare(b, 'zh'));
  }

  async form(target: Identity, signal: AbortSignal): Promise<TimesheetForm> {
    await this.reader.one(target, signal);
    let members: string[] = [], disabledReason = '';
    try { members = await this.members(signal); } catch (error) {
      signal.throwIfAborted();
      disabledReason = requestError(error, signal).message;
    }
    if (!members.length) disabledReason ||= '未取得项目成员，暂时无法新增花费，请在 TAPD 填写。';
    const create = this.has('add_timesheets') && !!members.length;
    const update = this.has('update_timesheets');
    if (!this.has('add_timesheets') && !update) disabledReason = '当前 MCP 未提供花费工时填写工具，可以查看已有记录。';
    return { members, defaultOwner: members.includes(person) ? person : members.length === 1 ? members[0]! : '', create, update, disabledReason };
  }

  async submit(input: TimesheetSubmission, signal: AbortSignal): Promise<TimesheetResult> {
    if (!validId(input.id) || input.workspace !== String(workspace_id) || !validSpentDate(input.date) || !validTimeSpent(input.duration) || !input.owner.trim() || input.owner.length > 256 || input.memo.length > timesheetMemoLimit || input.memo.includes('\0') || !input.memo.isWellFormed() || input.confirm !== true)
      throw new TapdError('请填写有效的人员、日期、时长和备注。');
    if (!this.has('get_timesheets')) throw new TapdError('当前 MCP 无法核对花费记录，请在 TAPD 填写。');
    const key = itemKey(input) + '/' + input.owner + '/' + input.date;
    if (this.pending.has(key)) throw new TapdError('这一天的花费正在提交，请稍候。');
    if (this.used.has(input.submissionId)) throw new TapdError('本次花费提交已处理，请刷新记录核对。');
    this.pending.add(key);
    this.used.set(input.submissionId, true);
    trimCache(this.used, 512);
    const lookup = () => this.list({ ...input, page: 1 }, signal);
    const matches = (r: Timesheet) => timeSpentKey(r.duration) === timeSpentKey(input.duration) && r.memo === input.memo;
    try {
      let current: Timesheet | undefined;
      try {
        await this.reader.one(input, signal);
        const page = await lookup();
        if (page.hasMore || page.records.length > 1) throw new TapdError('同一人员在这一天有多条花费记录，请在 TAPD 核对后修改。');
        current = page.records[0];
        if (input.record) {
          if (!current || current.id !== input.record.id) throw new TapdError('原花费记录已变化或被删除，请刷新后重试。');
          if (!this.has('update_timesheets')) throw new TapdError('当前 MCP 未提供花费工时更新工具。');
          if (!current.modified || current.modified !== input.record.modified)
            return { status: 'conflict', record: current, message: '花费记录已被修改，请核对最新记录后再保存。' };
          if (matches(current)) return { status: 'saved', record: current };
        } else {
          if (current) return { status: 'conflict', record: current, message: '该人员在所选日期已有花费记录，请核对后更新这条记录。' };
          if (!this.has('add_timesheets')) throw new TapdError('当前 MCP 未提供花费工时新增工具。');
          if (!(await this.members(signal)).includes(input.owner)) throw new TapdError('请选择当前项目成员。');
        }
        signal.throwIfAborted();
      } catch (error) { return { status: 'failed', message: requestError(error, signal).message }; }

      let writeError: unknown;
      try {
        const options = { timespent: input.duration, memo: input.memo, ...(current
          ? { id: current.id }
          : { entity_type: input.kind, entity_id: input.id, owner: input.owner, spentdate: input.date }) };
        await this.call(current ? 'update_timesheets' : 'add_timesheets', { workspace_id, options }, signal);
      } catch (error) { writeError = error; }
      // A lost receipt may still represent a successful write. Read back once;
      // never resend a create or update automatically.
      try {
        const page = await lookup();
        const saved = page.records.length === 1 && !page.hasMore ? page.records[0] : undefined;
        if (saved && matches(saved) && (!current || saved.id === current.id)) {
          await this.reader.afterSave(input, []).catch(() => {});
          return { status: 'saved', record: saved };
        }
      } catch { /* Keep the draft when a readback cannot verify this write. */ }
      if (writeError && /拒绝访问|过于频繁|未提供|不支持/.test(requestError(writeError, signal).message))
        return { status: 'failed', message: requestError(writeError, signal).message };
      return { status: 'unknown', message: '未能确认花费是否保存成功，请先核对提交结果或在 TAPD 查看，避免重复填写。' };
    } finally { this.pending.delete(key); }
  }
}
