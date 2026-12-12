import { proofHTML } from './content'
import { candidateProofs, printableProofs } from './workflow'
import type { Proof } from './records'

export { printableProofs }

// 下载入口与校样页面共用同一份核定结果：只接受已核定的准印考生题列表。
// 这里再做一道防线，确保内部样张（audience=内部）以及内部备注绝不进入下载件 DOM。
function onlyPrintable(proofs: Proof[], paper: string): Proof[] {
  return candidateProofs(proofs, paper)
    .filter((proof) => proof.status === '准印')
    .map((proof) => ({ ...proof, note: '' }))
}

export function buildPrintDocument(proofs: Proof[], paper: string, fileName?: string): string {
  const allowed = onlyPrintable(proofs, paper)
  const document = window.document.implementation.createHTMLDocument(`考生校样 ${paper}`)
  const heading = document.createElement('h1')
  heading.textContent = `考生校样 ${paper}`
  document.body.append(heading)
  for (const proof of allowed) {
    const section = document.createElement('section')
    section.dataset.proofId = proof.id
    const number = document.createElement('h2')
    number.textContent = `第 ${proof.number} 题`
    const body = document.createElement('div')
    // proofHTML 已做标签白名单净化，EM/STRONG 等可读强调格式保留。
    body.innerHTML = proofHTML(proof.body)
    section.append(number, body)
    document.body.append(section)
  }
  document.documentElement.lang = 'zh-CN'
  if (fileName) document.documentElement.dataset.file = fileName
  return '<!doctype html>\n' + document.documentElement.outerHTML
}

export function downloadPrintDocument(proofs: Proof[], paper: string, fileName?: string): void {
  const url = URL.createObjectURL(
    new Blob([buildPrintDocument(proofs, paper, fileName)], { type: 'text/html;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = fileName ?? `proof-${paper}.html`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

// 按历史出件快照重建可核查的原始考生件（保留交付时的题文，不被后续退回改写）。
export function buildHistoricalDocument(file: { paper: string; snapshots: { number: string; body: string }[] }): string {
  const document = window.document.implementation.createHTMLDocument(`历史考生校样 ${file.paper}`)
  const heading = document.createElement('h1')
  heading.textContent = `历史考生校样 ${file.paper}`
  document.body.append(heading)
  for (const snapshot of file.snapshots) {
    const section = document.createElement('section')
    const number = document.createElement('h2')
    number.textContent = `第 ${snapshot.number} 题`
    const body = document.createElement('div')
    body.innerHTML = proofHTML(snapshot.body)
    section.append(number, body)
    document.body.append(section)
  }
  document.documentElement.lang = 'zh-CN'
  return '<!doctype html>\n' + document.documentElement.outerHTML
}

export function downloadHistoricalDocument(
  file: { paper: string; fileName: string; snapshots: { number: string; body: string }[] },
): void {
  const url = URL.createObjectURL(
    new Blob([buildHistoricalDocument(file)], { type: 'text/html;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = `history-${file.fileName}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
