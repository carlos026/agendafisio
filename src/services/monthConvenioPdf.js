// ===== Relatório Mensal de Atendimentos por Convênio (PDF) =====
// Gera um PDF (A4 retrato) com os atendimentos concluídos de um mês,
// separados por convênio:
//   - Cabeçalho com logo, título e mês de referência
//   - Tabela "Resumo" com quantidade e valores por convênio
//   - Uma seção por convênio que tenha atendimentos no mês
// Considera apenas atendimentos concluídos (mesmo critério da tela Financeiro).

import { jsPDF } from 'jspdf'
import { loadReportLogo } from './evolutionPdfTemplate'
import { formatCurrency, formatDate, formatMonthYear } from '../utils/helpers'

// ---- Layout (A4 retrato, mm) ----
const PAGE_W = 210
const PAGE_H = 297
const MARGIN = 15
const CONTENT_W = PAGE_W - MARGIN * 2
const FOOTER_H = 10
const PAGE_BOTTOM = PAGE_H - MARGIN - FOOTER_H

// ---- Cores (mesma paleta do Relatório de Evolução) ----
const HEADER_FILL = [232, 226, 217]
const ZEBRA_FILL = [247, 244, 240]
const TOTAL_FILL = [240, 235, 228]
const BORDER_COLOR = [60, 55, 50]
const TEXT_COLOR = [25, 22, 20]
const MUTED_COLOR = [110, 100, 92]

const ROW_H = 6.5
const CELL_PAD = 2

// "R$ 150,00" — Intl usa espaço não separável, que troca-se por espaço comum
const money = (v) => formatCurrency(v).replace(/\s/g, ' ')
const sum = (list) => list.reduce((s, a) => s + (a.value || 0), 0)

// ---- Agrupa os atendimentos concluídos do mês por convênio ----
function buildGroups({ appointments, patients, customConvenios, year, month }) {
  const patientMap = {}
  patients.forEach(p => { patientMap[p.id] = p })

  const prefix = `${year}-${String(month).padStart(2, '0')}`
  const monthApts = appointments
    .filter(a => a.date?.startsWith(prefix) && a.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''))

  const groups = [
    { id: 'particular', label: 'Particular' },
    { id: 'convenio',   label: 'Convênio' },
    ...customConvenios.map(c => ({ id: c.id, label: `Convênio - ${c.name}` })),
    { id: '',           label: 'Não informado' },
  ].map(g => ({ ...g, apts: [] }))

  // Convênio inexistente (ex.: personalizado apagado) cai em "Não informado"
  const byId = Object.fromEntries(groups.map(g => [g.id, g]))
  monthApts.forEach(apt => {
    const convenio = patientMap[apt.patientId]?.convenio || ''
    ;(byId[convenio] || byId['']).apts.push(apt)
  })

  return { monthApts, groups, patientMap, prefix }
}

// ---- Corta o texto com "…" para caber na largura da célula ----
function fitText(doc, text, maxWidth) {
  const str = String(text ?? '')
  if (doc.getTextWidth(str) <= maxWidth) return str
  let cut = str
  while (cut.length > 0 && doc.getTextWidth(cut + '…') > maxWidth) cut = cut.slice(0, -1)
  return cut.trimEnd() + '…'
}

// ---- Desenha uma linha de tabela ----
// columns: [{ width, align }]; style: 'header' | 'total' | 'zebra' | 'normal'
function drawRow(doc, x, y, columns, values, style = 'normal') {
  const fill =
    style === 'header' ? HEADER_FILL :
    style === 'total'  ? TOTAL_FILL  :
    style === 'zebra'  ? ZEBRA_FILL  : null

  doc.setDrawColor(...BORDER_COLOR)
  doc.setLineWidth(0.2)
  doc.setFont('helvetica', style === 'header' || style === 'total' ? 'bold' : 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(...TEXT_COLOR)

  let cx = x
  columns.forEach((col, i) => {
    if (fill) {
      doc.setFillColor(...fill)
      doc.rect(cx, y, col.width, ROW_H, 'FD')
    } else {
      doc.rect(cx, y, col.width, ROW_H, 'S')
    }
    const text = fitText(doc, values[i], col.width - CELL_PAD * 2)
    const align = style === 'header' ? 'center' : (col.align || 'left')
    const tx =
      align === 'right'  ? cx + col.width - CELL_PAD :
      align === 'center' ? cx + col.width / 2 :
      cx + CELL_PAD
    doc.text(text, tx, y + ROW_H / 2 + 1.1, { align })
    cx += col.width
  })

  return y + ROW_H
}

// ---- Tabela com quebra de página e repetição do cabeçalho ----
function drawTable(doc, y, columns, rows, totalRow) {
  const headers = columns.map(c => c.label)
  y = drawRow(doc, MARGIN, y, columns, headers, 'header')

  rows.forEach((values, idx) => {
    if (y + ROW_H > PAGE_BOTTOM) {
      doc.addPage()
      y = drawRow(doc, MARGIN, MARGIN, columns, headers, 'header')
    }
    y = drawRow(doc, MARGIN, y, columns, values, idx % 2 === 1 ? 'zebra' : 'normal')
  })

  if (totalRow) {
    if (y + ROW_H > PAGE_BOTTOM) {
      doc.addPage()
      y = drawRow(doc, MARGIN, MARGIN, columns, headers, 'header')
    }
    y = drawRow(doc, MARGIN, y, columns, totalRow, 'total')
  }

  return y
}

// ---- Título de seção (nome do convênio) ----
function drawSectionTitle(doc, y, title, subtitle) {
  // título + cabeçalho + ao menos 2 linhas precisam caber juntos
  if (y + 9 + ROW_H * 3 > PAGE_BOTTOM) {
    doc.addPage()
    y = MARGIN
  }
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(...TEXT_COLOR)
  doc.text(title, MARGIN, y + 5)
  if (subtitle) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(...MUTED_COLOR)
    doc.text(subtitle, PAGE_W - MARGIN, y + 5, { align: 'right' })
  }
  return y + 8
}

