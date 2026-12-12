import type { IssuedFile, ReplacementTodo } from './workflow'

// 接班记录（印务工作）持久化：刷新、重开浏览器后凭原接班标记恢复同一签发试卷号。

export interface PrintSession {
  id: string
  paper: string
  windowId: string
  // 接班标记：印务人员凭它重新进入同一份印务工作。
  marker: string
  createdAt: string
  updatedAt: string
}

const SESSION_KEY = 'exam-proof-desk:print-session-v1'
const FILE_KEY = 'exam-proof-desk:print-issued-file-v1'
const TODO_KEY = 'exam-proof-desk:print-replacement-todo-v1'

function read<T>(key: string): T[] {
  const value = localStorage.getItem(key)
  if (!value) return []
  try {
    return JSON.parse(value) as T[]
  } catch {
    return []
  }
}

function write<T>(key: string, rows: T[]): void {
  localStorage.setItem(key, JSON.stringify(rows))
}

export function listSessions(): PrintSession[] {
  return read<PrintSession>(SESSION_KEY)
}

export function closeSession(id: string): void {
  write(SESSION_KEY, listSessions().filter((session) => session.id !== id))
}

export function findSession(marker: string): PrintSession | undefined {
  const normalized = marker.trim()
  return listSessions().find((session) => session.marker === normalized)
}

export function openSession(input: { paper: string; windowId: string; marker?: string }): PrintSession {
  const paper = input.paper.trim()
  const windowId = input.windowId.trim()
  if (!paper) throw new Error('请先选择要签发的试卷号')
  if (!windowId) throw new Error('缺少当班印务窗口标识')

  const marker = input.marker?.trim()
  if (marker) {
    const existing = findSession(marker)
    if (!existing) throw new Error('接班标记不存在，请确认后重试')
    if (existing.paper !== paper) {
      // 原接班标记重新打开后，只能接续原签发试卷号，不误领其他印次。
      throw new Error(`该接班标记接续的试卷号为 ${existing.paper}，不能改领 ${paper}`)
    }
    const touched: PrintSession = { ...existing, windowId, updatedAt: new Date().toISOString() }
    write(SESSION_KEY, listSessions().map((session) => (session.id === existing.id ? touched : session)))
    return touched
  }

  const session: PrintSession = {
    id: crypto.randomUUID(),
    paper,
    windowId,
    marker: `HB-${Date.now().toString(36).toUpperCase()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  write(SESSION_KEY, [...listSessions(), session])
  return session
}

export function listIssuedFiles(): IssuedFile[] {
  return read<IssuedFile>(FILE_KEY)
}

export function saveIssuedFile(file: IssuedFile): void {
  write(FILE_KEY, [...listIssuedFiles(), file])
}

export function updateIssuedFile(id: string, patch: Partial<IssuedFile>): IssuedFile {
  const files = listIssuedFiles()
  const target = files.find((file) => file.id === id)
  if (!target) throw new Error('找不到该次出件记录')
  const updated = { ...target, ...patch }
  write(FILE_KEY, files.map((file) => (file.id === id ? updated : file)))
  return updated
}

export function listReplacementTodos(): ReplacementTodo[] {
  return read<ReplacementTodo>(TODO_KEY)
}

export function saveReplacementTodo(todo: ReplacementTodo): void {
  const todos = listReplacementTodos()
    // 同一出件同一题只挂一条撤换待办，重复打开不重复生成。
    .filter((existing) => !(existing.fileId === todo.fileId && existing.number === todo.number))
  write(TODO_KEY, [...todos, todo])
}

export function resolveReplacementTodo(id: string): void {
  write(TODO_KEY, listReplacementTodos().map((todo) => (todo.id === id ? { ...todo, resolved: true } : todo)))
}

// 仅供测试复位印制校样相关本地数据。
export function resetPrintState(): void {
  localStorage.removeItem(SESSION_KEY)
  localStorage.removeItem(FILE_KEY)
  localStorage.removeItem(TODO_KEY)
}
