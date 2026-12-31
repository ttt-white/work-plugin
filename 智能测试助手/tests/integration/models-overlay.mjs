import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { workOverlay } from '../../host/overlay.mjs';

// Only the integration test replaces the two agent transports with local fixtures.
export function modelsOverlay(host, dir) {
  const files = workOverlay(host, dir);
  const file = join(dir, 'internal/backend/plugin_model_providers.go');
  const original = readFileSync(file, 'utf8');
  const provider = original.replace('"encoding/json"', '"encoding/json"\n"os"\n"os/exec"').replace(
    'cmd := agentCommand(ctx, "pi", req.Path, args...)',
    'cmd := exec.CommandContext(ctx, os.Getenv("TRIAL_NODE"), append([]string{os.Getenv("TRIAL_PI")},args...)...)',
  );
  const isolated = provider.replace(
    'cmd := agentCommand(ctx, "codex", req.Path, args...)',
    'cmd := exec.CommandContext(ctx, os.Getenv("TRIAL_NODE"), append([]string{os.Getenv("TRIAL_CODEX")},args...)...)',
  );
  if (!isolated.includes('TRIAL_PI') || !isolated.includes('TRIAL_CODEX')) throw Error('未安装隔离的 Pi 模拟程序');
  writeFileSync(file, isolated);
  files[join(host, 'internal/backend/trial_models_test.go')] = join(import.meta.dirname, 'trial_models_test.go');
  return files;
}