// ---- Cabeçalho do documento (página 1) ----
function drawHeader(doc, monthLabel, logoDataUrl) {
  const height = 22
  doc.setDrawColor(...BORDER_COLOR)
  doc.setLineWidth(0.6)
  doc.roundedRect(MARGIN, MARGIN, CONTENT_W, height, 4, 4, 'S')

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', MARGIN + 6, MARGIN + 1, 20, 20)
  }

  doc.setTextColor(...TEXT_COLOR)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(16)
  doc.text('Atendimentos por Convênio', PAGE_W / 2, MARGIN + 10, { align: 'center' })
  doc.setFontSize(11)
  const label = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1)
  doc.text(`Fisioterapia Pélvica · ${label}`, PAGE_W / 2, MARGIN + 17, { align: 'center' })

  return MARGIN + height + 8
}

// ---- Rodapé com data de geração e numeração das páginas ----
function drawFooters(doc) {
  const total = doc.getNumberOfPages()
  const generated = new Date().toLocaleDateString('pt-BR')
  for (let i = 1; i <= total; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...MUTED_COLOR)
    doc.text(`Gerado em ${generated}`, MARGIN, PAGE_H - MARGIN)
    doc.text(`Página ${i} de ${total}`, PAGE_W - MARGIN, PAGE_H - MARGIN, { align: 'right' })
  }
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// ---- Colunas ----
const SUMMARY_COLUMNS = [
  { label: 'Convênio',     width: 50 },
  { label: 'Atendimentos', width: 24, align: 'center' },
  { label: 'Pacientes',    width: 22, align: 'center' },
  { label: 'Total',        width: 28, align: 'right' },
  { label: 'Recebido',     width: 28, align: 'right' },
  { label: 'A receber',    width: 28, align: 'right' },
]

const DETAIL_COLUMNS = [
  { label: 'Paciente',            width: 54 },
  { label: 'Data',                width: 21, align: 'center' },
  { label: 'Horário',             width: 15, align: 'center' },
  { label: 'Tipo de Atendimento', width: 38 },
  { label: 'Sessão',              width: 18, align: 'center' },
  { label: 'Valor',               width: 22, align: 'right' },
  { label: 'Pago',                width: 12, align: 'center' },
]

function sessionLabel(apt) {
  if (apt.appointmentType === 'avaliacao') return 'Avaliação'
  if (apt.sessionNumber && apt.totalSessions) return `${apt.sessionNumber}/${apt.totalSessions}`
  return apt.sessionNumber ? String(apt.sessionNumber) : '-'
}

// ---- Função principal: gera e baixa o PDF ----
export async function exportMonthByConvenioPDF({ appointments, patients, customConvenios = [], year, month }) {
  const { monthApts, groups, patientMap, prefix } =
    buildGroups({ appointments, patients, customConvenios, year, month })

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  const logo = await loadReportLogo().catch(() => null)

  let y = drawHeader(doc, formatMonthYear(year, month), logo)

  // ---- Resumo ----
  y = drawSectionTitle(doc, y, 'Resumo', plural(monthApts.length, 'atendimento concluído', 'atendimentos concluídos'))
  const summaryRows = groups
    .filter(g => g.apts.length > 0) // convênios sem atendimentos no mês não aparecem
    .map(g => [
      g.label,
      g.apts.length,
      new Set(g.apts.map(a => a.patientId)).size,
      money(sum(g.apts)),
      money(sum(g.apts.filter(a => a.paid))),
      money(sum(g.apts.filter(a => !a.paid))),
    ])
  y = drawTable(doc, y, SUMMARY_COLUMNS, summaryRows, [
    'TOTAL',
    monthApts.length,
    new Set(monthApts.map(a => a.patientId)).size,
    money(sum(monthApts)),
    money(sum(monthApts.filter(a => a.paid))),
    money(sum(monthApts.filter(a => !a.paid))),
  ])

  // ---- Uma seção por convênio com atendimentos ----
  groups.filter(g => g.apts.length > 0).forEach(g => {
    y += 8
    const patientsCount = new Set(g.apts.map(a => a.patientId)).size
    y = drawSectionTitle(doc, y, g.label,
      `${plural(g.apts.length, 'atendimento', 'atendimentos')} · ${plural(patientsCount, 'paciente', 'pacientes')}`)

    const rows = g.apts.map(apt => [
      patientMap[apt.patientId]?.name || 'Paciente removido',
      formatDate(apt.date),
      apt.time || '',
      apt.serviceType || '',
      sessionLabel(apt),
      money(apt.value),
      apt.paid ? 'Sim' : 'Não',
    ])
    y = drawTable(doc, y, DETAIL_COLUMNS, rows, ['TOTAL', '', '', '', '', money(sum(g.apts)), ''])
  })

  drawFooters(doc)

  const fileName = `Atendimentos_por_Convenio_${prefix}.pdf`
  doc.save(fileName)

  return { fileName, appointmentsExported: monthApts.length }
}
