import { NotebookPen, Save } from 'lucide-react';
import type { ReactPanelProps } from '../src/sdk.ts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { useNote } from './use-note.ts';
import './theme.css';

// This page and the quick panel share only the note and its storage logic.
export default function Notebook({ work }: Pick<ReactPanelProps, 'work' | 'visible'>) {
  const { note, setNote, saved, saving, dirty, error, readFailed, save, retry } = useNote(work);
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 sm:p-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <NotebookPen aria-hidden />
          我的笔记
        </h1>
        <Button size="sm" disabled={!dirty || saving || readFailed} onClick={() => void save()}>
          {saving ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />}保存笔记
        </Button>
      </header>
      <Separator />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            {error}
            {readFailed && (
              <Button variant="outline" size="sm" onClick={retry}>
                重新读取
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      <FieldGroup>
        <Field data-disabled={saved === null}>
          <FieldLabel className="sr-only" htmlFor="document">
            笔记正文
          </FieldLabel>
          <Textarea
            id="document"
            rows={16}
            maxLength={20000}
            disabled={saved === null}
            value={note}
            placeholder="写下要记住的事…"
            className="resize-y leading-7"
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                event.preventDefault();
                void save();
              }
            }}
          />
        </Field>
      </FieldGroup>
      <footer className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>
          {Array.from(note).length} 字 · {note ? note.split('\n').length : 0} 行
        </span>
        <span role="status">
          {saved === null
            ? error
              ? '读取失败'
              : '正在读取…'
            : saving
              ? '正在保存…'
              : dirty
                ? '尚未保存'
                : '与右侧便签共享本机内容'}
        </span>
      </footer>
    </main>
  );
}
