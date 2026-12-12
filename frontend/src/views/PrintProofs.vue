<template>
  <section class="page">
    <header class="page-head">
      <div><h2>印制校样</h2><p class="page-desc">登记校样、核对印制范围并签发考生版。接班标记可在刷新或换班后恢复原签发试卷号。</p></div>
    </header>

    <section class="handover-panel" aria-label="印务接班">
      <h3>印务接班</h3>
      <div v-if="!session" class="filter-bar">
        <label class="filter-item">当班窗口标识<input v-model.trim="windowId" required placeholder="如 W-01"></label>
        <label class="filter-item">签发试卷号
          <select v-model="handoverPaper" required>
            <option disabled value="">选择试卷</option>
            <option v-for="paper in papers" :key="paper">{{ paper }}</option>
          </select>
        </label>
        <button class="btn primary" type="button" @click="startHandover">开始接班</button>
      </div>
      <form class="filter-bar" @submit.prevent="resumeByMarker">
        <label class="filter-item">接班标记<input v-model.trim="markerInput" required placeholder="凭原接班标记恢复"></label>
        <button class="btn" type="submit">接续原印务工作</button>
      </form>
      <div v-if="session" class="session-card" role="status">
        <p>接班标记 <strong>{{ session.marker }}</strong>（刷新或重开浏览器自动接续，也可用此标记从原入口恢复）</p>
        <p>接续试卷号 <strong>{{ session.paper }}</strong> ｜ 当班窗口 <strong>{{ session.windowId }}</strong> ｜ 建立于 {{ session.createdAt }}</p>
        <button class="btn" type="button" @click="closeSession">结束接班</button>
      </div>
      <p v-if="handoverMessage" role="status">{{ handoverMessage }}</p>
    </section>

    <form class="filter-bar" @submit.prevent="register">
      <label class="filter-item">试卷号<input v-model.trim="draft.paper" required></label>
      <label class="filter-item">题号<input v-model.trim="draft.number" required></label>
      <label class="filter-item">用途
        <select v-model="draft.audience"><option>考生</option><option>内部</option></select>
      </label>
      <label class="filter-item">校样正文<textarea v-model="draft.body" required /></label>
      <label class="filter-item">内部备注<input v-model="draft.note"></label>
      <button class="btn primary" type="submit">登记校样</button>
    </form>
    <p v-if="message" role="status">{{ message }}</p>
    <div class="table-scroll"><table class="data-table">
      <thead><tr><th>试卷号</th><th>题号</th><th>用途</th><th>校样预览</th><th>内部备注</th><th>状态</th><th>办理</th></tr></thead>
      <tbody>
        <tr v-for="proof in proofs" :key="proof.id" :class="{ 'row-affected': isAffected(proof.id) }">
          <td>{{ proof.paper }}</td><td>{{ proof.number }}</td><td>{{ proof.audience }}</td>
          <td><div aria-label="校样预览" v-html="proofHTML(proof.body)" /></td>
          <td>{{ proof.note }}</td>
          <td>{{ proof.status }} <span v-if="isAffected(proof.id)" class="badge">受影响</span></td>
          <td><button type="button" class="btn" @click="decide(proof.id, '准印')">准印</button>
            <button type="button" class="btn" @click="decide(proof.id, '退回')">退回</button></td>
        </tr>
        <tr v-if="!proofs.length"><td colspan="7">暂无校样</td></tr>
      </tbody>
    </table></div>

    <section class="issue-panel" aria-label="签发考生校样">
      <h3>签发考生校样</h3>
      <form class="filter-bar" @submit.prevent="issue">
        <label class="filter-item">签发试卷号
          <select v-model="issuePaper" required :disabled="!!session">
            <option disabled value="">选择试卷</option>
            <option v-for="paper in papers" :key="paper">{{ paper }}</option>
          </select>
        </label>
        <button class="btn primary" type="submit" :disabled="!canIssue">下载考生校样</button>
        <p aria-live="polite">{{ assessment ? assessment.printable.length : 0 }} 题当前可签发，办理性质：{{ assessment ? assessment.nextKind : '—' }}</p>
      </form>
      <div v-if="assessment" class="assessment" role="region" aria-label="本次办理结论">
        <p v-if="assessment.blocked" class="warn">办理受阻：{{ assessment.reason }}。不会自动签发新件，请先确认新的准印范围。</p>
        <p v-else-if="assessment.affected.length" class="warn">{{ assessment.reason }}</p>
        <ul v-if="assessment.affected.length">
          <li v-for="item in assessment.affected" :key="item.proofId">
            第 {{ item.number }} 题：{{ item.reason }}（当前状态：{{ item.status }}）
          </li>
        </ul>
        <p v-if="!session" class="warn">尚未接班：请先开始接班或凭接班标记恢复，再办理签发。</p>
      </div>
    </section>

    <section class="history-panel" aria-label="出件历史与领取确认">
      <h3>出件历史</h3>
      <p v-if="!files.length">暂无出件记录。</p>
      <table v-else class="data-table">
        <thead><tr><th>文件</th><th>试卷号</th><th>性质</th><th>状态</th><th>题数</th><th>出件窗口</th><th>时间</th><th>办理</th></tr></thead>
        <tbody>
          <tr v-for="file in files" :key="file.id">
            <td>{{ file.fileName }}</td><td>{{ file.paper }}</td><td>{{ file.kind }}</td><td>{{ file.stage }}</td>
            <td>{{ file.snapshots.length }}</td><td>{{ file.windowId }}</td><td>{{ file.issuedAt }}</td>
            <td>
              <button type="button" class="btn" @click="viewHistory(file)">查看原件</button>
              <template v-if="file.stage === '待确认'">
                <button type="button" class="btn" @click="confirmReceipt(file)">确认实收（受影响题挂撤换待办）</button>
                <button type="button" class="btn" @click="withdraw(file)">判未办妥并撤件</button>
              </template>
              <button v-else-if="file.stage === '已确认实收' && affectedOf(file).length" type="button" class="btn" @click="registerTodos(file)">登记撤换待办</button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="todo-panel" aria-label="撤换待办">
      <h3>撤换待办</h3>
      <p v-if="!todos.length">暂无撤换待办。</p>
      <ul v-else>
        <li v-for="todo in todos" :key="todo.id" :class="{ resolved: todo.resolved }">
          {{ todo.paper }} 第 {{ todo.number }} 题（来源 {{ todo.reason }}）：{{ todo.resolved ? '已撤换办结' : '待新准印范围确认后撤换' }}
          <button v-if="!todo.resolved" type="button" class="btn" @click="resolveTodo(todo.id)">撤换登记</button>
        </li>
      </ul>
    </section>

    <section class="credential-panel" aria-label="领取凭据核验">
      <h3>领取凭据核验</h3>
      <form class="filter-bar" @submit.prevent="checkCredential">
        <label class="filter-item">试卷号<input v-model.trim="credentialPaper" required></label>
        <button class="btn" type="submit">核验下一件办理性质</button>
      </form>
      <p v-if="credentialResult" role="status">{{ credentialResult }}</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'
