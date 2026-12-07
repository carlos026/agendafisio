// ===== Serviço de Exportação para Excel (.xlsx) =====
// Gera um arquivo Excel com os dados atuais do sistema:
//   Aba "Atendimentos"        — todos os agendamentos com nome do paciente
//   Aba "Pacientes"           — cadastro completo de pacientes
//   Aba "Tipos de Atendimento"— tipos configurados e seus preços (só se houver algum)
//   Aba "Resumo Financeiro"   — totais por mês (só se houver atendimentos)
//   Aba "Evoluções"           — evoluções clínicas registradas (só se houver alguma)

import * as XLSX from 'xlsx'
import {
  statusToLabel,
  convenioToLabel,
  appointmentTypeToLabel,
  activeToLabel,
  isoToDisplay,
} from '../utils/excelParser'
import { calculateAge, getConvenioLabel } from '../utils/helpers'
import * as patientService from './patientService'
import * as appointmentService from './appointmentService'
import * as settingsService from './settingsService'

// ---- buildAppointmentsSheet ----
// Retorna array de objetos prontos para sheet_from_json.
// Colunas seguem o formato da planilha original.
function buildAppointmentsSheet(appointments, patients, customConvenios) {
  const patientMap = {}
  patients.forEach(p => { patientMap[p.id] = p })

  return appointments
    .slice() // não mutate o array original
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
    .map(apt => {
      const patient = patientMap[apt.patientId] || {}
      return {
        'Paciente':             patient.name || 'Removido',
        'Data do Atendimento':  isoToDisplay(apt.date),
        'Horário':              apt.time || '',
        'Status':               statusToLabel(apt.status),
        'Tipo de Atendimento':  apt.serviceType || '',
        'Tipo de Consulta':     appointmentTypeToLabel(apt.appointmentType),
        'Sessão':               apt.sessionNumber ?? '',
        'Total de Sessões':     apt.totalSessions ?? '',
        'Convênio':             getConvenioLabel(patient.convenio, customConvenios) || convenioToLabel(patient.convenio || ''),
        'Valor (R$)':           apt.value ?? 0,
        'Pago':                 apt.paid ? 'Sim' : 'Não',
        'Não Iniciou Sessões':  apt.naoIniciouSessoes ? 'Sim' : 'Não',
        'Observações':          apt.notes || '',
      }
    })
}

// ---- buildPatientsSheet ----
function buildPatientsSheet(patients, customConvenios) {
  return patients.map(p => {
    const age = calculateAge(p.birthDate)
    return {
      'Nome':                p.name,
      'Data de Nascimento':  p.birthDate ? isoToDisplay(p.birthDate) : '',
      'Idade':               age === null ? '' : `${age} anos`,
      'Queixa Principal':    p.mainComplaint || '',
      'Telefone':            p.phone || '',
      'Convênio':            getConvenioLabel(p.convenio, customConvenios) || convenioToLabel(p.convenio || ''),
      'Situação':            activeToLabel(p.active),
      'Observações':         p.notes || '',
      'Cadastrado em':       p.createdAt ? isoToDisplay(p.createdAt.split('T')[0]) : '',
    }
  })
}

// ---- buildEvolutionsSheet ----
// Uma linha por evolução clínica registrada (appointment.evolution).
// "Data do Atendimento" + "Horário" identificam o atendimento exato ao qual
// a evolução pertence (mesmas colunas/formato da aba Atendimentos) — é o que
// permite religar a evolução ao atendimento certo ao reimportar. "Data da
// Evolução" é o campo clínico (pode ter sido editado e diferir da data do
// atendimento).
function buildEvolutionsSheet(appointments, patients) {
  const patientMap = {}
  patients.forEach(p => { patientMap[p.id] = p })

  return appointments
    .filter(apt => apt.evolution)
    .slice()
    .sort((a, b) => (a.evolution.data || a.date).localeCompare(b.evolution.data || b.date))
    .map(apt => {
      const patient = patientMap[apt.patientId] || {}
      const e = apt.evolution
      return {
        'Paciente':             patient.name || 'Removido',
        'Data do Atendimento':  isoToDisplay(apt.date),
        'Horário':              apt.time || '',
        'Data da Evolução':     isoToDisplay(e.data || apt.date),
        'PA Inicial':           e.paInicial || '',
        'PA Final':             e.paFinal || '',
        'Saturação Inicial':    e.satInicial || '',
        'Saturação Final':      e.satFinal || '',
        'FC Inicial':           e.fcInicial || '',
        'FC Final':             e.fcFinal || '',
        'Evolução':             e.texto || '',
      }
    })
}

