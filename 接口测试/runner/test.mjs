import { withService, testRoot } from './build.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
withService(({ file, temp }) => {
  const spec = JSON.parse(readFileSync(file, 'utf8'))
  const name = 'work_api_flow_test.go'
  spec.Replace[join(testRoot, 'backend', name)] = join(import.meta.dirname, name)
  spec.Replace[join(testRoot, 'backend/work_local_credentials_test.go')] = join(import.meta.dirname, 'local_credentials_test.go')
  const transport = join(testRoot, 'backend/work_transport.go')
  const source = readFileSync(transport, 'utf8')
  if (source.startsWith('//go:build workrunner')) {
    const output = join(temp, 'work_transport.go')
    writeFileSync(output, source.slice(source.indexOf('\n') + 1))
    spec.Replace[transport] = output
  }
  writeFileSync(file, JSON.stringify(spec))
  execFileSync('go', ['test', '-count=1', '-overlay', file, '-run', '^Test(WorkAPI.*|WorkLocalCredentials.*|API.*|FlowBindings)$', './backend'], {
    cwd: testRoot,
    stdio: 'inherit',
  })
})