import { proofHTML } from '@/proof/content'
import { listProofs, markProof, registerProof } from '@/proof/records'
import type { ProofInput, ProofStatus, Proof } from '@/proof/records'
import {
  downloadHistoricalDocument,
  downloadPrintDocument,
} from '@/proof/printing'
import {
  assessPendingIssue,
  buildIssuedFile,
  findAffected,
  verifyCredential,
} from '@/proof/workflow'
import type { AffectedQuestion, IssuedFile, PendingAssessment, ReplacementTodo } from '@/proof/workflow'
import {
  closeSession as closeSessionRecord,
  findSession,
  listIssuedFiles,
  listReplacementTodos,
  listSessions,
  openSession,
  resolveReplacementTodo,
  saveIssuedFile,
  saveReplacementTodo,
  updateIssuedFile,
} from '@/proof/sessions'
import type { PrintSession } from '@/proof/sessions'

const route = useRoute()
const draft = reactive<ProofInput>({ paper: '', number: '', body: '', audience: '考生', note: '' })
const proofs = ref<Proof[]>(listProofs())
const files = ref<IssuedFile[]>(listIssuedFiles())
const todos = ref<ReplacementTodo[]>(listReplacementTodos())
const session = ref<PrintSession | null>(null)
const message = ref('')
const handoverMessage = ref('')
const windowId = ref('W-01')
const handoverPaper = ref('')
const markerInput = ref('')
const credentialPaper = ref('')
const credentialResult = ref('')

const papers = computed(() => Array.from(new Set(proofs.value.map((proof) => proof.paper))))
const issuePaper = computed({
  get: () => session.value?.paper ?? handoverPaper.value,
  set: (value: string) => { handoverPaper.value = value },
})

const assessment = computed<PendingAssessment | null>(() => {
  if (!session.value) return null
  return assessPendingIssue({
    sessionId: session.value.id,
    paper: session.value.paper,
    windowId: session.value.windowId,
    proofs: proofs.value,
    history: files.value,
    todos: todos.value,
  })
})

const canIssue = computed(() => {
  if (!session.value || !assessment.value) return false
  if (assessment.value.blocked) return false
  return assessment.value.printable.length > 0
})

function refresh(): void {
  proofs.value = listProofs()
  files.value = listIssuedFiles()
  todos.value = listReplacementTodos()
}

function isAffected(proofId: string): boolean {
  return assessment.value?.affected.some((item) => item.proofId === proofId) ?? false
}

function affectedOf(file: IssuedFile): AffectedQuestion[] {
  return findAffected(file, proofs.value)
}

function startHandover(): void {
  try {
    session.value = openSession({ paper: handoverPaper.value, windowId: windowId.value })
    handoverMessage.value = `已接班，接班标记 ${session.value.marker}`
  } catch (error) {
    handoverMessage.value = error instanceof Error ? error.message : String(error)
  }
}

function resumeByMarker(): void {
  try {
    const found = findSession(markerInput.value)
    if (!found) throw new Error('接班标记不存在，请确认后重试')
    session.value = openSession({ paper: found.paper, windowId: windowId.value, marker: markerInput.value })
    handoverPaper.value = session.value.paper
    handoverMessage.value = `已接续原印务工作，签发试卷号恢复为 ${session.value.paper}`
  } catch (error) {
    handoverMessage.value = error instanceof Error ? error.message : String(error)
  }
}

