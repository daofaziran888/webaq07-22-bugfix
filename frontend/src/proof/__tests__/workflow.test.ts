// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assessPendingIssue,
  buildIssuedFile,
  findAffected,
  printableProofs,
  verifyCredential,
} from '@/proof/workflow'
import type { IssuedFile, ReplacementTodo } from '@/proof/workflow'
import type { Proof } from '@/proof/records'

function proof(over: Partial<Proof> & Pick<Proof, 'id' | 'paper' | 'number'>): Proof {
  return {
    body: '<p>正文</p>',
    audience: '考生',
    note: '',
    status: '准印',
    enteredAt: '2026-12-12T00:00:00.000Z',
    ...over,
  }
}

function file(over: Partial<IssuedFile> & Pick<IssuedFile, 'id' | 'sessionId' | 'paper'>): IssuedFile {
  return {
    windowId: 'W-01',
    stage: '待确认',
    kind: '首次交付',
    issuedAt: '2026-12-12T01:00:00.000Z',
    snapshots: [],
    fileName: `proof-${over.paper}-1.html`,
    ...over,
  }
}

const SESSION = 'session-1'
const PAPER = 'ED-2026-01'

describe('assessPendingIssue 办理结论核定', () => {
  const baseProofs: Proof[] = [
    proof({ id: 'q1', paper: PAPER, number: '1', body: '<p>题一<em>强调</em></p>' }),
    proof({ id: 'q2', paper: PAPER, number: '2', body: '<p>题二</p>' }),
    proof({ id: 'q3', paper: PAPER, number: '3', body: '<p>题三</p>' }),
    proof({ id: 'internal', paper: PAPER, number: '9', audience: '内部', note: '内部备注', body: '<p>样张</p>' }),
    proof({ id: 'other-paper', paper: 'ED-OTHER', number: '1', body: '<p>别的印次</p>' }),
  ]

  it('没有任何历史出件时：全部准印考生题可签发，性质为首次交付，不阻塞', () => {
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: baseProofs, history: [], todos: [],
    })
    expect(result.printable.map((p) => p.id)).toEqual(['q1', 'q2', 'q3'])
    expect(result.blocked).toBe(false)
    expect(result.affected).toEqual([])
    expect(result.nextKind).toBe('首次交付')
  })

  it('内部样张与其他印次的题不进入可签发范围', () => {
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: baseProofs, history: [], todos: [],
    })
    expect(result.printable.some((p) => p.audience === '内部')).toBe(false)
    expect(result.printable.some((p) => p.paper !== PAPER)).toBe(false)
  })

  it('待确认出件期间另一窗退回一题：判本次交付未办妥并阻塞，原件不能再作为待领件', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER,
      snapshots: [
        { proofId: 'q1', number: '1', body: '<p>题一</p>' },
        { proofId: 'q2', number: '2', body: '<p>题二</p>' },
      ],
    })
    const live: Proof[] = baseProofs.map((p) => (p.id === 'q2' ? { ...p, status: '退回' } : p))
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: live, history: [issued], todos: [],
    })
    expect(result.blocked).toBe(true)
    expect(result.affected.map((a) => a.number)).toEqual(['2'])
    expect(result.reason).toContain('不能再作为待领件')
    // 仍准印的考生题依旧核定出来，但被阻塞时不得自动签发（由调用方据 blocked 拦截）
    expect(result.printable.map((p) => p.id)).toEqual(['q1', 'q3'])
  })

  it('已确认实收后再被退回：历史文件保留可查，受影响题单列，不阻塞其余准印题继续办理', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER, stage: '已确认实收',
      snapshots: [{ proofId: 'q1', number: '1', body: '<p>题一</p>' }],
    })
    const live: Proof[] = baseProofs.map((p) => (p.id === 'q1' ? { ...p, status: '退回' } : p))
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: live, history: [issued], todos: [],
    })
    expect(result.blocked).toBe(false)
    expect(result.affected.map((a) => a.proofId)).toEqual(['q1'])
    expect(result.reason).toContain('撤换待办')
    expect(result.printable.map((p) => p.id)).toEqual(['q2', 'q3'])
    expect(result.nextKind).toBe('补领')
  })

  it('已撤换的历史出件不再产生受影响题', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER, stage: '已撤换',
      snapshots: [{ proofId: 'q1', number: '1', body: '<p>题一</p>' }],
    })
    const live: Proof[] = baseProofs.map((p) => (p.id === 'q1' ? { ...p, status: '退回' } : p))
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: live, history: [issued], todos: [],
    })
    expect(result.affected).toEqual([])
  })

  it('同一接班标记反复核定，输入一致结论一致，且不产生自动签发（纯函数无写操作）', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER, stage: '待确认',
      snapshots: [{ proofId: 'q1', number: '1', body: '<p>题一</p>' }],
    })
    const live: Proof[] = baseProofs.map((p) => (p.id === 'q1' ? { ...p, status: '退回' } : p))
    const args = { sessionId: SESSION, paper: PAPER, windowId: 'W-01', proofs: live, history: [issued], todos: [] }
    const first = assessPendingIssue(args)
    const second = assessPendingIssue(args)
    expect(second).toEqual(first)
  })

  it('只核定本接班记录的出件，不串其他印务工作', () => {
    const mine = file({ id: 'f-mine', sessionId: SESSION, paper: PAPER, stage: '已确认实收' })
    const other = file({ id: 'f-other', sessionId: 'session-2', paper: PAPER, stage: '待确认' })
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: baseProofs, history: [mine, other], todos: [],
    })
    expect(result.history.map((f) => f.id)).toEqual(['f-mine'])
    expect(result.nextKind).toBe('补领')
  })

  it('未办结撤换待办随结论返回', () => {
    const todos: ReplacementTodo[] = [
      { id: 't1', fileId: 'f1', sessionId: SESSION, paper: PAPER, number: '2', reason: '退回', createdAt: '', resolved: false },
      { id: 't2', fileId: 'f1', sessionId: SESSION, paper: PAPER, number: '2', reason: '退回', createdAt: '', resolved: true },
      { id: 't3', fileId: 'f1', sessionId: 'other', paper: PAPER, number: '1', reason: '退回', createdAt: '', resolved: false },
    ]
    const result = assessPendingIssue({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01',
      proofs: baseProofs, history: [], todos,
    })
    expect(result.todos.map((t) => t.id)).toEqual(['t1'])
  })
})

