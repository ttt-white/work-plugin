import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Keep the PNG playback protocol in the sidecar overlay while Work and Test
// consume the merged plugin. No application checkout is modified.
export function videoPlayback(read, overlay) {
  const change = (name, edits) => {
    let text = read(name);
    for (const [from, to] of edits) {
      const next = text.replace(from, to);
      if (next === text) throw Error('请核对连续录屏接口 ' + name);
      text = next;
    }
    overlay(name, text);
  };
  change('work_service.go', [
    ['leases map[string]context.CancelFunc', 'videos *workPlayback\n leases map[string]context.CancelFunc'],
    ['leases:map[string]context.CancelFunc{}', 'videos:newWorkPlayback(),leases:map[string]context.CancelFunc{}'],
    ['v.desktop.closeCaptures()', 'v.videos.closeFrame("",true);v.desktop.closeCaptures()'],
  ]);
  change('work_runs.go', [['type workArgs struct {', 'type workArgs struct {\n Token string\n OffsetMS int64']]);
  change('work_actions.go', [['all:=p.Method=="internal.revoke"', 'all:=p.Method=="internal.revoke"\n v.videos.closeFrame(p.Frame,all)']]);
  change('work_transport.go', [['\tv.mu.Lock()', '\tif p.Method == "testing.video.read" || p.Method == "testing.video.close" || p.Method == "internal.video.cancel" { return v.video(ctx,p,a) }\n\tv.mu.Lock()']]);
  overlay('work_video.go', readFileSync(join(import.meta.dirname, 'video.go'), 'utf8'));
}
