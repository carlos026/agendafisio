import React, { useState, useEffect } from 'react'
import Modal from '../ui/Modal'
import AvailableSlotsModal from './AvailableSlotsModal'
import { getTodayString, getLastPlanSession } from '../../utils/helpers'

export default function AppointmentForm({ appointment, patients, appointments, settings, onSave, onClose }) {
  const serviceTypes = settings?.serviceTypes || []

  // Paciente já concluiu o plano de sessões (nº da última sessão atingiu a Qtd. de Sessões)?
  function reachedSessionLimit(patientId) {
    return getLastPlanSession(patientId, appointments) !== null
  }

  // No dropdown de paciente ficam de fora: desistentes, quem não iniciou as sessões e quem já
  // concluiu as sessões (exceto o paciente do próprio agendamento em edição, que deve continuar visível)
  const activePatients = patients.filter(p =>
    p.id === appointment?.patientId ||
    (p.active !== false && !p.naoIniciou && !reachedSessionLimit(p.id))
  ).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR', { sensitivity: 'base' }))

  const [form, setForm] = useState({
    patientId:       appointment?.patientId       || '',
    serviceType:     appointment?.serviceType     || '',
    appointmentType: appointment?.appointmentType || 'sessao',
    totalSessions:   appointment?.totalSessions?.toString() || '',
    sessionNumber:   appointment?.sessionNumber?.toString() || '',
    date:            appointment?.date            || getTodayString(),
    time:            appointment?.time            || '09:00',
    status:          appointment?.status          || 'scheduled',
    value:           appointment?.value?.toString() || '',
    paid:            appointment?.paid            || false,
    notes:           appointment?.notes           || '',
  })
  const [error, setError]         = useState('')
  const [showSlots, setShowSlots] = useState(false)

  const isAvaliacao    = form.appointmentType === 'avaliacao'
  const hasTotalSessions = !isAvaliacao && form.totalSessions.trim() !== ''

  // Auto-preenche sessionNumber quando patientId ou totalSessions muda (só em criação)
  useEffect(() => {
    if (appointment) return
    if (!form.patientId || !hasTotalSessions) {
      setForm(prev => ({ ...prev, sessionNumber: '' }))
      return
    }
    // Continua a partir da última sessão registrada; sem sessões anteriores, usa a contagem de
    // atendimentos do tipo sessão (avaliações não contam como sessão)
    const lastSession = findLastSession(form.patientId)
    const nextNumber = lastSession
      ? lastSession.sessionNumber + 1
      : (appointments || []).filter(a =>
          a.patientId === form.patientId &&
          a.status !== 'cancelled' &&
          a.appointmentType !== 'avaliacao' &&
          a.notes !== 'Avaliação'
        ).length + 1
    setForm(prev => ({ ...prev, sessionNumber: nextNumber.toString() }))
  }, [form.patientId, hasTotalSessions])

  // Última sessão numerada do paciente (maior nº de sessão, ignorando avaliações e cancelados)
  function findLastSession(patientId) {
    return (appointments || [])
      .filter(a => a.patientId === patientId && a.appointmentType !== 'avaliacao' &&
                   a.status !== 'cancelled' && a.sessionNumber)
      .reduce((last, a) => (!last || a.sessionNumber > last.sessionNumber ? a : last), null)
  }

  function countPastAppointments(patientId) {
    return (appointments || []).filter(
      a => a.patientId === patientId && a.status !== 'cancelled'
    ).length
  }

  function lookupPrice(patientId, serviceTypeName) {
    if (!patientId || !serviceTypeName || !settings) return null
    const patient = patients.find(p => p.id === patientId)
    if (!patient?.convenio) return null
    const typeObj = (settings.serviceTypes || []).find(
      t => (typeof t === 'string' ? t : t.name) === serviceTypeName
    )
    if (!typeObj || typeof typeObj === 'string') return null
    const price = patient.convenio === 'convenio' ? typeObj.convenioPrice
      : patient.convenio === 'particular' ? typeObj.particularPrice
      : typeObj.customPrices?.[patient.convenio]
    return price > 0 ? price : null
  }

  function set(field, value) {
    setForm(prev => {
      const next = { ...prev, [field]: value }

      // Ao mudar para Avaliação: limpa os campos de sessão
      if (field === 'appointmentType' && value === 'avaliacao') {
        next.totalSessions = ''
        next.sessionNumber = ''
      }

      if (!appointment) {
        const patientId   = field === 'patientId'   ? value : prev.patientId
        const serviceType = field === 'serviceType' ? value : prev.serviceType

        // Auto-preenche valor com base no tipo + convênio do paciente
        if (field === 'patientId' || field === 'serviceType') {
          const price = lookupPrice(patientId, serviceType)
          if (price !== null) next.value = price.toString()
        }

        // Ao selecionar o paciente, repete a Qtd. de Sessões da última sessão
        // (o nº da sessão = última + 1 é preenchido pelo useEffect acima)
        if (field === 'patientId') {
          const lastSession = findLastSession(value)
          if (lastSession?.totalSessions) next.totalSessions = lastSession.totalSessions.toString()
        }

        // 1º atendimento de Fisioterapia Pélvica → marca como Avaliação automaticamente
        if (serviceType === 'Fisioterapia Pélvica' && patientId) {
          if (countPastAppointments(patientId) === 0) {
            next.notes           = 'Avaliação'
            next.appointmentType = 'avaliacao'
            next.totalSessions   = ''
            next.sessionNumber   = ''
          }
        } else if (
          (field === 'serviceType' && value !== 'Fisioterapia Pélvica') ||
          (field === 'patientId')
        ) {
          if (prev.notes === 'Avaliação') next.notes = ''
          if (prev.appointmentType === 'avaliacao') next.appointmentType = 'sessao'
        }
      }

      return next
    })
    setError('')
  }

  function handleSubmit() {
    if (!form.patientId)                             { setError('Selecione um paciente'); return }
    if (!form.serviceType)                           { setError('Selecione o tipo de atendimento'); return }
    if (hasTotalSessions && !form.sessionNumber)     { setError('Informe o número da sessão'); return }
    if (!form.date)                                  { setError('Informe a data'); return }
    if (!form.time)                                  { setError('Informe o horário'); return }

    // Qtd. de Sessões é compartilhada entre todos os agendamentos do paciente: não deixa
    // reduzir para um valor menor que uma sessão que já existe (ficaria "negativo")
    if (hasTotalSessions) {
      const newTotal = parseInt(form.totalSessions, 10)
      const otherApts = (appointments || []).filter(
        a => a.patientId === form.patientId && a.appointmentType !== 'avaliacao' &&
             a.status !== 'cancelled' && a.id !== appointment?.id
      )
      const maxSessionNumber = otherApts.reduce(
        (max, a) => Math.max(max, a.sessionNumber || 0),
        parseInt(form.sessionNumber, 10) || 0
      )
      if (newTotal < maxSessionNumber) {
        setError(`Não é possível definir ${newTotal} sessões: este paciente já possui a sessão ${maxSessionNumber} registrada`)
        return
      }
    }

    onSave(form)
  }

  function handleSlotSelect(slot) {
    setForm(prev => ({ ...prev, date: slot.date, time: slot.time }))
    setShowSlots(false)
  }

  return (
    <>
    <Modal
      title={appointment ? 'Editar Agendamento' : 'Novo Agendamento'}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost btn-full" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary btn-full" onClick={handleSubmit}>
            {appointment ? 'Salvar' : 'Agendar'}
          </button>
        </>
      }
    >
      {error && <div className="alert-error">{error}</div>}

      {/* Paciente */}
      <div className="form-group">
        <label className="form-label">Paciente *</label>
        <select
          className="form-select"
          value={form.patientId}
          onChange={e => set('patientId', e.target.value)}
        >
          <option value="">Selecione um paciente</option>
          {activePatients.map(p => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        {activePatients.length === 0 && (
          <span className="text-xs text-muted">Cadastre um paciente primeiro</span>
        )}
      </div>

      {/* Tipo de Atendimento */}
      <div className="form-group">
        <label className="form-label">Tipo de Atendimento *</label>
        {serviceTypes.length === 0 ? (
          <span className="text-xs text-muted">
            Cadastre tipos de atendimento em Configurações antes de agendar
          </span>
        ) : (
          <select
            className="form-select"
            value={form.serviceType}
            onChange={e => set('serviceType', e.target.value)}
          >
            <option value="">Selecione o tipo</option>
            {serviceTypes.map(type => {
              const name = typeof type === 'string' ? type : type.name
              return <option key={name} value={name}>{name}</option>
            })}
          </select>
        )}
      </div>

      {/* Tipo de Consulta: Avaliação | Sessão */}
      <div className="form-group">
        <label className="form-label">Tipo de Consulta</label>
        <div className="appt-type-toggle">
          <button
            type="button"
            className={`appt-type-btn ${isAvaliacao ? 'appt-type-btn--active' : ''}`}
            onClick={() => set('appointmentType', 'avaliacao')}
          >
            Avaliação
          </button>
          <button
            type="button"
            className={`appt-type-btn ${!isAvaliacao ? 'appt-type-btn--active' : ''}`}
            onClick={() => set('appointmentType', 'sessao')}
          >
            Sessão
          </button>
        </div>
      </div>

      {/* Qtd. de Sessões + Sessão (apenas no modo Sessão) */}
      {!isAvaliacao && (
        <div className="form-row">
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label">Qtd. de Sessões</label>
            <input
              type="number"
              className="form-input"
              placeholder="Ex: 10"
              min="1"
              step="1"
              value={form.totalSessions}
              onChange={e => set('totalSessions', e.target.value)}
            />
          </div>
          {hasTotalSessions && (
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label">Sessão *</label>
              <input
                type="number"
                className="form-input"
                placeholder="Ex: 1"
                min="1"
                step="1"
                value={form.sessionNumber}
                onChange={e => set('sessionNumber', e.target.value)}
              />
            </div>
          )}
        </div>
      )}

      {/* Encontrar Horário — apenas em novo agendamento */}
      {!appointment && (
        <div className="slot-finder-row">
          <button
            type="button"
            className="slot-finder-btn"
            onClick={() => setShowSlots(true)}
          >
            🔍 Encontrar Horário Disponível
          </button>
        </div>
      )}

      {/* Data e Hora */}
      <div className="form-row">
        <div className="form-group" style={{ margin: 0 }}>
          <label className="form-label">Data *</label>
          <input
            type="date"
            className="form-input"
            value={form.date}
            onChange={e => set('date', e.target.value)}
          />
        </div>
        <div className="form-group" style={{ margin: 0 }}>
          <label className="form-label">Horário *</label>
          <input
            type="time"
            className="form-input"
            value={form.time}
            onChange={e => set('time', e.target.value)}
          />
        </div>
      </div>

      {/* Status e Valor */}
      <div className="form-row" style={{ marginTop: '16px' }}>
        <div className="form-group" style={{ margin: 0 }}>
          <label className="form-label">Status</label>
          <select
            className="form-select"
            value={form.status}
            onChange={e => set('status', e.target.value)}
          >
            <option value="scheduled">Agendado</option>
            <option value="completed">Concluído</option>
            <option value="cancelled">Cancelado</option>
          </select>
        </div>
        <div className="form-group" style={{ margin: 0 }}>
          <label className="form-label">Valor (R$)</label>
          <input
            type="number"
            className="form-input"
            placeholder="0,00"
            step="0.01"
            min="0"
            value={form.value}
            onChange={e => set('value', e.target.value)}
          />
        </div>
      </div>

      {/* Pagamento */}
      <div style={{ marginTop: '16px' }}>
        <label className="checkbox-group">
          <input
            type="checkbox"
            checked={form.paid}
            onChange={e => set('paid', e.target.checked)}
          />
          <span style={{ fontSize: '0.9rem', fontWeight: '500', color: 'var(--gray-700)' }}>
            Pagamento recebido
          </span>
        </label>
      </div>

      {/* Observações */}
      <div className="form-group" style={{ marginTop: '16px' }}>
        <label className="form-label">Observações</label>
        <textarea
          className="form-textarea"
          placeholder="Anotações sobre o atendimento..."
          value={form.notes}
          onChange={e => set('notes', e.target.value)}
        />
      </div>
    </Modal>
    {showSlots && (
      <AvailableSlotsModal
        appointments={appointments}
        onSelect={handleSlotSelect}
        onClose={() => setShowSlots(false)}
      />
    )}
    </>
  )
}
