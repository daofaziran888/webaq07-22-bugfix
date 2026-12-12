// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeSession,
  findSession,
  listIssuedFiles,
  listReplacementTodos,
  listSessions,
  openSession,
  resetPrintState,
  resolveReplacementTodo,
  saveIssuedFile,
  saveReplacementTodo,
  updateIssuedFile,
} from '@/proof/sessions'
import { listProofs, markProof, registerProof, resetProofs } from '@/proof/records'
import type { Proof } from '@/proof/records'
import { buildHistoricalDocument, buildPrintDocument } from '@/proof/printing'
import { assessPendingIssue, buildIssuedFile } from '@/proof/workflow'

function makeProofs(): Proof[] {
  const q1 = registerProof({ paper: 'ED-01', number: '1', audience: '考生', note: '备注一', body: '<p>题一 <strong>重点</strong></p>' })
  const q2 = registerProof({ paper: 'ED-01', number: '2', audience: '考生', note: '备注二', body: '<ol><li>选项A</li><li>选项B</li></ol>' })
  registerProof({ paper: 'ED-01', number: '9', audience: '内部', note: '内部样张备注', body: '<p>内部样张正文</p>' })
  registerProof({ paper: 'ED-02', number: '1', audience: '考生', note: '', body: '<p>别的印次</p>' })
  markProof(q1.id, '准印')
  markProof(q2.id, '准印')
  return [q1, q2]
}

describe('接班记录持久化与恢复', () => {
  beforeEach(() => {
    resetPrintState()
    resetProofs()
  })
  afterEach(() => {
    resetPrintState()
    resetProofs()
    vi.restoreAllMocks()
  })

  it('开始接班后刷新：凭 localStorage 恢复同一签发试卷号与接班标记', () => {
    const session = openSession({ paper: 'ED-01', windowId: 'W-01' })
    expect(session.marker).toMatch(/^HB-/)
    // 模拟页面刷新：重新读取持久层
    const restored = findSession(session.marker)
    expect(restored?.paper).toBe('ED-01')
    expect(restored?.id).toBe(session.id)
  })

  it('带原接班标记重新进入：接续到原签发试卷号，改领其他印次被拒绝', () => {
    const session = openSession({ paper: 'ED-01', windowId: 'W-01' })
    const resumed = openSession({ paper: 'ED-01', windowId: 'W-02', marker: session.marker })
    expect(resumed.id).toBe(session.id)
    expect(resumed.windowId).toBe('W-02')
    expect(() => openSession({ paper: 'ED-02', windowId: 'W-02', marker: session.marker })).toThrow(/ED-01/)
    expect(findSession('不存在的标记')).toBeUndefined()
  })

  it('结束接班清除记录，不影响其他接班', () => {
    const a = openSession({ paper: 'ED-01', windowId: 'W-01' })
    const b = openSession({ paper: 'ED-02', windowId: 'W-02' })
    closeSession(a.id)
    expect(listSessions().map((s) => s.id)).toEqual([b.id])
  })
})

