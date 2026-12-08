import React, { useState } from 'react'
import * as settingsService from '../../services/settingsService'
import * as patientService from '../../services/patientService'
import { useApp } from '../../App'
import ClearDataModal from './ClearDataModal'
import ConvenioModal from './ConvenioModal'

const priceToInput = v => (v > 0 ? v.toString() : '')

// Cada tipo só exibe os convênios presentes em customPrices (chave = id do convênio).
// Convênios antigos que não pertencem a nenhum tipo são vinculados a todos, para poderem ser editados/removidos.
function normalizeTypes(raw, customConvenios = []) {
  const types = (raw || []).map(t =>
    typeof t === 'string'
      ? { name: t, convenioPrice: '', particularPrice: '', customPrices: {} }
      : {
          ...t,
          convenioPrice: priceToInput(t.convenioPrice),
          particularPrice: priceToInput(t.particularPrice),
          customPrices: Object.fromEntries(
            Object.entries(t.customPrices || {}).map(([id, v]) => [id, priceToInput(v)])
          ),
        }
  )
  const orphans = customConvenios.filter(c => !types.some(t => c.id in t.customPrices))
  if (orphans.length === 0) return types
  return types.map(t => ({
    ...t,
    customPrices: { ...t.customPrices, ...Object.fromEntries(orphans.map(c => [c.id, ''])) },
  }))
}

function serializeTypes(types) {
  return types.map(t => ({
    name: t.name,
    convenioPrice:  parseFloat(t.convenioPrice)  || 0,
    particularPrice: parseFloat(t.particularPrice) || 0,
    customPrices: Object.fromEntries(
      Object.entries(t.customPrices || {}).map(([id, v]) => [id, parseFloat(v) || 0])
    ),
  }))
}