// ---- buildServiceTypesSheet ----
// Tipos de atendimento configurados em Configurações, com seus preços padrão
function buildServiceTypesSheet(serviceTypes, customConvenios) {
  return (serviceTypes || []).map(t => {
    const row = {
      'Tipo':                     t.name,
      'Preço Convênio (R$)':      t.convenioPrice ?? 0,
      'Preço Particular (R$)':    t.particularPrice ?? 0,
    }
    ;(customConvenios || []).forEach(c => {
      row[`Preço ${c.name} (R$)`] = t.customPrices?.[c.id] ?? 0
    })
    return row
  })
}

// ---- buildSummarySheet ----
// Aba de resumo financeiro por mês
function buildSummarySheet(appointments) {
  const byMonth = {}

  appointments.forEach(apt => {
    if (!apt.date) return
    const monthKey = apt.date.slice(0, 7) // "YYYY-MM"
    if (!byMonth[monthKey]) byMonth[monthKey] = { total: 0, pago: 0, pendente: 0, count: 0 }
    const val = apt.value || 0
    byMonth[monthKey].total += val
    byMonth[monthKey].count += 1
    if (apt.paid) byMonth[monthKey].pago += val
    else byMonth[monthKey].pendente += val
  })

  return Object.entries(byMonth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, data]) => {
      const [year, m] = month.split('-')
      const label = new Date(parseInt(year), parseInt(m) - 1).toLocaleDateString('pt-BR', {
        month: 'long', year: 'numeric'
      })
      return {
        'Mês':                label,
        'Atendimentos':       data.count,
        'Total (R$)':         parseFloat(data.total.toFixed(2)),
        'Pago (R$)':          parseFloat(data.pago.toFixed(2)),
        'Pendente (R$)':      parseFloat(data.pendente.toFixed(2)),
      }
    })
}

// ---- applyColumnWidths ----
// Define largura mínima das colunas baseada no conteúdo
function applyColumnWidths(ws, data) {
  if (!data || data.length === 0) return
  const headers = Object.keys(data[0])
  ws['!cols'] = headers.map(h => ({ wch: Math.max(h.length + 2, 12) }))
}

