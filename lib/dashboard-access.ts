import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Validaciones de acceso al dashboard que antes vivían en middleware.ts.
 * Se ejecutan en app/dashboard/[slug]/template.tsx (server component), así
 * una caída o lentitud de Supabase muestra una pantalla de error con
 * "Reintentar" en vez de tumbar la ruta con un 504.
 *
 * Mismo comportamiento de redirects que tenía el middleware.
 */

export const PATHNAME_HEADER = "x-orbyx-pathname";
export const ACCESS_QUERY_TIMEOUT_MS = 5000;

export type DashboardAccessResult =
  | { kind: "ok" }
  | { kind: "redirect"; to: string }
  | { kind: "error" };

async function createRequestScopedClient() {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        // El refresh de cookies lo hace el middleware; acá no se escribe nada.
        setAll() {},
      },
      global: {
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            signal: AbortSignal.timeout(ACCESS_QUERY_TIMEOUT_MS),
            cache: "no-store",
          }),
      },
    }
  );
}

const santiagoDay = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

// 00:00 (Chile) del día 4 contando el día de cobro como día 0.
function graceUntilFor(dueAt: Date): Date {
  const d = new Date(`${santiagoDay(dueAt)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4);
  const day = d.toISOString().slice(0, 10);
  const base = Date.parse(`${day}T00:00:00Z`);
  for (let offset = 2; offset <= 6; offset++) {
    const candidate = new Date(base + offset * 60 * 60 * 1000);
    if (santiagoDay(candidate) === day) return candidate;
  }
  return new Date(base + 4 * 60 * 60 * 1000);
}

// Misma fórmula que computeBillingAccessState en billingRules.js (backend):
// mantener ambas iguales.
export function isAccessBlocked(input: {
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  billingCycleEnd: Date | null;
  isPaused: boolean;
  hasPaidBefore: boolean;
  extendedUntil: Date | null;
  now: Date;
}): boolean {
  const { subscriptionStatus, trialEndsAt, billingCycleEnd, isPaused, hasPaidBefore, extendedUntil, now } = input;
  if (isPaused) return true;
  if (subscriptionStatus === "active" || subscriptionStatus === "trialing") return false;
  if (trialEndsAt && now < trialEndsAt) return false;

  const paidDates = [billingCycleEnd, trialEndsAt].filter((d): d is Date => Boolean(d));
  const dueAt = hasPaidBefore
    ? paidDates.length
      ? new Date(Math.max(...paidDates.map((d) => d.getTime())))
      : null
    : trialEndsAt || billingCycleEnd;
  if (!dueAt) return false;
  if (extendedUntil && now < extendedUntil) return false;
  return now >= graceUntilFor(dueAt);
}

async function runChecks(slug: string, pathname: string): Promise<DashboardAccessResult> {
  const supabase = await createRequestScopedClient();

  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError) return { kind: "error" };
  const userId = claimsData?.claims?.sub;
  // El middleware ya garantiza sesión; si llegó acá sin ella, a login.
  if (!userId) return { kind: "redirect", to: "/login" };

  const { data: tenant, error: tenantErr } = await supabase
    .from("tenants")
    .select("id, is_trial, trial_ends_at, billing_cycle_end, paused_at")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();
  if (tenantErr) return { kind: "error" };

  let hasAccess = false;
  if (tenant?.id) {
    const { data: tenantUser, error: tuErr } = await supabase
      .from("tenant_users")
      .select("tenant_id, user_id, role, is_active")
      .eq("tenant_id", tenant.id)
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();
    if (tuErr) return { kind: "error" };
    hasAccess = Boolean(tenantUser);
  }

  // Mismo mensaje genérico exista o no el tenant, para no revelar si un slug
  // ajeno existe. Sin redirectTo: /login re-redirige solo al dashboard propio.
  if (!hasAccess || !tenant) {
    return { kind: "redirect", to: "/login?error=no_access" };
  }

  // Modo limitado: se bloquea todo /dashboard/{slug}/** EXCEPTO /billing para
  // que el dueño pueda pagar o inscribir tarjeta.
  const isBillingPath =
    pathname === `/dashboard/${slug}/billing` ||
    pathname.startsWith(`/dashboard/${slug}/billing/`);
  if (isBillingPath) return { kind: "ok" };

  const { data: latestSub, error: subErr } = await supabase
    .from("subscriptions")
    .select("status")
    .eq("tenant_id", tenant.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (subErr) return { kind: "error" };

  // Acceso extendido a mano por el admin. Consulta aparte: antes de la
  // migración la columna no existe y se ignora.
  const { data: extension } = await supabase
    .from("tenants")
    .select("access_extended_until")
    .eq("id", tenant.id)
    .maybeSingle();

  const blocked = isAccessBlocked({
    subscriptionStatus: latestSub?.status ?? "none",
    trialEndsAt: tenant.trial_ends_at ? new Date(tenant.trial_ends_at) : null,
    billingCycleEnd: tenant.billing_cycle_end ? new Date(tenant.billing_cycle_end) : null,
    isPaused: Boolean(tenant.paused_at),
    hasPaidBefore: tenant.is_trial === false,
    extendedUntil: extension?.access_extended_until ? new Date(extension.access_extended_until) : null,
    now: new Date(),
  });

  if (blocked) return { kind: "redirect", to: `/dashboard/${slug}/billing` };
  return { kind: "ok" };
}

export async function checkDashboardAccess(
  slug: string,
  pathname: string
): Promise<DashboardAccessResult> {
  try {
    return await Promise.race([
      runChecks(slug, pathname),
      new Promise<DashboardAccessResult>((resolve) =>
        setTimeout(() => resolve({ kind: "error" }), ACCESS_QUERY_TIMEOUT_MS + 500)
      ),
    ]);
  } catch (err) {
    console.error("[dashboard-access] fallo al validar acceso:", err);
    return { kind: "error" };
  }
}
