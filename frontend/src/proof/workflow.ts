import type { Proof } from './records'

// 同一印务工作（接班）的办理结论，全部由实时校样状态重新核定，
// 不依赖上一次窗口里缓存的题文，避免拿旧题文直接生成新考生件。

export type DeliveryKind = '首次交付' | '补领'
export type DeliveryStage = '待确认' | '已确认实收' | '已撤换'

export interface IssuedSnapshot {
  proofId: string
  number: string
  body: string
}

export interface IssuedFile {
  id: string
  sessionId: string
  paper: string
  windowId: string
  stage: DeliveryStage
  kind: DeliveryKind
  issuedAt: string
  // 本次出件时实际进入考生件的题（已做白名单净化），历史文件原样可查。
  snapshots: IssuedSnapshot[]
  // 与出件时核定结果对应的下载文件名。
  fileName: string
}

export interface ReplacementTodo {
  id: string
  fileId: string
  sessionId: string
  paper: string
  number: string
  reason: string
  createdAt: string
  resolved: boolean
}

export interface AffectedQuestion {
  proofId: string
  number: string
  status: Proof['status']
  reason: string
}

export interface PendingAssessment {
  sessionId: string
  paper: string
  windowId: string
  // 实时核定后当前仍可进入考生件的准印考生题。
  printable: Proof[]
  // 自接班以来被另一窗口退回、影响办理的题。
  affected: AffectedQuestion[]
  // 本次办理是否被卡住（待确认期间出现退回，原件不得再作为待领件）。
  blocked: boolean
  // 卡住原因，供页面与下载入口展示同一结论。
  reason: string
  // 本次若可出件，应判为首次交付还是补领。
  nextKind: DeliveryKind
  // 该接班记录下已经发生过的出件（历史实收仍可核查）。
  history: IssuedFile[]
  // 已生成、尚未处理完的撤换待办。
  todos: ReplacementTodo[]
}

export function candidateProofs(proofs: Proof[], paper: string): Proof[] {
  return proofs.filter((proof) => proof.paper === paper && proof.audience === '考生')
}

export function printableProofs(proofs: Proof[], paper: string): Proof[] {
  return candidateProofs(proofs, paper).filter((proof) => proof.status === '准印')
}

function snapshotsOf(proofs: Proof[]): IssuedSnapshot[] {
  return proofs.map((proof) => ({ proofId: proof.id, number: proof.number, body: proof.body }))
}

// 对比一份已交付文件里的题与当前实时校样，找出之后被退回的题。
export function findAffected(file: IssuedFile, proofs: Proof[]): AffectedQuestion[] {
  const affected: AffectedQuestion[] = []
  for (const snapshot of file.snapshots) {
    const live = proofs.find((proof) => proof.id === snapshot.proofId)
    if (!live) {
      affected.push({ proofId: snapshot.proofId, number: snapshot.number, status: '退回', reason: '校样记录已不存在' })
      continue
    }
    if (live.status === '退回') {
      affected.push({ proofId: live.id, number: live.number, status: live.status, reason: '该题已被另一窗口退回' })
    }
  }
  return affected
}

function uniqueAffected(groups: AffectedQuestion[]): AffectedQuestion[] {
  const seen = new Map<string, AffectedQuestion>()
  for (const item of groups) {
    const existing = seen.get(item.proofId)
    if (!existing || existing.reason.length < item.reason.length) seen.set(item.proofId, item)
  }
  return Array.from(seen.values()).sort((a, b) => a.number.localeCompare(b.number, 'zh-Hans-CN'))
}

// 纯函数：给定接班记录、实时校样、历史出件与撤换待办，核定当前办理结论。
// 重复以同一接班标记打开，输入一致则结论一致；这里不产生任何写操作或自动签发。
export function assessPendingIssue(input: {
  sessionId: string
  paper: string
  windowId: string
  proofs: Proof[]
  history: IssuedFile[]
  todos: ReplacementTodo[]
}): PendingAssessment {
  const sessionHistory = input.history
    .filter((file) => file.sessionId === input.sessionId)
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))

  const affected = uniqueAffected(
    sessionHistory.flatMap((file) => (file.stage === '已撤换' ? [] : findAffected(file, input.proofs))),
  )

  const pendingDelivery = sessionHistory.find((file) => file.stage === '待确认')
  const confirmedDelivery = sessionHistory.some((file) => file.stage === '已确认实收')

  let blocked = false
  let reason = ''
  if (pendingDelivery && affected.length) {
    // 领取确认迟到、接班窗口尚未确认，另一窗已退回其中一题：
    // 本次交付仍未办妥，原件不能再作为待领件，等待新的准印范围确认。
    blocked = true
    reason = '前次出件的领取确认尚未收到，且有题目被另一窗口退回，原件不能再作为待领件'
  } else if (affected.length) {
    // 已交件确为历史实收：保留可核查，并单独挂撤换待办，不影响其余准印题继续办理。
    reason = '已交件中部分题目事后被退回，历史文件保留备查并生成撤换待办'
  }

  const openTodos = input.todos.filter((todo) => todo.sessionId === input.sessionId && !todo.resolved)
  const nextKind: DeliveryKind = confirmedDelivery || sessionHistory.length > 0 ? '补领' : '首次交付'

  return {
    sessionId: input.sessionId,
    paper: input.paper,
    windowId: input.windowId,
    printable: printableProofs(input.proofs, input.paper),
    affected,
    blocked,
    reason,
    nextKind,
    history: sessionHistory,
    todos: openTodos,
  }
}

// 考务持第一次领取凭据再来办理：核出是补领还是另办首次交付，并定位历史文件。
export function verifyCredential(input: {
  paper: string
  history: IssuedFile[]
}): { kind: DeliveryKind; reference: IssuedFile | null; historicalFiles: IssuedFile[] } {
  const historicalFiles = input.history
    .filter((file) => file.paper === input.paper && file.stage !== '已撤换')
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))
  const reference = historicalFiles[0] ?? null
  return { kind: reference ? '补领' : '首次交付', reference, historicalFiles }
}

// 出件瞬间固化快照：仅保留实时核定为准印的考生题，内部样张与备注不进入。
export function buildIssuedFile(input: {
  sessionId: string
  paper: string
  windowId: string
  kind: DeliveryKind
  proofs: Proof[]
  now: string
  seq: number
}): IssuedFile {
  const printable = printableProofs(input.proofs, input.paper)
  return {
    id: crypto.randomUUID(),
    sessionId: input.sessionId,
    paper: input.paper,
    windowId: input.windowId,
    stage: '待确认',
    kind: input.kind,
    issuedAt: input.now,
    snapshots: snapshotsOf(printable),
    fileName: `proof-${input.paper}-${input.seq}.html`,
  }
}
