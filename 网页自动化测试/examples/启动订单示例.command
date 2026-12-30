#!/bin/zsh -f
# The release builder pins Work Web Lab's approved private Node. Developers
# can also run this file directly beside orders.mjs with a local Node.js.
set -eu
unset NODE_OPTIONS NODE_PATH
here="${0:A:h}"
example="$here/examples/orders.mjs"
[[ -f "$example" ]] || example="$here/orders.mjs"
if [[ ! -f "$example" || ! -f "${example:h}/orders.html" ]]; then
  print -u2 '没有找到订单示例文件，请完整解压体验包后再启动。'
  exit 1
fi
pin='@WEB_RUNTIME@'
checksum='@WEB_NODE_SHA256@'
private="$HOME/Library/Application Support/local.work.web-lab/plugins/testing-web/runtime/darwin-arm64/$pin/runner/tools/node"
if [[ -x "$private" ]]; then
  actual="$(/usr/bin/shasum -a 256 "$private")"
  if [[ "${actual%% *}" != "$checksum" ]]; then
    print -u2 '执行组件校验失败，请回到 Work Web Lab 重新准备执行组件。'
    exit 1
  fi
  exec "$private" "$example"
fi
if (( $+commands[node] )) && node -e 'const [major,minor] = process.versions.node.split(".").map(Number); process.exit(major > 24 || major === 24 && minor >= 2 ? 0 : 1)'; then
  exec "$commands[node]" "$example"
fi
print -u2 '请先在 Work Web Lab 中打开网页自动化测试，准备「执行组件」后再启动此示例。本机已有 Node.js 24.2 或更新版本也可使用。'
exit 1