describe('findAffected', () => {
  it('快照中的题被退回时标出，未退回不标出', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER,
      snapshots: [
        { proofId: 'q1', number: '1', body: 'old-1' },
        { proofId: 'q2', number: '2', body: 'old-2' },
      ],
    })
    const live: Proof[] = [
      proof({ id: 'q1', paper: PAPER, number: '1', status: '准印' }),
      proof({ id: 'q2', paper: PAPER, number: '2', status: '退回' }),
    ]
    expect(findAffected(issued, live).map((a) => a.proofId)).toEqual(['q2'])
  })

  it('实时记录缺失也视为受影响，不能拿旧题文直接出新件', () => {
    const issued = file({
      id: 'f1', sessionId: SESSION, paper: PAPER,
      snapshots: [{ proofId: 'q1', number: '1', body: 'old-1' }],
    })
    expect(findAffected(issued, [])[0].reason).toContain('不存在')
  })
})

describe('verifyCredential 领取凭据核验', () => {
  it('有历史文件：判补领并指向首次交付原件', () => {
    const history = [
      file({ id: 'f2', sessionId: SESSION, paper: PAPER, stage: '待确认', issuedAt: '2026-12-12T03:00:00.000Z' }),
      file({ id: 'f1', sessionId: SESSION, paper: PAPER, stage: '已确认实收', issuedAt: '2026-12-12T01:00:00.000Z' }),
      file({ id: 'f3', sessionId: SESSION, paper: PAPER, stage: '已撤换' }),
    ]
    const result = verifyCredential({ paper: PAPER, history })
    expect(result.kind).toBe('补领')
    expect(result.reference?.id).toBe('f1')
    expect(result.historicalFiles.map((f) => f.id)).toEqual(['f1', 'f2'])
  })

  it('无历史文件：判另办首次交付', () => {
    expect(verifyCredential({ paper: 'NEW', history: [] }).kind).toBe('首次交付')
  })
})

describe('buildIssuedFile 出件快照固化', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', { randomUUID: () => 'uuid-fixed' })
  })

  it('只固化实时准印考生题，内部样张与备注不进入快照', () => {
    const proofs: Proof[] = [
      proof({ id: 'q1', paper: PAPER, number: '1', note: 'secret-note' }),
      proof({ id: 'q2', paper: PAPER, number: '2', status: '退回' }),
      proof({ id: 'q3', paper: PAPER, number: '3', audience: '内部', note: '内部' }),
      proof({ id: 'q4', paper: 'OTHER', number: '4' }),
    ]
    const issued = buildIssuedFile({
      sessionId: SESSION, paper: PAPER, windowId: 'W-01', kind: '首次交付',
      proofs, now: '2026-12-12T02:00:00.000Z', seq: 1,
    })
    expect(issued.snapshots.map((s) => s.proofId)).toEqual(['q1'])
    expect(printableProofs(proofs, PAPER).map((p) => p.id)).toEqual(['q1'])
    expect(issued.stage).toBe('待确认')
    expect(issued.fileName).toBe(`proof-${PAPER}-1.html`)
  })
})
