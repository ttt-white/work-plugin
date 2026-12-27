import { useEffect, useState } from 'react';
import { getPanelAPI } from '../src/sdk.ts';

const message = (error: unknown) => (error instanceof Error ? error.message : '无法访问插件存储');

export function useNote() {
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [written, setWritten] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const { host, storage } = getPanelAPI();
      if (!host.has('storage.get') || !host.has('storage.set')) throw new Error('请在清单中声明 storage:own');
      const value = await storage.get('note');
      if (!active) return;
      const text = typeof value === 'string' ? value : '';
      setNote(text);
      setSaved(text);
    }
    void load().catch((cause) => {
      if (active) setError(message(cause));
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const dirty = saved !== null && note !== saved;
  async function save() {
    if (!dirty || saving) return;
    setError('');
    setSaving(true);
    try {
      await getPanelAPI().storage.set('note', note);
      setSaved(note);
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
    save,
    retry: () => {
      setError('');
      setAttempt((n) => n + 1);
    },
  };
}
