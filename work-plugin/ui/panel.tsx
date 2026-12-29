import { Check, Expand, NotebookPen, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { getPanelAPI } from '../src/sdk.ts';
import { useNote } from './use-note.ts';
import './theme.css';

function QuickNote() {
  const { note, setNote, saved, saving, written, dirty, error, save, retry } = useNote();
  const [canOpenPage, setCanOpenPage] = useState(false);
  const [pageError, setPageError] = useState('');
  useEffect(() => {
    if (saved === null) return;
    const api = getPanelAPI();
    const update = () => setCanOpenPage(api.host.has('work.openPage'));
    update();
    const listener = api.on('host.methodsChanged', update);
    return () => listener.dispose();
  }, [saved]);
  async function openPage() {
    setPageError('');
    try {
      await getPanelAPI().host.call('work.openPage');
    } catch (cause) {
      setPageError(cause instanceof Error ? cause.message : '无法打开笔记页，请重试');
    }
  }
  return (
    <main className="mx-auto max-w-2xl p-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <NotebookPen className="size-4" aria-hidden />
            我的便签
            {canOpenPage && (
              <Button
                className="ml-auto"
                variant="ghost-muted"
                size="icon-toolbar"
                aria-label="打开笔记页"
                title={dirty ? '请先保存便签' : '打开笔记页'}
                disabled={dirty || saving}
                onClick={() => void openPage()}
              >
                <Expand data-icon="inline-end" />
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field data-disabled={saved === null}>
              <FieldLabel htmlFor="note" className="sr-only">
                便签内容
              </FieldLabel>
              <Textarea
                id="note"
                rows={10}
                maxLength={20000}
                value={note}
                disabled={saved === null}
                placeholder="记下想法，稍后继续…"
                className="resize-y"
                onChange={(event) => setNote(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
            </Field>
            {(error || pageError) && (
              <Alert variant="destructive">
                <AlertDescription>{error || pageError}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-2">
          <span id="status" role="status" className="text-muted-foreground flex items-center gap-1 text-xs">
            {saving ? (
              '正在保存…'
            ) : saved === null ? (
              error ? (
                '读取失败'
              ) : (
                '正在读取…'
              )
            ) : dirty ? (
              '尚未保存'
            ) : written ? (
              <>
                <Check className="size-3.5" aria-hidden />
                已保存到本机
              </>
            ) : (
              '仅保存在本机'
            )}
          </span>
          {error && saved === null ? (
            <Button variant="outline" size="sm" onClick={retry}>
              重新读取
            </Button>
          ) : (
            <Button id="save" size="sm" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} 保存
            </Button>
          )}
        </CardFooter>
      </Card>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<QuickNote />);
