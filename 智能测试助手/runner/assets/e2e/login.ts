import type { Page } from '@playwright/test'
import { connect } from 'node:net'

export const credentialStore = '项目插件私有文件'

interface Login {
  username: string
  password: string
}
interface LoginRequest {
  id: string
  url: string
  index: number
  socket: string
}

async function claimLogin({ socket, id, url, index }: LoginRequest): Promise<Login> {
  const client = connect(socket)
  try {
    client.setTimeout(30_000, () => client.destroy())
    client.setEncoding('utf8')
    client.write(JSON.stringify({ index, id, url }) + '\n')
    let data = ''
    for await (const chunk of client) data += chunk
    return JSON.parse(data)
  } finally {
    client.destroy()
  }
}

// Runs in the main document. Validate the live origin and the form destination
// in the same evaluation as the write, including after a navigation or re-render.
async function submitLogin({ origin, login }: { origin: string; login?: Login }) {
  if (window.origin !== origin || location.origin !== origin) return 'site'
  const visible = (el: HTMLElement) => el.getClientRects().length && getComputedStyle(el).visibility === 'visible'
  const inputs = Array.from(document.querySelectorAll('input')).filter((el) => visible(el) && !el.disabled && !el.readOnly)
  const passwords = inputs.filter((el) => el.type === 'password')
  const password = passwords[0]
  if (!password) return 'missing'
  if (
    passwords.length !== 1 ||
    password.autocomplete.includes('new-password') ||
    inputs.some((el) => el.autocomplete.includes('one-time-code'))
  )
    return 'form'
  const form = password.form
  const candidates = inputs.filter(
    (el) => el.form === form && ['text', 'email', 'tel'].includes(el.type) && !el.autocomplete.includes('one-time-code'),
  )
  const hinted = candidates.filter((el) =>
    /username|user.name|account|login|email|phone|mobile|账号|帐号|邮箱|手机|用户名/i.test(
      [el.autocomplete, el.type, el.id, el.name, el.placeholder].join(' '),
    ),
  )
  const users = hinted.length ? hinted : candidates
  const user = users[0]
  if (users.length !== 1 || !user) return 'form'
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type="submit"], input[type="button"]'),
  ).filter((el) => el.form === form && visible(el))
  const title = (el: HTMLElement) =>
    (el.getAttribute('aria-label') || (el instanceof HTMLInputElement ? el.value : el.textContent) || '').replace(/\s+/g, '')
  const named = buttons.filter((el) => /^(?:登录|登入|立即登录|账号登录|密码登录|登陆|login|signin|logon)$/i.test(title(el)))
  const submits = named.length
    ? named
    : buttons.filter((el) => el.type === 'submit' && /^(?:提交|确定|继续|submit|continue|ok)$/i.test(title(el)))
  const button = submits[0]
  if (!button || submits.length !== 1) return 'form'
  function allowed() {
    const dest = button!.hasAttribute('formaction') ? button!.formAction : form?.action || location.href
    return (
      new URL(dest, document.baseURI).origin === origin &&
      (!form || !form.target || form.target === '_self') &&
      !button!.formTarget
    )
  }
  if (!allowed()) return 'site'
  if (!login) return 'ready'
  const write = (el: HTMLInputElement, value: string) => {
    // Native setter + input/change also update controlled React/Vue fields.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  write(user, login.username)
  write(password, login.password)
  await Promise.resolve()
  if (
    !allowed() ||
    !button.isConnected ||
    !password.isConnected ||
    button.disabled ||
    password.type !== 'password' ||
    user.value !== login.username ||
    password.value !== login.password
  )
    return 'form'
  // JS forms often omit method and handle submit with preventDefault(). Never
  // let the browser's default GET put the password into the URL or history.
  let unsafe = false
  const guard = (event: SubmitEvent) => {
    if (event.target !== form || event.defaultPrevented) return
    const method = button.hasAttribute('formmethod') ? button.formMethod : form?.method
    if (method !== 'post' || !allowed()) {
      event.preventDefault()
      unsafe = true
    }
  }
  // The guard runs even if a site stops propagation of a submit event.
  // For a JS-only form allow the handler to replace the login view.
  window.addEventListener('submit', guard, { capture: true, once: true })
  button.click()
  window.removeEventListener('submit', guard, true)
  return unsafe ? 'guarded' : 'sent'
}

export async function loginToSite(page: Pick<Page, 'evaluate' | 'waitForFunction'>, request: LoginRequest) {
  const origin = new URL(request.url).origin
  const failure = '网站登录未完成，请检查测试账号、密码或是否需要额外验证'
  const errors = {
    site: '登录页或表单指向其他网站，已停止。请将目标网址设为实际登录页并重新配置账号',
    missing: '未找到登录表单，请将目标网址设为登录页，或移除网站账号',
    form: '无法唯一识别账号、密码和登录按钮，请检查是否为单步登录表单',
    unsafe: '已阻止使用网址传递密码，请使用 POST 或由网页处理的登录表单',
  }
  // Convert all browser/IPC exceptions to fixed diagnostics at this boundary.
  // No arbitrary error from the page may enter Playwright reports or logs.
  await page
    .waitForFunction(
      (expected) =>
        location.origin !== expected ||
        Array.from(document.querySelectorAll('input[type="password"]')).some((el) => el.getClientRects().length),
      origin,
      { timeout: 10000 },
    )
    .catch(() => {
      throw Error(errors.missing)
    })
  const check = await page.evaluate(submitLogin, { origin }).catch(() => {
    throw Error(errors.form)
  })
  if (check !== 'ready') throw Error(check === 'site' || check === 'missing' ? errors[check] : errors.form)
  const login = await claimLogin(request).catch(() => {
    throw Error('无法从' + credentialStore + '读取网站账号，请授权访问或重新填写')
  })
  const result = await page.evaluate(submitLogin, { origin, login }).catch(() => {
    throw Error(failure)
  })
  if (result !== 'sent' && result !== 'guarded') throw Error(result === 'ready' ? failure : errors[result])
  await page
    .waitForFunction(
      (expected) =>
        document.readyState !== 'loading' &&
        location.origin === expected &&
        !Array.from(document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')).some(
          (el) => el.getClientRects().length,
        ),
      origin,
      { timeout: 12000 },
    )
    .catch(() => {
      throw Error(result === 'guarded' ? errors.unsafe : failure)
    })
  // The next document never receives the login. Check locally for an echo
  // before starting the recorder or allowing the first model call.
  const response = await page
    .evaluate((expected) => {
      if (window.origin !== expected) return null
      return {
        url: location.href,
        text: document.body.innerText,
        inputs: Array.from(document.querySelectorAll('input,textarea'), (el) => (el as HTMLInputElement).value),
      }
    }, origin)
    .catch(() => null)
  const password = login.password.trim() || login.password
  if (
    !response ||
    response.text.includes(password) ||
    response.url.includes(encodeURIComponent(password)) ||
    response.inputs.some((value) => value.includes(password))
  )
    throw Error('登录页面仍含敏感内容或已跳转到其他网站，已停止执行')
}
