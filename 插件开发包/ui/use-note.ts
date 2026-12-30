import { useEffect, useState } from 'react';
import { getPanelAPI } from '../src/sdk.ts';

const message = (error: unknown) => (error instanceof Error ? error.message : '无法访问插件存储');

export function useNote(work = getPanelAPI()) {
  const [{ note, saved }, update] = useState<{ note: string; saved: string | null }>({ note: '', saved: null });
  const setNote = (note: string) => update((current) => ({ ...current, note }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readFailed, setReadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [written, setWritten] = useState(false);

  useEffect(() => {
    let sequence = 0;
    async function load() {
      const request = ++sequence;
      try {
        const { host, storage } = work;
        if (!host.has('storage.get') || !host.has('storage.set')) throw new Error('请在清单中声明 storage:own');
        const value = await storage.get('note');
        if (request !== sequence) return;
        if (value !== null && typeof value !== 'string') throw new Error('笔记存储格式不匹配，已保留原数据');
        const text = value ?? '';
        setReadFailed(false);
        setError('');
        const draft = work.pageState?.get();
        // A sibling may save while this view is cached. Refresh a clean note,
        // and keep any local edits, including edits made during the read.
        update((current) => ({
          note:
            current.saved === null && typeof draft === 'string'
              ? draft
              : current.saved === null || current.note === current.saved
                ? text
                : current.note,
          saved: text,
        }));
      } catch (cause) {
        if (request === sequence) {
          setReadFailed(true);
          setError(message(cause));
        }
      }
    }
    const changes = work.storage.onDidChange(({ key }) => {
      if (key === 'note') void load();
    });
    void load();
    return () => {
      sequence++;
      changes.dispose();
    };
  }, [attempt, work]);

  const dirty = saved !== null && note !== saved;
  useEffect(() => {
    if (saved !== null) work.pageState?.set(dirty ? note : null);
  }, [note, saved, work, dirty]);
  async function save() {
    if (!dirty || saving || readFailed) return;
    setError('');
    setSaving(true);
    try {
      await work.storage.set('note', note);
      update((current) => ({ ...current, saved: note }));
      setWritten(true);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setSaving(false);
    }
  }

  return {
    note,
    setNote,
    saved,
    saving,
    written,
    dirty,
    error,
    readFailed,
    save,
    retry: () => {
      setError('');
      setAttempt((n) => n + 1);
    },
  };
}
