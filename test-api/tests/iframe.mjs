import { readFileSync } from 'node:fs'
const read = (name) => readFileSync(new URL('../dist/test-api/' + name, import.meta.url), 'utf8')
const theme = readFileSync(new URL('./theme.css', import.meta.url), 'utf8')
export function documentFor(surface = 'page', scheme = 'light', setup = '') {
  const m = JSON.parse(read('work-plugin.json'))
  const entry = surface === 'panel' ? m.contributes.panels[0].entry : m.leftSidebar[0].entry
  const doc = read(entry)
    .replace(
      /<link rel="stylesheet" href="\.\/(\w+\.css)"\s*\/>/,
      (_, file) => '<style>' + read(file) + '\n' + theme + '</style>',
    )
    .replace(
      /<script src="\.\/(\w+\.js)"><\/script>/,
      (_, file) => '<script>' + read(file).replaceAll('</script', '<\\/script') + '</script>',
    )
  if (/<script src=|<link rel="stylesheet"/.test(doc)) throw Error('安装包内存在未打包的资源')
  return (
    '<!doctype html><html lang="zh-CN" class="' +
    (scheme === 'dark' ? 'dark' : 'light') +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; font-src data:; img-src data:; base-uri \'none\'; form-action \'none\'"><title>接口测试 · Work</title><script>' +
    setup +
    '</script></head>' +
    doc +
    '</html>'
  )
}
export const wrapper =
  '<!doctype html><meta charset="utf-8"><title>接口测试 · Work 预览</title><style>body{margin:0}iframe{width:100vw;height:100dvh;border:none;display:block}</style><iframe title="Work 插件" sandbox="allow-scripts"></iframe>'
export function previewHTML(surface = 'page', scheme = 'light') {
  const src = documentFor(surface, scheme).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  return wrapper.replace('sandbox="allow-scripts"', () => 'sandbox="allow-scripts" srcdoc="' + src + '"')
}
