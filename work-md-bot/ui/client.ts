import type { PanelAPI, JSONValue, RequestOptions } from "../src/sdk";
import type {
  BotActivity,
  BotCardRequest,
  BotCardSpec,
  BotControl,
  BotFollowUp,
  BotInbox,
  BotInboxEntry,
  BotInboxPage,
  BotMessageState,
  BotPlan,
  BotPost,
  BotPreferences,
  BotProfile,
  BotSchedule,
  BotScope,
  BotSubmission,
  BotTaskBinding,
  BotTaskFeed,
  BotTaskPage,
  BotTaskRef,
  BotTodoView,
  BotTopic,
} from "./contracts";
export function createMessagesClient(work: PanelAPI) {
  function bind<A extends unknown[], R>(
    method: string,
    values: (...args: A) => unknown[],
  ) {
    const invoke = async (options: RequestOptions, ...args: A): Promise<R> => {
      let reply = (await work.plugin.request(
        "messages.call",
        { method, args: values(...args) } as JSONValue,
        options,
      )) as { value?: R; part?: string; more?: string };
      if ("value" in reply) return reply.value as R;
      const bytes: number[] = [];
      let size = 0;
      while (reply.part) {
        const part = atob(reply.part);
        size += part.length;
        if (size > 32 * 1024 * 1024) throw Error("消息响应过大");
        for (let i = 0; i < part.length; i++) bytes.push(part.charCodeAt(i));
        if (!reply.more) break;
        reply = (await work.plugin.request(
          "messages.chunk",
          { id: reply.more },
          options,
        )) as typeof reply;
      }
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes))) as R;
    };
    const fn = (...args: A) => invoke({}, ...args);
    return Object.assign(fn, {
      with:
        (options: RequestOptions) =>
        (...args: A) =>
          invoke(options, ...args),
    });
  }
  return {
    mdReadRules: bind<[BotScope], import('./md-contracts').MDRules>('MDReadRules', scope=>[scope]),
    mdPreview: bind<[import('./md-contracts').MDInput], import('./md-contracts').MDPreview>('MDPreview', input=>[input]),
    mdConfirm: bind<[string,string],string>('MDConfirm',(id,digest)=>[id,digest]),
    mdHistory: bind<[],import('./md-contracts').MDPreview[]>('MDHistory',()=>[]),
    mdVerificationDecide: bind<[import('../src/sdk').VerificationOperation],import('../src/sdk').VerificationRecord>('MDVerificationDecide',op=>[op]),
    mdVerificationRetry: bind<[import('../src/sdk').VerificationOperation],import('../src/sdk').VerificationRecord>('MDVerificationRetry',op=>[op]),
    readDelivery: bind<[BotTaskRef], import("./contracts").MessageDelivery>(
      "ReadDelivery",
      (ref) => [ref],
    ),
    readCatalog: bind<
      [],
      {
        models: { agent: string; value: string; label: string }[];
        projects: string[];
      }
    >("ReadCatalog", () => []),
    readSessions: bind<[], import("./contracts").SessionRecord[]>(
      "ReadSessions",
      () => [],
    ),
    addBotNote: bind<[string, string], void>(
      "AddBotNote",
      (kind: string, body: string) => [kind, body],
    ),
    archiveBotEntry: bind<[string, number, boolean], void>(
      "ArchiveBotEntry",
      (topic: string, seq: number, archive: boolean) => [topic, seq, archive],
    ),
    botActivity: bind<[], BotActivity>("BotActivity", () => []),
    botPreferences: bind<[], BotPreferences>("BotPreferences", () => []),
    confirmFollowUp: bind<[BotFollowUp], BotSchedule>(
      "ConfirmFollowUp",
      (in_: BotFollowUp) => [in_],
    ),
    confirmPaneReady: bind<[BotTaskRef], boolean>(
      "ConfirmPaneReady",
      (ref: BotTaskRef) => [ref],
    ),
    confirmPlan: bind<[string, number], string>(
      "ConfirmPlan",
      (id: string, revision: number) => [id, revision],
    ),
    confirmSchedule: bind<[BotSchedule], BotSchedule>(
      "ConfirmSchedule",
      (in_: BotSchedule) => [in_],
    ),
    controlTask: bind<[BotControl], void>("ControlTask", (c: BotControl) => [
      c,
    ]),
    /**
     * A local card is recorded only in this Work profile. Named contributors
     * are attribution labels, never remote identities or delivery addresses.
     */
    createBotCard: bind<[string, string, BotCardSpec], void>(
      "CreateBotCard",
      (topic: string, requestID: string, spec: BotCardSpec) => [
        topic,
        requestID,
        spec,
      ],
    ),
    /**
     * Declining a proposed draft never cancels running work. A stale card cannot
     * reject a newer revision from another window.
     */
    declinePlan: bind<[string, number], void>(
      "DeclinePlan",
      (id: string, revision: number) => [id, revision],
    ),
    /**
     * Deletion removes entries from the message catalogue. Historical deliveries
     * and running workers keep their original records and execution identities.
     */
    deleteBot: bind<[string, number], void>(
      "DeleteBot",
      (id: string, revision: number) => [id, revision],
    ),
    deleteTopic: bind<[string], void>("DeleteTopic", (id: string) => [id]),
    dismissSchedule: bind<[string, number], void>(
      "DismissSchedule",
      (topic: string, revision: number) => [topic, revision],
    ),
    listBots: bind<[], BotProfile[]>("ListBots", () => []),
    listConversations: bind<[string], BotInbox>(
      "ListConversations",
      (search: string) => [search],
    ),
    /**
     * ListReadyTasks includes active runs and just-finished runs still attached
     * to a pane. Only history is paginated, never the scheduler's ready queue.
     */
    listReadyTasks: bind<[string[]], BotTaskBinding[]>(
      "ListReadyTasks",
      (tracked: string[]) => [tracked],
    ),
    markRead: bind<[string, number], void>(
      "MarkRead",
      (id: string, through: number) => [id, through],
    ),
    /**
     * A message has one explicit workspace topic, shared across desktop windows.
     * Creating or opening it never dispatches a worker or sends the quoted text.
     */
    openMessageTopic: bind<[string, number, BotScope], BotTopic>(
      "OpenMessageTopic",
      (source: string, seq: number, scope: BotScope) => [source, seq, scope],
    ),
    /** Resuming uses a fresh time preview and the normal confirmation path. */
    pauseSchedule: bind<[BotSchedule], BotSchedule>(
      "PauseSchedule",
      (in_: BotSchedule) => [in_],
    ),
    /** A plan, never the inbox, is bound to a verified local checkout. */
    planWorkspace: bind<[BotScope], BotScope>(
      "PlanWorkspace",
      (scope: BotScope) => [scope],
    ),
    previewFollowUp: bind<[BotFollowUp], BotFollowUp>(
      "PreviewFollowUp",
      (in_: BotFollowUp) => [in_],
    ),
    /**
     * PreviewPlan stores a draft without dispatching. The desktop uses SubmitPlan
     * for both inferred requests and manually configured tasks.
     */
    previewPlan: bind<[BotScope, string, BotPlan], BotPlan>(
      "PreviewPlan",
      (scope: BotScope, owner: string, p: BotPlan) => [scope, owner, p],
    ),
    previewSchedule: bind<[BotSchedule], BotSchedule>(
      "PreviewSchedule",
      (in_: BotSchedule) => [in_],
    ),
    readBotInbox: bind<[boolean, number], BotInboxPage>(
      "ReadBotInbox",
      (archived: boolean, before: number) => [archived, before],
    ),
    readBotInboxEntry: bind<[string, number], BotInboxEntry>(
      "ReadBotInboxEntry",
      (topic: string, seq: number) => [topic, seq],
    ),
    readBotInboxIndex: bind<[], BotInboxPage>("ReadBotInboxIndex", () => []),
    readDingTalkTodos: bind<[], BotTodoView>("ReadDingTalkTodos", () => []),
    readMessageStates: bind<[string, number[]], BotMessageState[]>(
      "ReadMessageStates",
      (id: string, seqs: number[]) => [id, seqs],
    ),
    /**
     * The cursor also advances for transient streaming output, independently of
     * durable orchestration revisions. A new subscription requests a full snapshot.
     */
    readTaskFeed: bind<[BotTaskRef[], number], BotTaskFeed>(
      "ReadTaskFeed",
      (refs: BotTaskRef[], after: number) => [refs, after],
    ),
    /**
     * The cursor is the last complete run on a page. A new scheduled occurrence
     * cannot shift the boundary or split a dependency graph across two pages.
     */
    readTaskHistory: bind<[string, string], BotTaskPage>(
      "ReadTaskHistory",
      (topic: string, beforeRun: string) => [topic, beforeRun],
    ),
    readTopic: bind<[string, number], BotTopic>(
      "ReadTopic",
      (id: string, before: number) => [id, before],
    ),
    removeBotNote: bind<[string], void>("RemoveBotNote", (id: string) => [id]),
    renameTopic: bind<[string, string], void>(
      "RenameTopic",
      (id: string, title: string) => [id, title],
    ),
    /**
     * Each action re-reads the local card and binds it to the original topic,
     * speaker and revision. A dialog from another window cannot win twice.
     */
    respondToCard: bind<[BotCardRequest], void>(
      "RespondToCard",
      (in_: BotCardRequest) => [in_],
    ),
    resumeFollowUp: bind<[BotSchedule], BotSchedule>(
      "ResumeFollowUp",
      (in_: BotSchedule) => [in_],
    ),
    retryFollowUp: bind<[BotSchedule, string], void>(
      "RetryFollowUp",
      (in_: BotSchedule, occurrence: string) => [in_, occurrence],
    ),
    retryMessage: bind<[string, number, string, string], string>(
      "RetryMessage",
      (topic: string, seq: number, model: string, request: string) => [
        topic,
        seq,
        model,
        request,
      ],
    ),
    saveBot: bind<[BotProfile], BotProfile>(
      "SaveBot",
      (profile: BotProfile) => [profile],
    ),
    saveBotPreferences: bind<[BotPreferences], BotPreferences>(
      "SaveBotPreferences",
      (p: BotPreferences) => [p],
    ),
    sendMessage: bind<[BotPost], string>("SendMessage", (post: BotPost) => [
      post,
    ]),
    /**
     * A snooze only moves a pending entry in the local inbox. No worker,
     * approval, collection deadline or automation schedule is changed.
     */
    snoozeBotEntry: bind<[string, number, number], void>(
      "SnoozeBotEntry",
      (topic: string, seq: number, until: number) => [topic, seq, until],
    ),
    submitPlan: bind<
      [BotScope, string, BotPlan, string, string],
      BotSubmission
    >(
      "SubmitPlan",
      (
        scope: BotScope,
        owner: string,
        plan: BotPlan,
        requestID: string,
        origin: string,
      ) => [scope, owner, plan, requestID, origin],
    ),
    /**
     * Only a user-selected inbox entry is sent for summarization. Reserve a daily
     * attempt before invoking a provider, so multiple windows cannot overspend.
     */
    summarizeBotEntry: bind<[string, number], string>(
      "SummarizeBotEntry",
      (topic: string, seq: number) => [topic, seq],
    ),
    unread: bind<[], number>("Unread", () => []),
  } as const;
}
