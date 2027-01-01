'use client'
import { useCallback, useEffect, useState } from 'react'
import { DateInputDMY } from '@/components/ui/date-input-dmy'

// Estado REAL en Flow (consultado en vivo) y "Extender acceso hasta…".
type FlowStatus = {
  available: boolean
  has_customer?: boolean
  orbyx_status: string
  flow_status?: number | null
  next_invoice_date?: string | null
  live_count?: number
  unpaid?: Array<{ invoice_id: number; subscription_id: string; amount: number | null; period_start: string | null }>
  card?: 'present' | 'missing' | 'unknown'
  last4?: string | null
}

const FLOW_STATUS_LABEL: Record<number, string> = { 0: 'Inactiva', 1: 'Activa', 2: 'En prueba', 4: 'Cancelada' }

const dmy = (value?: string | null) => {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '—'
}

export default function TenantFlowStatus({
  tenantId,
  authFetch,
  extendedUntil,
  onChanged,
}: {
  tenantId: string
  authFetch: (path: string, init?: RequestInit) => Promise<Response | null>
  extendedUntil?: string | null
  onChanged: () => void
}) {
  const [status, setStatus] = useState<FlowStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [date, setDate] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    setFailed(false)
    setStatus(null)
    try {
      const res = await authFetch(`/admin/tenants/${tenantId}/flow-status`)
      const json = res && res.ok ? await res.json() : null
      if (json) setStatus(json)
      else setFailed(true)
    } catch {
      setFailed(true)
    }
  }, [authFetch, tenantId])

  useEffect(() => { load() }, [load])

  const save = async (until: string | null) => {
    setSaving(true)
    setMessage('')
    try {
      const res = await authFetch(`/admin/tenants/${tenantId}/access-extension`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ until }),
      })
      const json = res ? await res.json() : null
      if (!res?.ok || !json?.ok) throw new Error(json?.error || 'No se pudo guardar')
      setMessage(until ? '✓ Acceso extendido.' : '✓ Extensión quitada.')
      onChanged()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setSaving(false)
    }
  }

  const unavailable = failed || status?.available === false
  const rows: Array<[string, string]> = []
  if (status?.available && status.has_customer) {
    rows.push(
      ['Suscripción guardada', status.flow_status == null ? 'No encontrada' : FLOW_STATUS_LABEL[status.flow_status] ?? `Estado ${status.flow_status}`],
      ['Suscripciones vivas', String(status.live_count ?? 0)],
      ['Próximo cargo', dmy(status.next_invoice_date)],
      ['Tarjeta', status.card === 'present' ? `•••• ${status.last4}` : status.card === 'missing' ? 'Sin tarjeta' : 'No disponible'],
    )
  }

  return (
    <div className="mt-4 border-t border-blue-900/25 pt-3 space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-blue-300/50">Estado real en Flow (en vivo)</p>
          <button onClick={load} className="text-xs text-blue-300 hover:text-blue-200">Actualizar</button>
        </div>
        {unavailable ? (
          <p className="text-sm text-amber-300 mt-1">No disponible</p>
        ) : !status ? (
          <p className="text-sm text-blue-300/40 mt-1">Consultando...</p>
        ) : !status.has_customer ? (
          <p className="text-sm text-white mt-1">Sin cliente en Flow</p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
              {rows.map(([label, value]) => (
                <p key={label} className="text-sm text-white">
                  <span className="text-blue-300/50">{label}: </span>{value}
                </p>
              ))}
            </div>
            {status.unpaid?.length ? (
              <ul className="mt-2 space-y-1">
                {status.unpaid.map((inv) => (
                  <li key={inv.invoice_id} className="text-xs text-rose-300 break-all">
                    Importe impago {inv.invoice_id} (período {dmy(inv.period_start)}) en {inv.subscription_id}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-blue-300/40 mt-2">Sin importes impagos.</p>
            )}
          </>
        )}
      </div>

      <div>
        {extendedUntil ? (
          <p className="text-sm text-amber-300 mb-1">
            Acceso extendido a mano hasta el{' '}
            {new Intl.DateTimeFormat('es-CL', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(extendedUntil))}
          </p>
        ) : null}
        <p className="text-xs text-blue-300/50 mb-1">Extender acceso hasta…</p>
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <DateInputDMY
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="bg-[#0a0f1e] border border-blue-900/30 rounded-lg px-3 py-1.5 text-base md:text-sm text-white focus:outline-none focus:border-blue-500/50"
          />
          <button
            onClick={() => save(date)}
            disabled={saving || !date}
            className="text-sm font-medium text-white bg-blue-600 rounded-lg px-3 py-1.5 disabled:opacity-40 hover:bg-blue-500"
          >
            {saving ? 'Guardando...' : 'Extender'}
          </button>
          {extendedUntil ? (
            <button onClick={() => save(null)} disabled={saving} className="text-sm text-rose-300 border border-rose-900/40 rounded-lg px-3 py-1.5">
              Quitar extensión
            </button>
          ) : null}
        </div>
        {message ? <p className="text-xs text-blue-300/70 mt-1">{message}</p> : null}
        <p className="text-xs text-blue-300/40 mt-1">No cobra ni cambia nada en Flow. Vence solo.</p>
      </div>
    </div>
  )
}