function generateConvenioId() {
  return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

export default function SettingsPage() {
  const { refreshSettings, refreshPatients, refreshAppointments, patients, appointments, setPage } = useApp()
  const initial = settingsService.getSettings()

  const [serviceTypes, setServiceTypes] = useState(() => normalizeTypes(initial.serviceTypes, initial.customConvenios))
  const [customConvenios, setCustomConvenios] = useState(() => initial.customConvenios || [])
  const [convenioTypeIndex, setConvenioTypeIndex] = useState(null) // tipo que está recebendo novo convênio
  const [newType, setNewType] = useState('')
  const [typeError, setTypeError] = useState('')
  const [carimboText, setCarimboText] = useState(initial.carimboText || '')
  const [showClearData, setShowClearData] = useState(false)
  const [clearedMsg, setClearedMsg] = useState('')

  function handleDataCleared() {
    setShowClearData(false)
    refreshPatients()
    refreshAppointments()
    refreshSettings()
    setServiceTypes([])
    setCustomConvenios([])
    setCarimboText('')
    setClearedMsg('✓ Todos os dados foram apagados.')
  }

  function handleCarimboBlur() {
    settingsService.saveSettings({ carimboText: carimboText.trim() })
    refreshSettings()
  }

  function persist(types) {
    settingsService.saveSettings({ serviceTypes: serializeTypes(types) })
    refreshSettings()
  }

  function handleAddType() {
    const trimmed = newType.trim()
    if (!trimmed) { setTypeError('Informe um nome para o tipo'); return }
    if (serviceTypes.some(t => t.name === trimmed)) { setTypeError('Esse tipo já existe'); return }
    const updated = [...serviceTypes, { name: trimmed, convenioPrice: '', particularPrice: '', customPrices: {} }]
    setServiceTypes(updated)
    persist(updated)
    setNewType('')
    setTypeError('')
  }

  function handleRemoveType(index) {
    const updated = serviceTypes.filter((_, i) => i !== index)
    setServiceTypes(updated)
    persist(updated)
  }

  function handlePriceChange(index, field, value) {
    setServiceTypes(prev => prev.map((t, i) => i === index ? { ...t, [field]: value } : t))
  }

  function handleCustomPriceChange(index, convenioId, value) {
    setServiceTypes(prev => prev.map((t, i) =>
      i === index ? { ...t, customPrices: { ...t.customPrices, [convenioId]: value } } : t
    ))
  }

  // Cadastra o convênio (ou reaproveita um existente com o mesmo nome) e define o valor do tipo selecionado
  function handleSaveConvenio({ name, value }) {
    const existing = customConvenios.find(c => c.name.toLowerCase() === name.toLowerCase())
    const convenio = existing || { id: generateConvenioId(), name }
    const updatedConvenios = existing ? customConvenios : [...customConvenios, convenio]
    const updatedTypes = serviceTypes.map((t, i) =>
      i === convenioTypeIndex
        ? { ...t, customPrices: { ...t.customPrices, [convenio.id]: value } }
        : t
    )
    setCustomConvenios(updatedConvenios)
    setServiceTypes(updatedTypes)
    settingsService.saveSettings({
      customConvenios: updatedConvenios,
      serviceTypes: serializeTypes(updatedTypes),
    })
    refreshSettings()
    setConvenioTypeIndex(null)
  }

  // Remove o convênio do tipo informado; se nenhum outro tipo o usa, remove o convênio por completo
  function handleRemoveConvenio(convenio, typeIndex) {
    const typeName = serviceTypes[typeIndex].name
    const usedElsewhere = serviceTypes.some((t, i) => i !== typeIndex && convenio.id in (t.customPrices || {}))
    const affected = usedElsewhere ? [] : patients.filter(p => p.convenio === convenio.id)

    let msg = `Remover o convênio "${convenio.name}" do tipo "${typeName}"?`
    if (!usedElsewhere && affected.length > 0) {
      msg += ` Ele não é usado em outros tipos; ${affected.length} paciente(s) ficarão como "Não informado".`
    }
    if (!window.confirm(msg)) return

    affected.forEach(p => patientService.update(p.id, { ...p, convenio: '' }))
    if (affected.length > 0) refreshPatients()

    const updatedConvenios = usedElsewhere ? customConvenios : customConvenios.filter(c => c.id !== convenio.id)
    const updatedTypes = serviceTypes.map((t, i) => {
      if (i !== typeIndex) return t
      const { [convenio.id]: _removed, ...rest } = t.customPrices || {}
      return { ...t, customPrices: rest }
    })
    setCustomConvenios(updatedConvenios)
    setServiceTypes(updatedTypes)
    settingsService.saveSettings({
      customConvenios: updatedConvenios,
      serviceTypes: serializeTypes(updatedTypes),
    })
    refreshSettings()
  }

  function handlePriceBlur() {
    setServiceTypes(prev => {
      persist(prev)
      return prev
    })
  }

  return (
    <div>
      <div className="settings-section">
        <h2 className="settings-title">Tipos de Atendimento</h2>
        <p className="settings-description">
          Defina os tipos e seus valores padrão por convênio. O valor é preenchido automaticamente ao criar um agendamento.
        </p>

        <div className="settings-info">
          As alterações de preço se aplicam apenas a novos agendamentos. Registros anteriores não são afetados.
        </div>

        {serviceTypes.length > 0 && (
          <ul className="service-type-list" style={{ marginTop: '16px' }}>
            {serviceTypes.map((type, index) => (
              <li key={type.name} className="service-type-item service-type-item--with-prices">
                <div className="service-type-header">
                  <span className="service-type-label">{type.name}</span>
                  <button
                    className="service-type-remove"
                    onClick={() => handleRemoveType(index)}
                    title="Remover"
                  >
                    ✕
                  </button>
                </div>
                <div className="service-type-prices">
                  <div>
                    <div className="service-type-price-label">Reembolso (R$)</div>
                    <input
                      type="number"
                      className="form-input"
                      placeholder="0,00"
                      step="0.01"
                      min="0"
                      value={type.convenioPrice}
                      onChange={e => handlePriceChange(index, 'convenioPrice', e.target.value)}
                      onBlur={() => handlePriceBlur(index)}
                    />
                  </div>
                  <div>
                    <div className="service-type-price-label">Particular (R$)</div>
                    <input
                      type="number"
                      className="form-input"
                      placeholder="0,00"
                      step="0.01"
                      min="0"
                      value={type.particularPrice}
                      onChange={e => handlePriceChange(index, 'particularPrice', e.target.value)}
                      onBlur={() => handlePriceBlur(index)}
                    />
                  </div>
                  {customConvenios.filter(c => c.id in (type.customPrices || {})).map(c => (
                    <div key={c.id}>
                      <div className="service-type-price-label service-type-price-label--removable">
                        <span>{c.name} (R$)</span>
                        <button
                          className="service-type-remove"
                          onClick={() => handleRemoveConvenio(c, index)}
                          title={`Remover convênio ${c.name} deste tipo`}
                        >
                          ✕
                        </button>
                      </div>
                      <input
                        type="number"
                        className="form-input"
                        placeholder="0,00"
                        step="0.01"
                        min="0"
                        value={type.customPrices?.[c.id] ?? ''}
                        onChange={e => handleCustomPriceChange(index, c.id, e.target.value)}
                        onBlur={() => handlePriceBlur(index)}
                      />
                    </div>
                  ))}
                </div>
                <button
                  className="btn btn-ghost btn-sm service-type-add-convenio"
                  onClick={() => setConvenioTypeIndex(index)}
                >
                  ＋ Novo convênio
                </button>
              </li>
            ))}
          </ul>
        )}

        {serviceTypes.length === 0 && (
          <p className="text-xs text-muted" style={{ margin: '16px 0 12px' }}>
            Nenhum tipo cadastrado ainda.
          </p>
        )}

        <div className="service-type-add">
          <input
            type="text"
            className="form-input"
            placeholder="Ex: Fisioterapia Pélvica"
            value={newType}
            onChange={e => { setNewType(e.target.value); setTypeError('') }}
            onKeyDown={e => e.key === 'Enter' && handleAddType()}
          />
          <button className="btn btn-primary" onClick={handleAddType}>
            Adicionar
          </button>
        </div>
        {typeError && <div className="alert-error" style={{ marginTop: '8px' }}>{typeError}</div>}
      </div>

      {/* Carimbo do Profissional */}
      <div className="settings-section">
        <h2 className="settings-title">Carimbo do Profissional</h2>
        <p className="settings-description">
          Texto exibido ao final de cada evolução no Relatório de Evolução em PDF (nome, título, registro profissional etc).
        </p>
        <textarea
          className="form-textarea"
          placeholder="Ex: Maria Souza — Fisioterapeuta — CREFITO 12345-F"
          rows={3}
          value={carimboText}
          onChange={e => setCarimboText(e.target.value)}
          onBlur={handleCarimboBlur}
          style={{ marginTop: '8px' }}
        />
      </div>

      {/* Seção de Importação/Exportação */}
      <div className="settings-section">
        <h2 className="settings-title">Importar / Exportar</h2>
        <p className="settings-description">
          Importe agendamentos de uma planilha Excel ou exporte todos os dados do sistema para um arquivo .xlsx.
        </p>
        <button
          className="btn btn-primary btn-full"
          style={{ marginTop: '8px' }}
          onClick={() => setPage('importexport')}
        >
          📊 Gerenciar Planilhas
        </button>
      </div>

      {/* Zona de Perigo */}
      <div className="settings-section settings-section--danger">
        <h2 className="settings-title">Zona de Perigo</h2>
        <p className="settings-description">
          Apaga permanentemente todos os pacientes, agendamentos, evoluções clínicas e configurações deste dispositivo.
          Recomendamos exportar um backup antes.
        </p>
        <button
          className="btn btn-danger btn-full"
          onClick={() => { setShowClearData(true); setClearedMsg('') }}
        >
          🗑️ Limpar Todos os Dados
        </button>
        {clearedMsg && (
          <div className="ie-export-msg ie-export-msg--success">{clearedMsg}</div>
        )}
      </div>

      {convenioTypeIndex !== null && serviceTypes[convenioTypeIndex] && (
        <ConvenioModal
          typeName={serviceTypes[convenioTypeIndex].name}
          customConvenios={customConvenios}
          typeConvenioIds={Object.keys(serviceTypes[convenioTypeIndex].customPrices || {})}
          onSave={handleSaveConvenio}
          onClose={() => setConvenioTypeIndex(null)}
        />
      )}

      {showClearData && (
        <ClearDataModal
          patients={patients}
          appointments={appointments}
          onClose={() => setShowClearData(false)}
          onCleared={handleDataCleared}
        />
      )}
    </div>
  )
}
