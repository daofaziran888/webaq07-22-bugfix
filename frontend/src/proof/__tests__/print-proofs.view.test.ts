// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'

import PrintProofs from '@/views/PrintProofs.vue'
import { listProofs, markProof, registerProof, resetProofs } from '@/proof/records'
import { resetPrintState, listIssuedFiles, listReplacementTodos, listSessions } from '@/proof/sessions'

function mount(query: Record<string, string> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'root', component: { template: '<div />' } },
      { path: '/print-proofs', name: 'print-proofs', component: PrintProofs },
    ],
  })
  const app = createApp(PrintProofs)
  app.use(router)
  router.push({ name: 'print-proofs', query })
  app.mount(host)
  return { host, app, router }
}

function click(host: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll('button')).find((el) => el.textContent?.includes(text))
  if (!button) throw new Error(`找不到按钮：${text}`)
  ;(button as HTMLButtonElement).click()
  return button as HTMLButtonElement
}

function setValue(host: HTMLElement, selector: string, value: string): void {
  const el = host.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)
  if (!el) throw new Error(`找不到控件：${selector}`)
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('PrintProofs 视图集成', () => {
  let mounted: { host: HTMLElement; app: ReturnType<typeof createApp> }[] = []

  beforeEach(() => {
    resetPrintState()
    resetProofs()
    mounted = []
  })
  afterEach(() => {
    for (const item of mounted) item.app.unmount()
    mounted = []
    resetPrintState()
    resetProofs()
    vi.restoreAllMocks()
  })

  it('接班后下载出件；另一窗退回一题；带原标记重新进入恢复原试卷号、显示受影响题并阻止签发', async () => {
    const q1 = registerProof({ paper: 'ED-01', number: '1', audience: '考生', note: '内部备注一', body: '<p>题一 <strong>重点</strong></p>' })
    const q2 = registerProof({ paper: 'ED-01', number: '2', audience: '考生', note: '内部备注二', body: '<p>题二</p>' })
    registerProof({ paper: 'ED-01', number: '9', audience: '内部', note: '内部样张', body: '<p>样张</p>' })
    markProof(q1.id, '准印')
    markProof(q2.id, '准印')

    // 拦截下载，捕获实际生成的 Blob 内容
    const downloads: string[] = []
    const createObjectURL = vi.fn((blob: Blob) => {
      downloads.push((blob as Blob & { __text?: string }).__text ?? '')
      return 'blob:fake'
    })
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() })
    // jsdom v24 的 Blob 没有 text()，包装一层在构造时取出字符串
    const NativeBlob = globalThis.Blob
    class TestBlob extends NativeBlob {
      __text: string
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        this.__text = (parts ?? []).map((part) => (typeof part === 'string' ? part : '')).join('')
      }
    }
    vi.stubGlobal('Blob', TestBlob)
    HTMLAnchorElement.prototype.click = vi.fn()

    // —— 第一次接班并出件 ——
    const first = mount()
    mounted.push(first)
    setValue(first.host, '.handover-panel select', 'ED-01')
    click(first.host, '开始接班')
    await flush()
    const marker = first.host.querySelector('.session-card strong')?.textContent ?? ''
    expect(marker).toMatch(/^HB-/)
    click(first.host, '下载考生校样')
    await flush()
    expect(listIssuedFiles()).toHaveLength(1)
    first.app.unmount()

    // —— 另一窗口退回第 2 题 ——
    markProof(q2.id, '退回')

    // —— 带原接班标记从原入口重新进入 ——
    const second = mount({ marker })
    mounted.push(second)
    await flush()
    // 原签发试卷号恢复
    const select = second.host.querySelector<HTMLSelectElement>('.issue-panel select')
    expect(select?.value).toBe('ED-01')
    // 受影响题在表格中标出
    const affectedRows = second.host.querySelectorAll('tr.row-affected')
    expect(affectedRows.length).toBe(1)
    expect(affectedRows[0].textContent).toContain('受影响')
    // 办理结论：受阻，下载按钮禁用，不自动产生新件
    expect(second.host.textContent).toContain('不能再作为待领件')
    const issueButton = Array.from(second.host.querySelectorAll('button')).find((el) =>
      el.textContent?.includes('下载考生校样'),
    ) as HTMLButtonElement
    expect(issueButton.disabled).toBe(true)
    expect(listIssuedFiles()).toHaveLength(1)

    // 页面与下载入口共用核定结果：已交原件历史可查（含被退回的题文与强调格式）
    click(second.host, '查看原件')
    await flush()
    const historyHtml = downloads.find((html) => html.includes('历史考生校样'))
    expect(historyHtml).toContain('题二')
    expect(historyHtml).toContain('<strong>重点</strong>')
    // 内部备注与样张不进任何下载件 DOM
    for (const html of downloads) {
      expect(html).not.toContain('内部备注')
      expect(html).not.toContain('样张')
    }

    // 选择判未办妥并撤件
    click(second.host, '判未办妥并撤件')
    await flush()
    expect(listIssuedFiles()[0].stage).toBe('已撤换')
    expect(second.host.textContent).toContain('等待新的准印范围确认')
    second.app.unmount()

    // —— 再开一次同一接班标记：结论一致，仍只有一份历史出件 ——
    const third = mount({ marker })
    mounted.push(third)
    await flush()
    expect(listIssuedFiles()).toHaveLength(1)
    expect(listSessions()).toHaveLength(1)
    third.app.unmount()
  })

  it('领取凭据核验：有历史记录判补领，无记录判首次交付，历史文件可查', async () => {
    const q = registerProof({ paper: 'ED-07', number: '1', audience: '考生', note: '', body: '<p>题</p>' })
    markProof(q.id, '准印')
    const first = mount()
    mounted.push(first)
    setValue(first.host, '.credential-panel input', 'ED-07')
    click(first.host, '核验下一件办理性质')
    await flush()
    expect(first.host.textContent).toContain('首次交付')

    // 制造一份历史出件
    expect(listSessions()).toHaveLength(0) // 还没接班
    setValue(first.host, '.handover-panel select', 'ED-07')
    click(first.host, '开始接班')
    await flush()
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:fake'), revokeObjectURL: vi.fn() })
    HTMLAnchorElement.prototype.click = vi.fn()
    click(first.host, '下载考生校样')
    await flush()
    expect(listIssuedFiles()).toHaveLength(1)
    setValue(first.host, '.credential-panel input', 'ED-07')
    click(first.host, '核验下一件办理性质')
    await flush()
    expect(first.host.textContent).toContain('补领')
    expect(listReplacementTodos()).toEqual([])
  })
})
