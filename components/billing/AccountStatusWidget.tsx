"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { AlertTriangle, Clock, Landmark, Lock, MessageCircle, X, Zap } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { createClient } from "../../lib/supabase/client";
import { BACKEND_URL } from "@/lib/backend-url";
import Select from "@/components/ui/Select";

type UsageCounter = {
  used: number;
  total: number;
  remaining: number;
};

export type AccountStatus = {
  ok: boolean;
  plan_slug: string;
  trial_active: boolean;
  trial_expired: boolean;
  dias_restantes_trial: number | null;
  trial_ends_at: string | null;
  subscription_status: string;
  awaiting_payment: boolean;
  dias_restantes_pago: number | null;
  // Último cobro rechazado; en gracia de 3 días mientras !blocked.
  payment_failed?: boolean;
  // Aviso preventivo: suscripción viva, sin tarjeta y renovación en <= 3 días.
  missing_card_warning?: { days_until_renewal: number; renewal_at: string } | null;
  // Aviso de cobro: gracia (bloqueo próximo) o próximo cobro.
  billing_notice?:
    | { type: "grace"; message: string; button_label: string; grace_until: string }
    | { type: "upcoming_charge"; message: string }
    | null;
  grace_until?: string | null;
  blocked: boolean;
  blocked_reason: "trial_expired" | "payment_overdue" | "paused" | null;
  wa_confirmacion: UsageCounter;
  // Starter sin cobro real todavía (incluye tarjeta inscrita con la
  // suscripción en 'trialing'): el cupo de WhatsApp sigue bloqueado. Lo
  // calcula el backend con el mismo criterio del envío real.
  wa_trial_locked?: boolean;
  wa_confirmation_enabled: boolean;
  wa_reminder_enabled: boolean;
  wa_reminder_hours_before: number;
  deposit_required: boolean;
  deposit_bank_name: string;
  deposit_account_type: string;
  deposit_account_number: string;
  deposit_holder_rut: string;
  deposit_holder_name: string;
  dashboard_welcome_seen: boolean;
};

const DEPOSIT_ACCOUNT_TYPES = ["Cuenta Corriente", "Cuenta Vista", "Cuenta de Ahorro"];

export function useAccountStatus(tenantId: string) {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    let cancelled = false;

    async function load() {
      try {
        const res = await apiFetch(
          `${BACKEND_URL}/billing/account-status?tenant_id=${tenantId}`
        );
        const data = await res.json();
        if (!cancelled && res.ok) setStatus(data);
      } catch {
        // si falla, no bloqueamos la UI por esto — el backend igual
        // aplica cualquier enforcement real que exista en otros lados
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [tenantId]);

  return { status, loaded };
}

// Umbrales de alerta de cupo: <80% normal, 80%-99% advertencia, 100%+ agotado.
function getUsageAlertState(usage: UsageCounter): "ok" | "warning" | "critical" {
  if (usage.total <= 0) return "ok"; // sin cupo incluido en el plan, no aplica alerta
  if (usage.used >= usage.total) return "critical";
  if (usage.used / usage.total >= 0.8) return "warning";
  return "ok";
}

function UsagePill({
  icon: Icon,
  label,
  usage,
  textMuted,
  textMain,
  borderColor,
  bg,
  pulse,
}: {
  icon: typeof MessageCircle;
  label: string;
  usage: UsageCounter;
  textMuted: string;
  textMain: string;
  borderColor: string;
  bg: string;
  pulse?: boolean;
}) {
  const isUnlimitedOrOff = usage.total <= 0;
  const alertState = getUsageAlertState(usage);

  const alertColors: Record<"ok" | "warning" | "critical", { border: string; bg: string; text: string }> = {
    ok: { border: borderColor, bg, text: textMain },
    warning: { border: "rgba(245,158,11,0.5)", bg: "rgba(245,158,11,0.12)", text: "rgb(217,119,6)" },
    critical: { border: "rgba(244,63,94,0.5)", bg: "rgba(244,63,94,0.12)", text: "rgb(225,29,72)" },
  };
  const colors = alertColors[alertState];

  return (
    <div
      className="flex items-center gap-2 rounded-xl border px-3 py-2 transition-shadow duration-500"
      style={{
        borderColor: colors.border,
        background: colors.bg,
        boxShadow: pulse ? "0 0 0 3px rgba(37,99,235,0.4)" : "0 0 0 0px transparent",
      }}
    >
      <Icon size={15} style={{ color: alertState === "ok" ? textMuted : colors.text }} />
      <div className="min-w-0">
        <p className="text-[11px]" style={{ color: textMuted }}>
          {label}
        </p>
        <p className="text-sm font-semibold" style={{ color: colors.text }}>
          {isUnlimitedOrOff ? "No incluido" : `${usage.used} / ${usage.total}`}
        </p>
        {alertState === "warning" ? (
          <p className="text-[10px] font-medium" style={{ color: colors.text }}>
            Cerca del límite
          </p>
        ) : alertState === "critical" ? (
          <p className="text-[10px] font-medium" style={{ color: colors.text }}>
            Cupo agotado este mes
          </p>
        ) : null}
      </div>
    </div>
  );
}

// `locked`: mismo criterio visual de "bloqueado" que ya usan otros
// candados del dashboard (botón "Invitar" gated a Business+ en
// customers/page.tsx -- deshabilitado, opacidad reducida, ícono de
// candado) aplicado acá para el trial de Starter sin suscripción activa.
// A diferencia de `disabled` (que solo evita el click), `locked` también
// ignora el valor guardado de `checked` para la posición/color del
// switch -- el ajuste real puede seguir en true en la base de datos (el
// dueño lo dejó configurado para cuando empiece a pagar), pero mientras
// está bloqueado no debe leerse como "ya está operativo".
function MiniToggle({
  checked,
  onChange,
  disabled,
  locked,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  locked?: boolean;
  label: string;
}) {
  const visuallyOn = checked && !locked;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={locked ? `${label} — se activará cuando comience tu cobro automático o compres el add-on` : label}
      title={locked ? "Se activará cuando comience tu cobro automático o compres el add-on ahora" : undefined}
      onClick={onChange}
      disabled={disabled || locked}
      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:cursor-not-allowed"
      style={{ background: visuallyOn ? "rgb(37 99 235)" : "var(--border-color)", opacity: locked ? 0.55 : disabled ? 0.6 : 1 }}
    >
      <span
        className="inline-block h-4 w-4 transform rounded-full bg-white transition"
        style={{ transform: visuallyOn ? "translateX(22px)" : "translateX(4px)" }}
      />
    </button>
  );
}

