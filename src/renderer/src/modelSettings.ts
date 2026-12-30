import { MAX_OUTPUT_TOKENS, sameModelDestination, validateOutputLimit, type ServiceSettings } from '../../shared/services'
import { element, input, type ToolDialog } from './toolDialog'

export function modelSettings(d: ToolDialog, saved: ServiceSettings, changed?: () => void) {
  d.dialog.classList.add('model-settings')
  const summary = element('div', '', 'model-connection-summary')
  const badge = element('span', '', 'model-connection-badge')
  badge.setAttribute('role', 'status')
  summary.append(badge)
  const provider = element('select')
  const providerLabel = element('label', '接口类型', 'tool-field')
  provider.setAttribute('aria-label', '模型连接类型')
  provider.add(new Option('OpenAI 兼容服务', 'compatible'))
  provider.add(new Option('Ollama（本机）', 'ollama'))
  provider.value = saved.provider
  providerLabel.append(provider)
  const endpoint = input('模型 API 根地址', saved.endpoint)
  const model = input('模型名称', saved.model)
  model.field.placeholder = '服务商提供的模型 ID'
  const limit = input('输出上限（Token）', saved.maxTokens?.toString(), 'number')
  limit.field.min = '1'; limit.field.max = String(MAX_OUTPUT_TOKENS); limit.field.step = '1'
  limit.field.placeholder = '留空使用服务默认值'
  const limitHint = element('p', '部分模型的思考过程也占用额度。上限越高，可能产生的费用越多。', 'tool-hint')
  limitHint.id = 'model-limit-hint'
  limit.field.setAttribute('aria-describedby', limitHint.id)
  const key = input('API Key', '', 'password')
  key.field.autocomplete = 'new-password'
  key.field.spellcheck = false
  const remember = input('使用系统加密存储记住 Key', '', 'checkbox')
  remember.wrap.classList.add('model-remember')
  remember.field.disabled = !saved.secureStorage
  remember.field.checked = saved.secureStorage && saved.keyStorage !== 'session'
  const credentials = element('div', '', 'model-credential-actions')
  credentials.append(remember.wrap)
  const keyHint = element('p', '', 'tool-hint')

  function group(title: string, ...children: HTMLElement[]) {
    const fieldset = element('fieldset')
    fieldset.append(element('legend', title), ...children)
    return fieldset
  }
  function draft() {
    return { provider: provider.value as ServiceSettings['provider'], endpoint: endpoint.field.value.trim(),
      model: model.field.value.trim(), key: key.field.value || undefined }
  }
  function showState(label: string, state: string) {
    badge.textContent = label
    badge.dataset.state = state
  }
  function resetState() {
    const ready = endpoint.field.value.trim() && model.field.value.trim()
    showState(ready ? '待测试' : '未配置', 'idle')
    d.status.textContent = ''
    d.status.classList.remove('error')
  }
  function refreshCredential() {
    clear.hidden = !saved.hasKey
    endpoint.field.placeholder = provider.value === 'ollama' ? 'http://localhost:11434' : 'https://example.com/v1'
    const sameService = provider.value === saved.provider && endpoint.field.value.trim().replace(/\/+$/, '') === saved.endpoint
    key.field.placeholder = sameService && saved.hasKey ? '留空沿用该连接的 Key' : '按服务要求填写'
    keyHint.textContent = !saved.secureStorage ? '系统加密存储不可用，Key 仅在本次运行中保留。'
      : !sameService && saved.hasKey ? '新地址需单独填写凭证，保存后会替换原连接。'
      : saved.hasKey ? (saved.keyStorage === 'encrypted' ? '当前 Key 已加密保存。' : '当前 Key 仅在本次运行中有效。') : '本机 Ollama 通常无需 Key。'
  }

  const clear = d.button('清除已保存的 Key', async () => {
    saved = await window.mdr.saveServiceSettings({ ...saved, scope: 'credential' })
    key.field.value = ''
    resetState()
    refreshCredential()
    window.dispatchEvent(new CustomEvent('inkleaf-services-changed', { detail: { section: 'model' } }))
    changed?.()
    d.status.textContent = '已清除原连接的 Key。'
  }, credentials)
  clear.className = 'model-key-clear'
  d.body.append(summary, group('服务类型', providerLabel), group('接入参数', endpoint.wrap, model.wrap, limit.wrap, limitHint),
    group('凭证', key.wrap, credentials, keyHint))
  d.button('测试连接', async () => {
    showState('正在测试…', 'testing')
    d.status.classList.remove('error')
    try {
      await window.mdr.testModelService(draft())
      showState('已连接 · ' + model.field.value.trim(), 'connected')
      d.status.textContent = '模型已回复测试请求。'
    } catch (error) {
      showState('连接失败', 'failed')
      throw new Error(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '连接失败，请重试')
    }
  }, summary)
  d.button('保存设置', async () => {
    const previous = saved
    const maxTokens = validateOutputLimit(limit.field.value || limit.field.validity.badInput ? limit.field.valueAsNumber : undefined)
    saved = await window.mdr.saveServiceSettings({ ...saved, ...draft(), maxTokens, scope: 'model', rememberKey: remember.field.checked })
    key.field.value = ''
    refreshCredential()
    d.status.classList.remove('error')
    if (!saved.endpoint || !saved.model) d.status.textContent = '已保存设置，填写服务地址和模型名称后即可提问。'
    else if (previous.endpoint && previous.model && !sameModelDestination(previous, saved)) {
      d.status.textContent = '已更换模型服务。请重新选中文字或在问询侧栏引用全文。'
    } else d.status.textContent = '已保存模型连接，划词翻译和 AI 问询将使用此配置。'
    window.dispatchEvent(new CustomEvent('inkleaf-services-changed', { detail: { section: 'model' } }))
    changed?.()
  }).className = 'model-save'
  provider.onchange = () => {
    endpoint.field.value = provider.value === 'ollama' ? 'http://localhost:11434' : ''
    model.field.value = ''
    key.field.value = ''
    refreshCredential()
    resetState()
  }
  endpoint.field.oninput = () => { key.field.value = ''; refreshCredential(); resetState() }
  limit.field.oninput = () => { d.status.textContent = ''; d.status.classList.remove('error') }
  model.field.oninput = key.field.oninput = resetState
  refreshCredential()
  resetState()
}