function resumeLatest(): void {
  const latest = listSessions().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
  if (latest) {
    session.value = latest
    handoverPaper.value = latest.paper
  }
}

function closeSession(): void {
  if (session.value) closeSessionRecord(session.value.id)
  session.value = null
  handoverMessage.value = '本班印务工作已结束，接班标记已注销；出件历史与撤换待办仍保留备查'
}

function register(): void {
  try {
    const proof = registerProof(draft)
    refresh()
    handoverPaper.value = proof.paper
    draft.number = ''
    draft.body = ''
    draft.note = ''
    message.value = '校样已登记'
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  }
}

function decide(id: string, status: Exclude<ProofStatus, '待校'>): void {
  markProof(id, status)
  refresh()
  message.value = `校样已${status}`
}

function issue(): void {
  if (!session.value || !assessment.value) {
    message.value = '请先接班或凭接班标记恢复后再签发'
    return
  }
  const current = assessPendingIssue({
    sessionId: session.value.id,
    paper: session.value.paper,
    windowId: session.value.windowId,
    proofs: listProofs(),
    history: listIssuedFiles(),
    todos: listReplacementTodos(),
  })
  if (current.blocked) {
    refresh()
    message.value = current.reason
    return
  }
  if (!current.printable.length) {
    refresh()
    message.value = '当前试卷没有可签发考生校样'
    return
  }
  const seq = listIssuedFiles().filter((file) => file.paper === session.value!.paper).length + 1
  const file = buildIssuedFile({
    sessionId: session.value.id,
    paper: session.value.paper,
    windowId: session.value.windowId,
    kind: current.nextKind,
    proofs: listProofs(),
    now: new Date().toISOString(),
    seq,
  })
  saveIssuedFile(file)
  // 下载入口与页面共用同一份核定结果：只把实时准印考生题交给下载构建。
  downloadPrintDocument(current.printable, session.value.paper, file.fileName)
  refresh()
  message.value = `已下载考生校样 ${file.fileName}（${file.kind}），等待领取确认`
}

function confirmReceipt(file: IssuedFile): void {
  const affected = findAffected(file, listProofs())
  for (const item of affected) {
    saveReplacementTodo({
      id: crypto.randomUUID(),
      fileId: file.id,
      sessionId: file.sessionId,
      paper: file.paper,
      number: item.number,
      reason: item.reason,
      createdAt: new Date().toISOString(),
      resolved: false,
    })
  }
  updateIssuedFile(file.id, { stage: '已确认实收' })
  refresh()
  message.value = affected.length
    ? `已确认历史实收，${affected.length} 道受影响题已单列撤换待办`
    : '已确认实收'
}

function withdraw(file: IssuedFile): void {
  updateIssuedFile(file.id, { stage: '已撤换' })
  refresh()
  message.value = '本次交付判为未办妥，原件不再作为待领件，等待新的准印范围确认'
}

function registerTodos(file: IssuedFile): void {
  for (const item of findAffected(file, listProofs())) {
    saveReplacementTodo({
      id: crypto.randomUUID(),
      fileId: file.id,
      sessionId: file.sessionId,
      paper: file.paper,
      number: item.number,
      reason: item.reason,
      createdAt: new Date().toISOString(),
      resolved: false,
    })
  }
  refresh()
  message.value = '撤换待办已登记'
}

function resolveTodo(id: string): void {
  resolveReplacementTodo(id)
  refresh()
  message.value = '撤换已办结'
}

function viewHistory(file: IssuedFile): void {
  downloadHistoricalDocument(file)
}

function checkCredential(): void {
  const result = verifyCredential({ paper: credentialPaper.value, history: listIssuedFiles() })
  credentialResult.value = result.reference
    ? `核验为${result.kind}：首次交付文件 ${result.reference.fileName}（${result.reference.stage}），历史文件共 ${result.historicalFiles.length} 份可查`
    : '核验为首次交付：该试卷暂无历史领取记录'
}

function onStorage(event: StorageEvent): void {
  if (event.key?.startsWith('exam-proof-desk:print')) refresh()
}

onMounted(() => {
  const marker = typeof route.query.marker === 'string' ? route.query.marker : ''
  if (marker) {
    markerInput.value = marker
    resumeByMarker()
  } else {
    resumeLatest()
  }
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => window.removeEventListener('storage', onStorage))
</script>

<style scoped>
.handover-panel, .issue-panel, .history-panel, .todo-panel, .credential-panel {
  border: 1px solid var(--border-color, #ccc);
  border-radius: 8px;
  padding: 12px 16px;
  margin: 16px 0;
}
.session-card { background: #f0f6ff; padding: 8px 12px; border-radius: 6px; }
.row-affected { background: #fff4f0; }
.badge { color: #b3261e; font-weight: 700; margin-left: 6px; }
.warn { color: #b3261e; font-weight: 600; }
.resolved { text-decoration: line-through; color: #666; }
</style>