describe('完整办理场景：领取确认迟到 + 另一窗退回', () => {
  beforeEach(() => {
    resetPrintState()
    resetProofs()
  })
  afterEach(() => {
    resetPrintState()
    resetProofs()
    vi.restoreAllMocks()
  })

  it('恢复后按实时校样核定，阻塞自动签发，历史文件原样可查，确认后单列撤换待办', () => {
    const [q1, q2] = makeProofs()
    const session = openSession({ paper: 'ED-01', windowId: 'W-01' })

    // 第一次出件（模拟下载前核定）
    const first = assessPendingIssue({
      sessionId: session.id, paper: 'ED-01', windowId: 'W-01',
      proofs: listProofs(), history: [], todos: [],
    })
    expect(first.blocked).toBe(false)
    expect(first.nextKind).toBe('首次交付')
    const issued = buildIssuedFile({
      sessionId: session.id, paper: 'ED-01', windowId: 'W-01', kind: first.nextKind,
      proofs: listProofs(), now: '2026-12-12T01:00:00.000Z', seq: 1,
    })
    saveIssuedFile(issued)

    // 确认迟到期间，另一窗口退回第 2 题
    markProof(q2.id, '退回')

    // 带原接班标记重新进入，重新核定（重新读 localStorage）
    const resumed = openSession({ paper: 'ED-01', windowId: 'W-01', marker: session.marker })
    const reassess = assessPendingIssue({
      sessionId: resumed.id, paper: 'ED-01', windowId: 'W-01',
      proofs: listProofs(), history: listIssuedFiles(), todos: listReplacementTodos(),
    })
    expect(reassess.blocked).toBe(true)
    expect(reassess.affected.map((a) => a.number)).toEqual(['2'])
    expect(reassess.printable.map((p) => p.id)).toEqual([q1.id])
    // 不自动签发：没有新文件产生
    expect(listIssuedFiles()).toHaveLength(1)

    // 路径一：判未办妥撤件
    updateIssuedFile(issued.id, { stage: '已撤换' })
    const afterWithdraw = assessPendingIssue({
      sessionId: resumed.id, paper: 'ED-01', windowId: 'W-01',
      proofs: listProofs(), history: listIssuedFiles(), todos: listReplacementTodos(),
    })
    expect(afterWithdraw.blocked).toBe(false)
    expect(afterWithdraw.affected).toEqual([])

    // 路径二（重新走一遍）：确认历史实收，受影响题挂撤换待办
    const reIssued = { ...issued, id: crypto.randomUUID(), stage: '待确认' as const }
    saveIssuedFile(reIssued)
    updateIssuedFile(reIssued.id, { stage: '已确认实收' })
    for (const affected of reassess.affected) {
      saveReplacementTodo({
        id: crypto.randomUUID(), fileId: reIssued.id, sessionId: session.id,
        paper: 'ED-01', number: affected.number, reason: affected.reason,
        createdAt: '2026-12-12T02:00:00.000Z', resolved: false,
      })
    }
    const todos = listReplacementTodos()
    expect(todos).toHaveLength(1)
    expect(todos[0].number).toBe('2')
    resolveReplacementTodo(todos[0].id)
    expect(listReplacementTodos()[0].resolved).toBe(true)

    // 历史原件仍按交付时题文可查（含被退回的第 2 题原文）
    const historyHtml = buildHistoricalDocument(issued)
    expect(historyHtml).toContain('选项A')
    expect(historyHtml).toContain('选项B')
  })

  it('重复打开同一接班标记：结论一致且不自动产生新件', () => {
    makeProofs()
    const session = openSession({ paper: 'ED-01', windowId: 'W-01' })
    const issued = buildIssuedFile({
      sessionId: session.id, paper: 'ED-01', windowId: 'W-01', kind: '首次交付',
      proofs: listProofs(), now: '2026-12-12T01:00:00.000Z', seq: 1,
    })
    saveIssuedFile(issued)
    const args = {
      sessionId: session.id, paper: 'ED-01', windowId: 'W-01',
      proofs: listProofs(), history: listIssuedFiles(), todos: listReplacementTodos(),
    }
    const a = assessPendingIssue(args)
    const b = assessPendingIssue(args)
    expect(a).toEqual(b)
    expect(listIssuedFiles()).toHaveLength(1)
  })
})

describe('下载件 DOM 安全与格式保留', () => {
  beforeEach(() => {
    resetProofs()
  })
  afterEach(() => resetProofs())

  it('内部样张、内部备注不进 DOM；准印考生题保留强调与列表格式', () => {
    makeProofs()
    const html = buildPrintDocument(listProofs(), 'ED-01')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const sections = doc.querySelectorAll('section')
    expect(sections).toHaveLength(2)
    // 强调格式保留
    expect(doc.querySelector('strong')?.textContent).toBe('重点')
    expect(doc.querySelectorAll('ol li')).toHaveLength(2)
    // 内部样张不进 DOM
    expect(html).not.toContain('内部样张正文')
    expect(html).not.toContain('内部样张备注')
    // 内部备注不进 DOM
    expect(html).not.toContain('备注一')
    expect(html).not.toContain('备注二')
    // 别的印次不进 DOM
    expect(html).not.toContain('别的印次')
  })

  it('退回与待校的考生题不进当前下载件', () => {
    const [q1, q2] = makeProofs()
    markProof(q2.id, '退回')
    const html = buildPrintDocument(listProofs(), 'ED-01')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelectorAll('section')).toHaveLength(1)
    expect(doc.querySelector('section h2')?.textContent).toBe('第 1 题')
    void q1
  })

  it('白名单净化：脚本与事件属性不进下载件 DOM', () => {
    registerProof({
      paper: 'ED-09', number: '1', audience: '考生', note: '',
      body: '<p>正常</p><script>alert(1)</script><img src=x onerror="alert(1)">',
    })
    const only = listProofs().filter((p) => p.paper === 'ED-09')
    only.forEach((p) => markProof(p.id, '准印'))
    const html = buildPrintDocument(listProofs(), 'ED-09')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('onerror')
    expect(html).toContain('正常')
  })
})
