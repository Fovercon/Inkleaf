import { modelSettings } from './modelSettings'
import { element, input, toolDialog } from './toolDialog'
import type { DiagramProvider } from '../../shared/services'

export function openServiceSettings(section: 'diagram' | 'model' = 'model', changed?: () => void) {
  const d = toolDialog(section === 'diagram' ? '图表服务' : '模型连接 · 应用基础能力')
  void d.run(async () => {
    const settings = await window.mdr.serviceSettings()
    if (!d.dialog.isConnected) return
    if (section === 'model') { modelSettings(d, settings, changed); return }
    d.dialog.classList.add('diagram-settings')
    const plantuml = input('图表服务根地址', settings.plantumlUrl)
    plantuml.field.placeholder = 'https://www.plantuml.com/plantuml'
    const preset = element('select'); preset.setAttribute('aria-label', '图表服务预设')
    for (const [value, label] of [['official', 'PlantUML 官方 · 免费公共服务'], ['kroki', 'Kroki · 免费公共服务'], ['local', '本机 PlantUML'], ['custom', '自定义服务']]) {
      const option = element('option', label); option.value = value; preset.append(option)
    }
    const protocol = element('select'); protocol.setAttribute('aria-label', '图表服务协议')
    for (const [value, label] of [['plantuml', 'PlantUML 标准服务'], ['kroki', 'Kroki API']]) { const option = element('option', label); option.value = value; protocol.append(option) }
    protocol.value = settings.diagramProvider ?? 'plantuml'
    preset.value = settings.plantumlUrl === 'https://www.plantuml.com/plantuml' ? 'official' : settings.plantumlUrl === 'https://kroki.io' ? 'kroki' : settings.plantumlUrl === 'http://localhost:8080' ? 'local' : 'custom'
    d.body.append(element('p', '为 PlantUML 选择渲染服务。Mermaid 和 Graphviz 在本机渲染。', 'tool-hint'))
    const presets = element('label', '选择服务', 'tool-field'); presets.append(preset)
    const protocols = element('label', '服务协议', 'tool-field'); protocols.append(protocol)
    d.body.append(presets, plantuml.wrap, protocols, element('p', '保存后，文档中的 PlantUML 源码会发送到此地址。公共服务不适合保密图表；也可选择本机或自建服务。连接失败不会自动把内容发往另一个服务。', 'tool-hint'))
    preset.onchange = () => {
      const values: Record<string, [string, DiagramProvider]> = { official: ['https://www.plantuml.com/plantuml', 'plantuml'], kroki: ['https://kroki.io', 'kroki'], local: ['http://localhost:8080', 'plantuml'] }
      const value = values[preset.value]; if (value) { plantuml.field.value = value[0]; protocol.value = value[1] }
    }
    plantuml.field.oninput = () => { preset.value = 'custom' }
    if (!settings.plantumlUrl) { preset.value = 'official'; preset.dispatchEvent(new Event('change')) }
    d.button('停用联网图表', async () => {
      await save('')
      plantuml.field.value = ''; preset.value = 'custom'
      d.status.textContent = '已停用联网图表。Graphviz 和 Mermaid 仍可离线使用。'
    }).classList.add('diagram-disable')
    const save = async (url: string) => {
      await window.mdr.saveServiceSettings({ ...settings, scope: section, plantumlUrl: url, diagramProvider: protocol.value as DiagramProvider })
      window.dispatchEvent(new CustomEvent('inkleaf-services-changed', { detail: { section } })); changed?.()
      d.status.textContent = '已保存，当前文档将重新渲染。'
    }
    d.button('测试连接', async () => {
      if (!plantuml.field.value.trim()) throw new Error('请先选择图表服务')
      // Test unsaved values against a fixed sample, without updating configuration or preview.
      await window.mdr.testDiagramService({ url: plantuml.field.value.trim(), provider: protocol.value as DiagramProvider })
      if (d.dialog.isConnected) d.status.textContent = '连接成功，已收到演示图表。若要用于文档，请保存设置。'
    })
    d.button('保存设置', () => save(plantuml.field.value.trim())).classList.add('diagram-save')
  })
}