export function AccountStatusWidget({
  tenantId,
  slug,
  isNocturno,
  isOwnerOrAdmin,
  status: statusProp,
  triggerClassName,
  neutralTriggerStyle,
}: {
  tenantId: string;
  slug: string;
  isNocturno: boolean;
  isOwnerOrAdmin: boolean;
  // Estado ya cargado por el layout (useAccountStatus en dashboard/[slug]/
  // layout.tsx). Cuando se pasa, el widget NO vuelve a pedir
  // /billing/account-status: antes cada montaje hacía su propio fetch y el
  // botón quedaba invisible (return null) hasta que respondía el backend --
  // en el sidebar mobile, que se monta recién al abrirlo, eso era la demora
  // visible al abrir el menú (2026-09-29).
  status?: AccountStatus | null;
  // Botón de ícono (sin texto) en la fila de íconos del header: el layout
  // pasa las mismas clases/estilo que copiar link, QR, tema y notificaciones.
  triggerClassName?: string;
  neutralTriggerStyle?: CSSProperties;
}) {
  const { status: fetchedStatus } = useAccountStatus(statusProp === undefined ? tenantId : "");
  const status = statusProp === undefined ? fetchedStatus : statusProp;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // En mobile el trigger puede caer en cualquier x del header (wrap variable),
  // así que anclar el panel a right-0 del propio botón lo empuja fuera de
  // pantalla por la izquierda. Por eso en mobile el panel es `fixed` con
  // left/right fijos al viewport (nunca se corta) y el top se mide en vivo
  // contra el botón real; en desktop se mantiene el comportamiento original
  // (absolute, anclado al botón).
  const [mobileTop, setMobileTop] = useState<number | null>(null);

  // "cuenta" se eliminó como pestaña (Parte C, auditoría 2026-09-20) --
  // su único contenido (el pill de uso de WA confirmación) se movió
  // dentro de "notificaciones".
  const [activeAccountTab, setActiveAccountTab] = useState<"notificaciones" | "deposito">(
    "notificaciones"
  );

  const [waConfirmEnabled, setWaConfirmEnabled] = useState(false);
  const [waReminderEnabled, setWaReminderEnabled] = useState(false);
  const [waReminderHours, setWaReminderHours] = useState(1);
  const [savingField, setSavingField] = useState<string | null>(null);
  const [notifError, setNotifError] = useState("");
  const [synced, setSynced] = useState(false);

  const [depositRequired, setDepositRequired] = useState(false);
  const [depositBankName, setDepositBankName] = useState("");
  const [depositAccountType, setDepositAccountType] = useState("");
  const [depositAccountNumber, setDepositAccountNumber] = useState("");
  const [depositHolderRut, setDepositHolderRut] = useState("");
  const [depositHolderName, setDepositHolderName] = useState("");
  const [savingDepositField, setSavingDepositField] = useState<string | null>(null);
  const [depositError, setDepositError] = useState("");
  // Ficha de datos bancarios: mismo patrón ver/editar que "Editar cliente" en
  // dashboard/[slug]/customers/[id]/page.tsx (editingCustomer/editCustomerForm)
  // — modo lectura con botón "Editar" cuando los 5 campos están completos,
  // formulario editable si no. El snapshot se toma al entrar a editar (no se
  // usa `status.*`, que puede quedar desactualizado tras un guardado previo
  // en la misma sesión) para que "Cancelar" revierta al último valor
  // guardado, no al valor cargado al abrir la página.
  const [editingDepositBankFields, setEditingDepositBankFields] = useState(false);
  const [depositBankSnapshot, setDepositBankSnapshot] = useState({
    bank_name: "",
    account_type: "",
    account_number: "",
    holder_rut: "",
    holder_name: "",
  });

  const [depositServices, setDepositServices] = useState<
    { id: string; name: string; requires_deposit: boolean; deposit_amount: string }[]
  >([]);
  const [depositServicesLoading, setDepositServicesLoading] = useState(false);
  const [depositServicesLoaded, setDepositServicesLoaded] = useState(false);
  const [depositServicesError, setDepositServicesError] = useState("");
  const [savingDepositServiceId, setSavingDepositServiceId] = useState<string | null>(null);

  // Valores "en vivo" recibidos por Realtime — sobreescriben el `used` que
  // vino del fetch inicial (status.wa_confirmacion.used) sin tener que
  // tocar useAccountStatus. pulseField dispara el destello visual breve en
  // la pill correspondiente. El tipo conserva "ia_wa" en la unión aunque
  // ya no se muestre pill para eso (ver liveIaWa, retirado) — no hace
  // daño dejarlo, y tocarlo excede el alcance de este hotfix.
  const [liveUsage, setLiveUsage] = useState<Partial<Record<"wa_confirmacion" | "ia_wa", number>>>({});
  const [pulseField, setPulseField] = useState<"wa_confirmacion" | "ia_wa" | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    if (typeof window === "undefined" || window.innerWidth >= 640) {
      setMobileTop(null);
      return;
    }
    if (triggerRef.current) {
      setMobileTop(triggerRef.current.getBoundingClientRect().bottom + 8);
    }
  }, [open]);

  useEffect(() => {
    if (!status || synced) return;
    setWaConfirmEnabled(status.wa_confirmation_enabled);
    setWaReminderEnabled(status.wa_reminder_enabled);
    setWaReminderHours(status.wa_reminder_hours_before);
    setDepositRequired(status.deposit_required);
    setDepositBankName(status.deposit_bank_name);
    setDepositAccountType(status.deposit_account_type);
    setDepositAccountNumber(status.deposit_account_number);
    setDepositHolderRut(status.deposit_holder_rut);
    setDepositHolderName(status.deposit_holder_name);
    setSynced(true);
  }, [status, synced]);

  // Realtime: solo mientras el dropdown está abierto (se desuscribe al
  // cerrar, para no dejar conexiones abiertas de más). Filtra por
  // tenant_id server-side (Postgres RLS en tenant_monthly_usage, no solo
  // el filtro del cliente — ver migración 2026-08-02-tenant-monthly-usage-rls.sql).
  useEffect(() => {
    if (!open || !tenantId) return;

    const supabase = createClient();
    const currentPeriod = new Date().toISOString().slice(0, 7);

    function applyChange(row: Record<string, unknown> | null) {
      if (!row) return;
      const resource = row.resource;
      if (resource !== "wa_confirmacion" && resource !== "ia_wa") return;
      if (row.period !== currentPeriod) return;

      setLiveUsage((prev) => ({ ...prev, [resource]: Number(row.used) || 0 }));
      setPulseField(resource);
      setTimeout(() => {
        setPulseField((current) => (current === resource ? null : current));
      }, 900);
    }

    const channel = supabase
      .channel(`tenant-monthly-usage-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "tenant_monthly_usage",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload) => applyChange((payload.new as Record<string, unknown>) || null)
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [open, tenantId]);

  // Lista de servicios para el checklist "requiere depósito" — solo se carga
  // una vez que el tab de depósito está abierto y el interruptor maestro
  // está activo (no tiene sentido antes). Se limita a la sucursal activa
  // del dashboard (misma convención que el resto del panel:
  // orbyx_active_branch_${slug}), ya que los servicios son por sucursal.
  useEffect(() => {
    if (!open || activeAccountTab !== "deposito" || !depositRequired || depositServicesLoaded) {
      return;
    }

    async function loadDepositServices() {
      setDepositServicesLoading(true);
      setDepositServicesError("");
      try {
        const activeBranchId =
          typeof window !== "undefined"
            ? window.localStorage.getItem(`orbyx_active_branch_${slug}`) || ""
            : "";

        const params = new URLSearchParams({ tenant_id: tenantId, active: "true" });
        if (activeBranchId) params.set("branch_id", activeBranchId);

        const res = await apiFetch(`${BACKEND_URL}/services?${params.toString()}`);
        const data = await res.json();

        if (!res.ok) throw new Error(data?.error || "No se pudo cargar");

        setDepositServices(
          (data.services || []).map(
            (s: { id: string; name: string; requires_deposit?: boolean; deposit_amount?: number | null }) => ({
              id: s.id,
              name: s.name,
              requires_deposit: Boolean(s.requires_deposit),
              deposit_amount: s.deposit_amount != null ? String(s.deposit_amount) : "",
            })
          )
        );
        setDepositServicesLoaded(true);
      } catch {
        setDepositServicesError("No se pudieron cargar los servicios.");
      } finally {
        setDepositServicesLoading(false);
      }
    }

    loadDepositServices();
  }, [open, activeAccountTab, depositRequired, depositServicesLoaded, tenantId, slug]);

  type DepositServiceRow = {
    id: string;
    name: string;
    requires_deposit: boolean;
    deposit_amount: string;
  };

  // Guarda requires_deposit + deposit_amount juntos en un solo PATCH — el
  // backend (server.js, PATCH /services/:id) exige que si requires_deposit
  // queda en true, deposit_amount venga y sea > 0, así que ambos campos
  // viajan siempre coordinados.
  async function saveServiceDeposit(
    serviceId: string,
    requiresDeposit: boolean,
    depositAmount: string,
    revert: () => void
  ) {
    setDepositServicesError("");
    setSavingDepositServiceId(serviceId);
    try {
      const res = await apiFetch(`${BACKEND_URL}/services/${serviceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenant_id: tenantId,
          requires_deposit: requiresDeposit,
          ...(requiresDeposit ? { deposit_amount: Number(depositAmount) } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "No se pudo guardar");
    } catch (err) {
      revert();
      setDepositServicesError(
        err instanceof Error ? err.message : "No se pudo guardar el cambio de un servicio. Intenta de nuevo."
      );
    } finally {
      setSavingDepositServiceId(null);
    }
  }

  function toggleServiceRequiresDeposit(service: DepositServiceRow) {
    const next = !service.requires_deposit;
    setDepositServicesError("");
    setDepositServices((prev) =>
      prev.map((s) => (s.id === service.id ? { ...s, requires_deposit: next } : s))
    );

    if (!next) {
      // Desmarcar no exige monto — se guarda de inmediato, igual que antes.
      // deposit_amount no se toca (no se limpia), mismo criterio que el resto
      // de los campos de depósito en este componente.
      saveServiceDeposit(service.id, false, service.deposit_amount, () =>
        setDepositServices((prev) =>
          prev.map((s) => (s.id === service.id ? { ...s, requires_deposit: true } : s))
        )
      );
      return;
    }

    if (Number(service.deposit_amount) > 0) {
      // Ya tenía un monto válido guardado de antes (ej. se desmarcó y se
      // volvió a marcar en la misma sesión) — no hace falta pedirlo de nuevo.
      saveServiceDeposit(service.id, true, service.deposit_amount, () =>
        setDepositServices((prev) =>
          prev.map((s) => (s.id === service.id ? { ...s, requires_deposit: false } : s))
        )
      );
    }
    // Si no hay monto válido todavía, no se guarda aún — el input de monto
    // que aparece debajo dispara el guardado combinado en su onBlur
    // (commitDepositServiceAmount).
  }

  function updateDepositServiceAmountDraft(serviceId: string, value: string) {
    setDepositServices((prev) =>
      prev.map((s) => (s.id === serviceId ? { ...s, deposit_amount: value } : s))
    );
  }

  function commitDepositServiceAmount(service: DepositServiceRow) {
    if (!service.requires_deposit) return;
    if (!(Number(service.deposit_amount) > 0)) return;
    saveServiceDeposit(service.id, true, service.deposit_amount, () => {});
  }

  async function saveWhatsAppSetting(
    field: "wa_confirmation_enabled" | "wa_reminder_enabled" | "wa_reminder_hours_before",
    value: boolean | number
  ) {
    setNotifError("");
    setSavingField(field);
    try {
      const res = await apiFetch(`${BACKEND_URL}/tenants/${tenantId}/whatsapp-settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      if (!res.ok) throw new Error("No se pudo guardar");
    } catch {
      setNotifError("No se pudo guardar el cambio. Intenta de nuevo.");
      // revierte el valor local al estado que ya sabíamos que estaba guardado
      if (field === "wa_confirmation_enabled") setWaConfirmEnabled(!value);
      if (field === "wa_reminder_enabled") setWaReminderEnabled(!value);
      if (field === "wa_reminder_hours_before" && status) setWaReminderHours(status.wa_reminder_hours_before);
    } finally {
      setSavingField(null);
    }
  }

  const depositFieldsComplete = Boolean(
    depositBankName.trim() &&
      depositAccountType.trim() &&
      depositAccountNumber.trim() &&
      depositHolderRut.trim() &&
      depositHolderName.trim()
  );

  async function saveDepositSetting(
    field:
      | "deposit_required"
      | "deposit_bank_name"
      | "deposit_account_type"
      | "deposit_account_number"
      | "deposit_holder_rut"
      | "deposit_holder_name",
    value: boolean | string,
    revert: () => void
  ) {
    setDepositError("");
    setSavingDepositField(field);
    try {
      const res = await apiFetch(`${BACKEND_URL}/tenants/${tenantId}/deposit-settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      if (!res.ok) throw new Error("No se pudo guardar");
    } catch {
      setDepositError("No se pudo guardar el cambio. Intenta de nuevo.");
      revert();
    } finally {
      setSavingDepositField(null);
    }
  }

  function startEditingDepositBankFields() {
    setDepositBankSnapshot({
      bank_name: depositBankName,
      account_type: depositAccountType,
      account_number: depositAccountNumber,
      holder_rut: depositHolderRut,
      holder_name: depositHolderName,
    });
    setDepositError("");
    setEditingDepositBankFields(true);
  }

  function cancelEditingDepositBankFields() {
    setDepositBankName(depositBankSnapshot.bank_name);
    setDepositAccountType(depositBankSnapshot.account_type);
    setDepositAccountNumber(depositBankSnapshot.account_number);
    setDepositHolderRut(depositBankSnapshot.holder_rut);
    setDepositHolderName(depositBankSnapshot.holder_name);
    setDepositError("");
    setEditingDepositBankFields(false);
  }

  // Guarda los 5 campos juntos en un solo PATCH (antes se guardaba cada uno
  // por separado onBlur/onChange) y actualiza el estado local con la
  // respuesta real del backend antes de volver a modo lectura — no basta con
  // ocultar el formulario, porque si se hiciera solo eso la vista de lectura
  // mostraría lo que el usuario escribió, no lo que efectivamente quedó
  // guardado si el backend normalizó algo (ej. trim). Mecanismo de guardado
  // (PATCH /tenants/:id/deposit-settings) y validación de los 5 campos sin
  // cambios — solo cambia que ahora se mandan juntos en vez de uno a uno.
  async function handleSaveDepositBankFields() {
    setDepositError("");
    setSavingDepositField("bank_fields");
    try {
      const res = await apiFetch(`${BACKEND_URL}/tenants/${tenantId}/deposit-settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deposit_bank_name: depositBankName,
          deposit_account_type: depositAccountType,
          deposit_account_number: depositAccountNumber,
          deposit_holder_rut: depositHolderRut,
          deposit_holder_name: depositHolderName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "No se pudo guardar");

      setDepositBankName(data.deposit_bank_name ?? "");
      setDepositAccountType(data.deposit_account_type ?? "");
      setDepositAccountNumber(data.deposit_account_number ?? "");
      setDepositHolderRut(data.deposit_holder_rut ?? "");
      setDepositHolderName(data.deposit_holder_name ?? "");
      setEditingDepositBankFields(false);
    } catch (err) {
      setDepositError(
        err instanceof Error ? err.message : "No se pudo guardar los datos bancarios. Intenta de nuevo."
      );
    } finally {
      setSavingDepositField(null);
    }
  }

  if (!status) return null;

  const liveWaConfirmacion: UsageCounter = {
    ...status.wa_confirmacion,
    used: liveUsage.wa_confirmacion ?? status.wa_confirmacion.used,
    remaining: Math.max(0, status.wa_confirmacion.total - (liveUsage.wa_confirmacion ?? status.wa_confirmacion.used)),
  };
  // IA WhatsApp fue retirado del backend (ver CLAUDE.md, Sesión 2) — ya no
  // viene en /billing/account-status, así que se dejó de calcular y de
  // mostrar el pill correspondiente más abajo.

  const textMuted = "var(--text-muted)";
  const textMain = "var(--text-main)";
  const borderColor = isNocturno ? "rgba(56,189,248,0.20)" : "rgba(59,130,246,0.18)";
  const softBg = isNocturno ? "rgba(15,23,42,0.72)" : "rgba(220,232,255,0.72)";
  const dropdownBg = isNocturno ? "rgb(15,23,42)" : "rgb(236,244,255)";

  // Starter en trial (o vencido sin pagar): WhatsApp de confirmación/
  // recordatorio y Email de campañas arrancan en cupo 0 hasta que empieza
  // a pagar (ver checkMonthlyUsage/isStarterTenantInTrial en server.js) --
  // este aviso explica por qué, con salida directa a pagar o comprar
  // saldo ahora (Parte D.2/F.3, auditoría 2026-09-20).
  // wa_trial_locked (backend) también cubre 'trialing': tarjeta inscrita
  // pero sin cobro real todavía. El fallback es solo para un backend viejo.
  const isStarterInTrial =
    status.plan_slug === "starter" &&
    (status.wa_trial_locked ?? (status.trial_active || status.awaiting_payment));
  // Los toggles de WhatsApp se desbloquean con la sola condición de tener
  // saldo del add-on de WhatsApp, sea de cobro automático o de pago único:
  // durante el trial el cupo del plan es 0, así que total = saldo del
  // add-on (tenant_addons.balance, el mismo que descuenta checkMonthlyUsage
  // al enviar). Sin saldo, quedan bloqueados como antes.
  const waTogglesLocked = isStarterInTrial && liveWaConfirmacion.total <= 0;

  // isStarterInTrial: un Starter con tarjeta inscrita ('trialing') sin cobro
  // real tiene cupo 0 pero NO debe perder el panel -- tiene que seguir viendo
  // los toggles (bloqueados, con candado), el contador y "Depósito previo".
  // Sin esto caía en el return null de abajo y el widget entero desaparecía.
  const urgent =
    status.blocked || status.trial_active || status.awaiting_payment || isStarterInTrial;
  if (!urgent && status.wa_confirmacion.total <= 0) {
    // Nada relevante que mostrar (plan sin estos add-ons y sin trial/pago pendiente).
    return null;
  }

  // "Mi cuenta" -> "Activaciones" (Parte C, auditoría 2026-09-20): mismo
  // popup y comportamiento, solo el nombre visible -- se busca que se
  // sienta como acceso rápido para activar/desactivar WhatsApp y
  // notificaciones, no como una sección de "mi cuenta" genérica. Los
  // estados urgentes (bloqueada/trial/pago pendiente) siguen mostrando su
  // propio texto específico, más útil que el nombre genérico en esos casos.
  let pillLabel = "Activaciones";
  let pillTone: "danger" | "warning" | "info" | "neutral" = "neutral";

  if (status.blocked) {
    pillLabel = "Cuenta bloqueada";
    pillTone = "danger";
  } else if (status.trial_active) {
    pillLabel = `Trial: ${status.dias_restantes_trial} día${status.dias_restantes_trial === 1 ? "" : "s"}`;
    pillTone = "info";
  } else if (status.awaiting_payment) {
    pillLabel = status.payment_failed
      ? `Pago rechazado: ${status.dias_restantes_pago} día${status.dias_restantes_pago === 1 ? "" : "s"}`
      : `Pago pendiente: ${status.dias_restantes_pago} día${status.dias_restantes_pago === 1 ? "" : "s"}`;
    pillTone = "warning";
  }

  const toneColors: Record<string, { border: string; bg: string; text: string }> = {
    danger: { border: "rgba(244,63,94,0.5)", bg: "rgba(244,63,94,0.14)", text: "rgb(251,113,133)" },
    warning: { border: "rgba(245,158,11,0.5)", bg: "rgba(245,158,11,0.14)", text: "rgb(252,211,77)" },
    info: { border: "rgba(37,99,235,0.5)", bg: "rgba(37,99,235,0.14)", text: "rgb(147,197,253)" },
    neutral: { border: borderColor, bg: softBg, text: textMain },
  };
  const tone = toneColors[pillTone];

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={pillLabel}
        title={pillLabel}
        className={
          triggerClassName ||
          "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition sm:h-11 sm:w-11"
        }
        style={
          pillTone === "neutral" && neutralTriggerStyle
            ? neutralTriggerStyle
            : { borderColor: tone.border, background: tone.bg, color: tone.text }
        }
      >
        {pillTone === "danger" || pillTone === "warning" ? (
          <AlertTriangle size={16} />
        ) : pillTone === "info" ? (
          <Clock size={16} />
        ) : (
          <Zap size={16} />
        )}
      </button>

      {open ? (
        <div
          className="fixed left-4 right-4 top-24 z-50 max-h-[80vh] overflow-y-auto rounded-2xl border p-4 sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-80"
          style={{
            top: mobileTop !== null ? `${mobileTop}px` : undefined,
            background: dropdownBg,
            borderColor,
            boxShadow: "0 12px 40px -8px rgba(0,0,0,0.28), 0 4px 16px -4px rgba(0,0,0,0.18)",
          }}
        >
          <div className="mb-3 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-[0.16em]" style={{ color: textMuted }}>
              Activaciones
            </p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" style={{ color: textMuted }}>
              <X size={16} />
            </button>
          </div>

          {status.blocked ? (
            <div className="mb-3 rounded-xl border p-3 text-sm" style={{ borderColor: tone.border, background: tone.bg, color: tone.text }}>
              {status.blocked_reason === "trial_expired"
                ? "Tu trial gratuito terminó. Inscribe una tarjeta para reactivar tu cuenta."
                : "Tu suscripción no tiene un cobro válido. Inscribe una tarjeta para no perder acceso."}
            </div>
          ) : status.trial_active ? (
            <div className="mb-3 rounded-xl border p-3 text-sm" style={{ borderColor: tone.border, background: tone.bg, color: tone.text }}>
              Te quedan {status.dias_restantes_trial} día{status.dias_restantes_trial === 1 ? "" : "s"} de trial gratis. Inscribe una tarjeta cuando quieras para no perder acceso al terminar.
            </div>
          ) : status.awaiting_payment ? (
            <div className="mb-3 rounded-xl border p-3 text-sm" style={{ borderColor: tone.border, background: tone.bg, color: tone.text }}>
              {status.payment_failed
                ? `No pudimos cobrar tu último pago. Tienes ${status.dias_restantes_pago} día${status.dias_restantes_pago === 1 ? "" : "s"} para actualizar tu tarjeta en Suscripción antes de que tu cuenta se limite.`
                : `Faltan ${status.dias_restantes_pago} día${status.dias_restantes_pago === 1 ? "" : "s"} para que tu cuenta se limite por falta de un método de pago activo.`}
            </div>
          ) : null}

          {/* Cuenta bloqueada (sin suscripción activa): estas pestañas son
              ajustes operativos de un negocio que no puede operar hasta
              reactivarse -- no tiene sentido exponerlas (ni sus datos,
              como los toggles de WhatsApp o los datos bancarios de
              depósito) mientras la cuenta está bloqueada. Solo queda el
              mensaje de bloqueo de arriba y el link a Suscripción de
              abajo. */}
          {!status.blocked && isOwnerOrAdmin ? (
            <div className="mb-3 flex gap-1 rounded-xl border p-1" style={{ borderColor, background: softBg }}>
              {(
                [
                  { key: "notificaciones", label: "Notificaciones", icon: MessageCircle, color: "rgb(16,185,129)" },
                  { key: "deposito", label: "Depósito previo", icon: Landmark, color: "rgb(99,102,241)" },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const isActive = activeAccountTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setActiveAccountTab(t.key)}
                    className="flex flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-center transition"
                    style={{
                      background: isActive ? t.color : "transparent",
                      color: isActive ? "#fff" : textMuted,
                    }}
                  >
                    <Icon size={14} />
                    <span className="text-[10px] font-semibold leading-tight">{t.label}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Cuenta de equipo (no owner/admin): no ve pestañas (arriba,
              gated a isOwnerOrAdmin), así que ve este pill directo, sin
              contenedor de tabs. */}
          {!status.blocked && !isOwnerOrAdmin ? (
            <div className="grid grid-cols-1 gap-2">
              <UsagePill
                icon={MessageCircle}
                label="WA confirmación"
                usage={liveWaConfirmacion}
                textMuted={textMuted}
                textMain={textMain}
                borderColor={borderColor}
                bg={softBg}
                pulse={pulseField === "wa_confirmacion"}
              />
            </div>
          ) : null}

          {!status.blocked && isOwnerOrAdmin && activeAccountTab === "notificaciones" ? (
            <div>
              {waTogglesLocked ? (
                <Link
                  href={`/dashboard/${slug}/billing#billing-flow-action`}
                  onClick={() => setOpen(false)}
                  className="mb-2.5 flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs transition hover:opacity-90"
                  style={{ borderColor: "rgba(37,99,235,0.4)", background: "rgba(37,99,235,0.12)", color: textMain }}
                >
                  <span
                    className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
                    style={{ background: "rgba(37,99,235,0.18)", color: "rgb(37,99,235)" }}
                  >
                    <Lock size={12} />
                  </span>
                  <span>
                    <span className="font-semibold" style={{ color: "rgb(37,99,235)" }}>
                      Aún no activo.
                    </span>{" "}
                    {status.subscription_status === "trialing"
                      ? "Se activará cuando comience tu cobro automático. Los 100 mensajes de WhatsApp incluidos en tu plan Starter empiezan a correr desde ese cobro (o antes, si usas «Pagar ahora» en Facturación). Mientras tanto, puedes comprar el add-on de WhatsApp para usarlo de inmediato."
                      : "Los 100 mensajes de WhatsApp incluidos en tu plan Starter empiezan a correr desde el mes en que comienzas a pagar la suscripción. Mientras estás en la prueba gratuita, puedes comprar el add-on de WhatsApp para usarlo de inmediato, sin esperar."}
                  </span>
                </Link>
              ) : null}
              <div className="overflow-hidden rounded-xl" style={{ background: softBg }}>
                <div className="flex items-center justify-between gap-3 px-3 py-2.5" style={{ opacity: waTogglesLocked ? 0.65 : 1 }}>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium" style={{ color: textMain }}>
                      Confirmación al agendar
                      {waTogglesLocked ? <Lock size={11} style={{ color: textMuted }} /> : null}
                    </p>
                    <p className="text-[11px]" style={{ color: textMuted }}>
                      Envía un WhatsApp apenas se crea la cita
                    </p>
                  </div>
                  <MiniToggle
                    checked={waConfirmEnabled}
                    disabled={savingField === "wa_confirmation_enabled"}
                    locked={waTogglesLocked}
                    label="Confirmación por WhatsApp al agendar"
                    onChange={() => {
                      const next = !waConfirmEnabled;
                      setWaConfirmEnabled(next);
                      saveWhatsAppSetting("wa_confirmation_enabled", next);
                    }}
                  />
                </div>

                <div className="h-px" style={{ background: borderColor }} />

                <div className="flex items-center justify-between gap-3 px-3 py-2.5" style={{ opacity: waTogglesLocked ? 0.65 : 1 }}>
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-medium" style={{ color: textMain }}>
                      Recordatorio antes de la cita
                      {waTogglesLocked ? <Lock size={11} style={{ color: textMuted }} /> : null}
                    </p>
                    <p className="text-[11px]" style={{ color: textMuted }}>
                      Envía un WhatsApp antes de que llegue el cliente
                    </p>
                  </div>
                  <MiniToggle
                    checked={waReminderEnabled}
                    disabled={savingField === "wa_reminder_enabled"}
                    locked={waTogglesLocked}
                    label="Recordatorio por WhatsApp antes de la cita"
                    onChange={() => {
                      const next = !waReminderEnabled;
                      setWaReminderEnabled(next);
                      saveWhatsAppSetting("wa_reminder_enabled", next);
                    }}
                  />
                </div>

                {waReminderEnabled && !isStarterInTrial ? (
                  <div className="flex items-center justify-between gap-3 px-3 pb-2.5 pt-0.5">
                    <p className="text-[11px]" style={{ color: textMuted }}>
                      Enviar
                    </p>
                    <div className="flex gap-1.5">
                      {[1, 2].map((hours) => (
                        <button
                          key={hours}
                          type="button"
                          disabled={savingField === "wa_reminder_hours_before"}
                          onClick={() => {
                            setWaReminderHours(hours);
                            saveWhatsAppSetting("wa_reminder_hours_before", hours);
                          }}
                          className="rounded-lg border px-2.5 py-1 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60"
                          style={{
                            borderColor: waReminderHours === hours ? "rgb(37,99,235)" : borderColor,
                            background: waReminderHours === hours ? "rgba(37,99,235,0.14)" : "transparent",
                            color: waReminderHours === hours ? "rgb(37,99,235)" : textMuted,
                          }}
                        >
                          {hours} hora{hours === 1 ? "" : "s"} antes
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {notifError ? (
                <p className="mt-1.5 text-xs" style={{ color: "rgb(244,63,94)" }}>
                  {notifError}
                </p>
              ) : null}

              {/* Antes vivía en la pestaña "Cuenta" (eliminada, Parte C
                  auditoría 2026-09-20) -- único contenido de esa pestaña,
                  movido acá en vez de perderse. */}
              <div className="mt-2.5 grid grid-cols-1 gap-2">
                <UsagePill
                  icon={MessageCircle}
                  label="WA confirmación"
                  usage={liveWaConfirmacion}
                  textMuted={textMuted}
                  textMain={textMain}
                  borderColor={borderColor}
                  bg={softBg}
                  pulse={pulseField === "wa_confirmacion"}
                />
              </div>
            </div>
          ) : null}

          {!status.blocked && isOwnerOrAdmin && activeAccountTab === "deposito" ? (
            <div>
              <div className="overflow-hidden rounded-xl" style={{ background: softBg }}>
                <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium" style={{ color: textMain }}>
                      Depósito requerido para confirmar
                    </p>
                    <p className="text-[11px]" style={{ color: textMuted }}>
                      El cliente sube un comprobante antes de que la hora quede en firme
                    </p>
                  </div>
                  <MiniToggle
                    checked={depositRequired}
                    disabled={savingDepositField === "deposit_required"}
                    label="Depósito requerido para confirmar"
                    onChange={() => {
                      const next = !depositRequired;
                      setDepositRequired(next);
                      saveDepositSetting("deposit_required", next, () => setDepositRequired(!next));
                    }}
                  />
                </div>

                {depositRequired ? (
                  <div className="space-y-2 px-3 pb-3 pt-1">
                    {depositFieldsComplete && !editingDepositBankFields ? (
                      <div
                        className="space-y-1 rounded-lg border p-2.5 text-xs"
                        style={{ borderColor, color: textMain }}
                      >
                        <p>
                          <span className="font-semibold">Banco:</span> {depositBankName}
                        </p>
                        <p>
                          <span className="font-semibold">Tipo de cuenta:</span> {depositAccountType}
                        </p>
                        <p>
                          <span className="font-semibold">N° de cuenta:</span> {depositAccountNumber}
                        </p>
                        <p>
                          <span className="font-semibold">RUT titular:</span> {depositHolderRut}
                        </p>
                        <p>
                          <span className="font-semibold">Nombre titular:</span> {depositHolderName}
                        </p>
                        <button
                          type="button"
                          onClick={startEditingDepositBankFields}
                          className="mt-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition hover:opacity-80"
                          style={{ borderColor, color: textMain }}
                        >
                          Editar
                        </button>
                      </div>
                    ) : (
                      <>
                        <input
                          type="text"
                          placeholder="Banco"
                          value={depositBankName}
                          disabled={savingDepositField === "bank_fields"}
                          onChange={(e) => setDepositBankName(e.target.value)}
                          className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none disabled:opacity-60"
                          style={{ borderColor, background: dropdownBg, color: textMain }}
                        />
                        <Select
                          value={depositAccountType}
                          disabled={savingDepositField === "bank_fields"}
                          onChange={(e) => setDepositAccountType(e.target.value)}
                          className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none disabled:opacity-60"
                          style={{ borderColor, background: dropdownBg, color: textMain }}
                        >
                          <option value="">Tipo de cuenta</option>
                          {DEPOSIT_ACCOUNT_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </Select>
                        <input
                          type="text"
                          placeholder="Número de cuenta"
                          value={depositAccountNumber}
                          disabled={savingDepositField === "bank_fields"}
                          onChange={(e) => setDepositAccountNumber(e.target.value)}
                          className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none disabled:opacity-60"
                          style={{ borderColor, background: dropdownBg, color: textMain }}
                        />
                        <input
                          type="text"
                          placeholder="RUT titular"
                          value={depositHolderRut}
                          disabled={savingDepositField === "bank_fields"}
                          onChange={(e) => setDepositHolderRut(e.target.value)}
                          className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none disabled:opacity-60"
                          style={{ borderColor, background: dropdownBg, color: textMain }}
                        />
                        <input
                          type="text"
                          placeholder="Nombre titular"
                          value={depositHolderName}
                          disabled={savingDepositField === "bank_fields"}
                          onChange={(e) => setDepositHolderName(e.target.value)}
                          className="h-8 w-full rounded-lg border px-2.5 text-xs outline-none disabled:opacity-60"
                          style={{ borderColor, background: dropdownBg, color: textMain }}
                        />
                        {!depositFieldsComplete ? (
                          <p className="text-[10px] font-medium" style={{ color: "rgb(217,119,6)" }}>
                            Completa los 5 datos — los clientes no verán esta sección hasta entonces.
                          </p>
                        ) : null}
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleSaveDepositBankFields}
                            disabled={savingDepositField === "bank_fields"}
                            className="rounded-lg px-3 py-1 text-[11px] font-semibold text-white transition disabled:opacity-60"
                            style={{ background: "rgb(37,99,235)" }}
                          >
                            {savingDepositField === "bank_fields" ? "Guardando..." : "Guardar"}
                          </button>
                          <button
                            type="button"
                            onClick={cancelEditingDepositBankFields}
                            disabled={savingDepositField === "bank_fields"}
                            className="rounded-lg border px-3 py-1 text-[11px] font-medium transition disabled:opacity-60"
                            style={{ borderColor, color: textMuted }}
                          >
                            Cancelar
                          </button>
                        </div>
                      </>
                    )}

                    <div className="mt-2 border-t pt-2" style={{ borderColor }}>
                      <p className="text-[11px] font-semibold" style={{ color: textMain }}>
                        Servicios que requieren depósito
                      </p>
                      <p className="text-[10px]" style={{ color: textMuted }}>
                        Los servicios sin marcar se reservan normal, sin depósito.
                      </p>

                      {depositServicesLoading ? (
                        <p className="mt-1.5 text-[11px]" style={{ color: textMuted }}>
                          Cargando servicios...
                        </p>
                      ) : depositServices.length === 0 ? (
                        <p className="mt-1.5 text-[11px]" style={{ color: textMuted }}>
                          No hay servicios activos en esta sucursal.
                        </p>
                      ) : (
                        <div className="mt-1.5 max-h-52 space-y-1 overflow-y-auto">
                          {depositServices.map((service) => {
                            const amountMissing =
                              service.requires_deposit && !(Number(service.deposit_amount) > 0);
                            return (
                              <div
                                key={service.id}
                                className="rounded-lg px-1.5 py-1"
                                style={{ opacity: savingDepositServiceId === service.id ? 0.6 : 1 }}
                              >
                                <label className="flex items-center gap-2 text-xs" style={{ color: textMain }}>
                                  <input
                                    type="checkbox"
                                    checked={service.requires_deposit}
                                    disabled={savingDepositServiceId === service.id}
                                    onChange={() => toggleServiceRequiresDeposit(service)}
                                  />
                                  <span className="truncate">{service.name}</span>
                                </label>
                                {service.requires_deposit ? (
                                  <div className="mt-1 pl-5">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[11px]" style={{ color: textMuted }}>
                                        $
                                      </span>
                                      <input
                                        type="number"
                                        min="1"
                                        step="1"
                                        placeholder="Monto a transferir"
                                        value={service.deposit_amount}
                                        disabled={savingDepositServiceId === service.id}
                                        onChange={(e) =>
                                          updateDepositServiceAmountDraft(service.id, e.target.value)
                                        }
                                        onBlur={() => commitDepositServiceAmount(service)}
                                        className="h-7 w-28 rounded-lg border px-2 text-xs outline-none disabled:opacity-60"
                                        style={{ borderColor, background: dropdownBg, color: textMain }}
                                      />
                                      <span className="text-[10px]" style={{ color: textMuted }}>
                                        CLP
                                      </span>
                                    </div>
                                    {amountMissing ? (
                                      <p
                                        className="mt-0.5 text-[10px] font-medium"
                                        style={{ color: "rgb(217,119,6)" }}
                                      >
                                        Falta el monto para activar el depósito en este servicio.
                                      </p>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {depositServicesError ? (
                        <p className="mt-1 text-[10px]" style={{ color: "rgb(244,63,94)" }}>
                          {depositServicesError}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>

              {depositError ? (
                <p className="mt-1.5 text-xs" style={{ color: "rgb(244,63,94)" }}>
                  {depositError}
                </p>
              ) : null}
            </div>
          ) : null}

          <Link
            href={`/dashboard/${slug}/billing`}
            onClick={() => setOpen(false)}
            className="mt-3 block w-full rounded-xl border px-3 py-2 text-center text-sm font-semibold transition"
            style={{ borderColor, color: textMain, background: softBg }}
          >
            Ir a Suscripción / Add-ons
          </Link>
        </div>
      ) : null}
    </div>
  );
}