// ---- toSheetName ----
// Nome de aba válido no Excel: máx. 31 caracteres, sem : \ / ? * [ ]
// e único dentro da pasta de trabalho (usedNames é mutado)
function toSheetName(name, usedNames) {
  const base = (name || 'Sem nome').replace(/[:\\/?*[\]]/g, '-').trim().slice(0, 31) || 'Sem nome'
  let candidate = base
  let n = 2
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`
    candidate = base.slice(0, 31 - suffix.length) + suffix
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}

const round2 = (v) => parseFloat((v || 0).toFixed(2))

// ---- exportMonthByConvenio ----
// Planilha com os atendimentos concluídos de um mês, separados por convênio:
//   Aba "Resumo"   — quantidade e valores (total/recebido/a receber) por convênio
//   Uma aba por convênio que tenha atendimentos no mês
// Considera apenas atendimentos concluídos (mesmo critério da tela Financeiro).
export function exportMonthByConvenio({ appointments, patients, customConvenios = [], year, month }) {
  const patientMap = {}
  patients.forEach(p => { patientMap[p.id] = p })

  const prefix = `${year}-${String(month).padStart(2, '0')}`
  const monthApts = appointments
    .filter(a => a.date?.startsWith(prefix) && a.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''))

  const groups = [
    { id: 'particular', label: 'Particular' },
    { id: 'convenio',   label: 'Convênio' },
    ...customConvenios.map(c => ({ id: c.id, label: c.name })),
    { id: '',           label: 'Não informado' },
  ].map(g => ({
    ...g,
    apts: monthApts.filter(a => (patientMap[a.patientId]?.convenio || '') === g.id),
  }))

  // Pacientes com convênio que não existe mais nas configurações → "Não informado"
  const knownIds = new Set(groups.map(g => g.id))
  const orphan = monthApts.filter(a => !knownIds.has(patientMap[a.patientId]?.convenio || ''))
  groups[groups.length - 1].apts.push(...orphan)

  const wb = XLSX.utils.book_new()
  const usedNames = new Set()

  // Aba Resumo
  const sum = (list) => list.reduce((s, a) => s + (a.value || 0), 0)
  const summaryRows = groups
    .filter(g => g.id !== '' || g.apts.length > 0)
    .map(g => {
      const paid = g.apts.filter(a => a.paid)
      return {
        'Convênio':           g.label,
        'Atendimentos':       g.apts.length,
        'Pacientes':          new Set(g.apts.map(a => a.patientId)).size,
        'Total (R$)':         round2(sum(g.apts)),
        'Recebido (R$)':      round2(sum(paid)),
        'A Receber (R$)':     round2(sum(g.apts.filter(a => !a.paid))),
      }
    })
  summaryRows.push({
    'Convênio':       'TOTAL',
    'Atendimentos':   monthApts.length,
    'Pacientes':      new Set(monthApts.map(a => a.patientId)).size,
    'Total (R$)':     round2(sum(monthApts)),
    'Recebido (R$)':  round2(sum(monthApts.filter(a => a.paid))),
    'A Receber (R$)': round2(sum(monthApts.filter(a => !a.paid))),
  })
  const wsSum = XLSX.utils.json_to_sheet(summaryRows)
  applyColumnWidths(wsSum, summaryRows)
  XLSX.utils.book_append_sheet(wb, wsSum, toSheetName('Resumo', usedNames))

  // Uma aba por convênio com atendimentos
  groups.filter(g => g.apts.length > 0).forEach(g => {
    const rows = g.apts.map(apt => {
      const patient = patientMap[apt.patientId] || {}
      return {
        'Paciente':             patient.name || 'Removido',
        'Data do Atendimento':  isoToDisplay(apt.date),
        'Horário':              apt.time || '',
        'Tipo de Atendimento':  apt.serviceType || '',
        'Tipo de Consulta':     appointmentTypeToLabel(apt.appointmentType),
        'Sessão':               apt.sessionNumber ?? '',
        'Total de Sessões':     apt.totalSessions ?? '',
        'Valor (R$)':           apt.value ?? 0,
        'Pago':                 apt.paid ? 'Sim' : 'Não',
        'Observações':          apt.notes || '',
      }
    })
    rows.push({
      'Paciente':   'TOTAL',
      'Data do Atendimento': `${rows.length} atendimento${rows.length === 1 ? '' : 's'}`,
      'Valor (R$)': round2(sum(g.apts)),
    })
    const ws = XLSX.utils.json_to_sheet(rows)
    applyColumnWidths(ws, rows)
    ws['!cols'][0] = { wch: 30 }
    XLSX.utils.book_append_sheet(wb, ws, toSheetName(g.label, usedNames))
  })

  const fileName = `atendimentos-por-convenio-${prefix}.xlsx`
  XLSX.writeFile(wb, fileName)

  return { fileName, appointmentsExported: monthApts.length }
}

// ---- exportToXLSX ----
// Função principal: lê dados do sistema e dispara download do arquivo.
// fileName: nome sugerido para o arquivo (sem extensão)
export function exportToXLSX(fileName = 'agendafisio-export') {
  const patients = patientService.getAll()
  const appointments = appointmentService.getAll()
  const settings = settingsService.getSettings()

  const wb = XLSX.utils.book_new()

  // Aba 1: Atendimentos
  const aptRows = buildAppointmentsSheet(appointments, patients, settings.customConvenios)
  const wsApt = XLSX.utils.json_to_sheet(aptRows)
  applyColumnWidths(wsApt, aptRows)
  XLSX.utils.book_append_sheet(wb, wsApt, 'Atendimentos')

  // Aba 2: Pacientes
  const patRows = buildPatientsSheet(patients, settings.customConvenios)
  const wsPat = XLSX.utils.json_to_sheet(patRows)
  applyColumnWidths(wsPat, patRows)
  XLSX.utils.book_append_sheet(wb, wsPat, 'Pacientes')

  // Aba 3: Tipos de Atendimento (só se houver algum configurado)
  const typeRows = buildServiceTypesSheet(settings.serviceTypes, settings.customConvenios)
  if (typeRows.length > 0) {
    const wsTypes = XLSX.utils.json_to_sheet(typeRows)
    applyColumnWidths(wsTypes, typeRows)
    XLSX.utils.book_append_sheet(wb, wsTypes, 'Tipos de Atendimento')
  }

  // Aba 4: Resumo Financeiro
  const summaryRows = buildSummarySheet(appointments)
  if (summaryRows.length > 0) {
    const wsSum = XLSX.utils.json_to_sheet(summaryRows)
    applyColumnWidths(wsSum, summaryRows)
    XLSX.utils.book_append_sheet(wb, wsSum, 'Resumo Financeiro')
  }

  // Aba 5: Evoluções (só se houver alguma registrada)
  const evoRows = buildEvolutionsSheet(appointments, patients)
  if (evoRows.length > 0) {
    const wsEvo = XLSX.utils.json_to_sheet(evoRows)
    applyColumnWidths(wsEvo, evoRows)
    XLSX.utils.book_append_sheet(wb, wsEvo, 'Evoluções')
  }

  // Gera nome do arquivo com data atual
  const today = new Date().toISOString().split('T')[0]
  const fullName = `${fileName}-${today}.xlsx`

  // writeFile do SheetJS dispara o download no navegador
  XLSX.writeFile(wb, fullName)

  return {
    fileName: fullName,
    appointmentsExported: appointments.length,
    patientsExported: patients.length,
    evolutionsExported: evoRows.length,
    serviceTypesExported: typeRows.length,
  }
}
