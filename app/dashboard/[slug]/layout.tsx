"use client";

import Link from "next/link";
import { apiFetch } from "@/lib/api";
import InstallAppBanner from "@/components/pwa/InstallAppBanner";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useParams, useRouter } from "next/navigation";
import {
  CalendarDays,
  BarChart3,
  Briefcase,
  Layers3,
  Users,
  GitBranch,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  Megaphone,
  CreditCard,
  HelpCircle,
  Headphones,
  LogOut,
  Menu,
  Settings,
  Store,
  Bell,
  X,
  Eye,
  Link2,
  Check,
  Moon,
  Sun,
  MoreHorizontal,
  Star,
  QrCode,
  Download,
  ExternalLink,
} from "lucide-react";
import QRCode from "qrcode";
import clsx from "clsx";
import { useTheme } from "../../../lib/use-theme";
import { createClient } from "../../../lib/supabase/client";
import { PermissionsProvider, ROLE_LABEL, type ModulePermissions } from "../../../lib/permissions-context";
import { AccountStatusProvider } from "../../../lib/account-status-context";
import { AccountStatusWidget, useAccountStatus } from "../../../components/billing/AccountStatusWidget";
import { WelcomeModal } from "../../../components/dashboard/WelcomeModal";
import { getPlanLabel } from "../../../lib/plans";
import { BACKEND_URL } from "@/lib/backend-url";
import Select from "@/components/ui/Select";

// Paleta del badge de plan del header (efecto "reluciente" ya existe vía
// .orbyx-plan-badge::after / @keyframes orbyxPlanShine, no se toca acá).
// Business mantiene exactamente los valores plateados que ya tenía antes de
// este cambio (única fuente de verdad de ese look); Premium/Starter siguen
// la misma estructura de gradiente diagonal (base -> brillo -> medio ->
// pálido) solo cambiando la paleta a dorado/cobre. pro/vip/platinum
// (legacy) heredan el tier de su plan nuevo equivalente más cercano, mismo
// criterio que closestNewPlan()/PLAN_LEVEL en lib/plans.ts.
type PlanBadgeTier = "starter" | "business" | "premium";

const PLAN_BADGE_TIER: Record<string, PlanBadgeTier> = {
  starter: "starter",
  pro: "starter",
  business: "business",
  premium: "premium",
  vip: "premium",
  platinum: "premium",
};

const PLAN_BADGE_STYLES: Record<
  PlanBadgeTier,
  { borderLight: string; borderDark: string; bgLight: string; bgDark: string; textLight: string; textDark: string }
> = {
  business: {
    borderLight: "rgba(100,116,139,0.35)",
    borderDark: "rgba(203,213,225,0.45)",
    bgLight: "linear-gradient(135deg, #94a3b8, #f1f5f9 45%, #cbd5e1 55%, #f8fafc)",
    bgDark: "linear-gradient(135deg, #64748b, #cbd5e1 45%, #94a3b8 55%, #e2e8f0)",
    textLight: "#334155",
    textDark: "#0f172a",
  },
  premium: {
    borderLight: "rgba(217,119,6,0.35)",
    borderDark: "rgba(253,230,138,0.45)",
    bgLight: "linear-gradient(135deg, #fbbf24, #fef3c7 45%, #fcd34d 55%, #fffbeb)",
    bgDark: "linear-gradient(135deg, #d97706, #fcd34d 45%, #fbbf24 55%, #fde68a)",
    textLight: "#78350f",
    textDark: "#451a03",
  },
  starter: {
    borderLight: "rgba(184,115,51,0.35)",
    borderDark: "rgba(217,166,120,0.45)",
    bgLight: "linear-gradient(135deg, #b87333, #f5dfc4 45%, #d99a5b 55%, #fdf6ee)",
    bgDark: "linear-gradient(135deg, #92561f, #d99a5b 45%, #c97a3d 55%, #f0c896)",
    textLight: "#5b3a1a",
    textDark: "#2e1c0c",
  },
};

type BusinessResponse = {
  business: {
    id: string;
    name: string;
    slug: string;
    plan_slug?: string | null;
    business_category?: string | null;
    deposit_required?: boolean | null;
    phone?: string | null;
    address?: string | null;
  };
};

type BranchItem = {
  id: string;
  tenant_id?: string;
  name: string;
  slug?: string | null;
  address?: string | null;
  phone?: string | null;
  use_global_contact?: boolean | null;
  is_active?: boolean;
};

type NotificationEvent = {
  id: string;
  type: "new_booking" | "canceled" | "comment" | "deposit_receipt" | "new_review";
  customerName: string;
  serviceName: string;
  startAt: string;
  read: boolean;
  createdAt: number;
};

function reviewNotificationSubtitle(rating: number, comment?: string | null) {
  const stars = "⭐".repeat(Math.max(0, Math.min(5, rating)));
  if (!comment) return stars;
  const trimmed = comment.trim();
  const excerpt = trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed;
  return `${stars} — "${excerpt}"`;
}

function formatNotifTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("es-CL", {
      timeZone: "America/Santiago",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    return "";
  }
}

function getSantiagoDayKey(ts: number) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}

function formatNotifGroupDate(ts: number) {
  return new Date(ts).toLocaleDateString("es-CL", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

// Permiso de notificación de escritorio (Web Notification API) para
// depósitos pendientes — pedido no intrusivo: solo para tenants que usan
// depósitos (no le pregunta a todo el mundo), solo si el navegador todavía
// no tiene una respuesta guardada, y con un pequeño delay para no competir
// con la carga inicial del dashboard. Si el tenant lo rechaza, el navegador
// ya recuerda el rechazo y esto deja de pedirlo. Función plana (no un hook)
// llamada directo desde el fetch de negocio ya existente en el componente,
// para no sumar otro useState/useEffect a un componente que ya tiene un
// early return antes de sus hooks (problema preexistente, fuera de alcance).
function requestDepositNotificationPermissionIfNeeded(depositRequired: boolean | null | undefined) {
  if (!depositRequired) return;
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "default") return;

  setTimeout(() => {
    Notification.requestPermission().catch(() => {});
  }, 3000);
}

const navItems = [
  {
    label: "Métricas",
    href: "",
    icon: BarChart3,
  },
  {
    label: "Agenda",
    href: "/agenda",
    icon: CalendarDays,
  },
  {
    label: "Clientes",
    href: "/customers",
    icon: Users,
  },
  {
    label: "Campañas",
    href: "/campaigns",
    icon: Megaphone,
  },
  {
    label: "Servicios",
    href: "/services",
    icon: Layers3,
    accent: true,
  },
  {
    label: "Staff",
    href: "/staff",
    icon: Users,
  },
  {
    label: "Sucursales",
    href: "/branches",
    icon: GitBranch,
  },
  {
    label: "Negocio",
    href: "/business",
    icon: Briefcase,
  },
  {
    label: "Billing",
    href: "/billing",
    icon: CreditCard,
  },
];

const navSections = [
  {
    title: "Principal",
    items: [
      { label: "Agenda", href: "/agenda", icon: CalendarDays },
      { label: "Clientes", href: "/customers", icon: Users },
      { label: "Reseñas", href: "/reviews", icon: Star },
      { label: "Campañas", href: "/campaigns", icon: Megaphone },
      { label: "Servicios", href: "/services", icon: Layers3 },
      { label: "Staff", href: "/staff", icon: Users },
      { label: "Mi Negocio", href: "/business", icon: Briefcase },
      { label: "Mi suscripción", href: "/billing", icon: CreditCard },
    ],
  },
  {
    title: "Análisis",
    items: [
      { label: "Indicadores", href: "", icon: BarChart3 },
    ],
  },
  {
    title: "Soporte",
    items: [
      { label: "Soporte", href: "/soporte", icon: Headphones },
    ],
  },
];

// Módulos de la sidebar cuyo acceso depende de permissions granulares.
// Los items sin entrada acá (Soporte) no se restringen. Configuración vive
// en el dropdown del header, no en la sidebar. "/reviews" pasó de compartir
// el permiso "clientes" a tener su propio módulo "resenas" (auditoría
// 2026-09-20, ver server.js WRITE_ACCESS_MODULE_RULES) -- Reseñas es un
// panel real desde hace tiempo, esto solo estaba desactualizado. "" es el
// href de "Indicadores" (enruta a la raíz del dashboard) -- antes
// hardcodeado a solo-owner/admin, ahora un módulo granular más.
const NAV_MODULE_MAP: Record<string, string> = {
  "/agenda": "agenda",
  "/customers": "clientes",
  "/reviews": "resenas",
  "/campaigns": "campanas",
  "/services": "servicios",
  "/staff": "staff",
  "/business": "negocio",
  "": "indicadores",
};


export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams();
  const pathname = usePathname();
  const router = useRouter();

  // Menú "⋯" del header en <640px: agrupa copiar URL / QR / tema, que en
  // pantallas angostas cortaban el nombre del negocio.
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [moreMenuMobileTop, setMoreMenuMobileTop] = useState<number | null>(null);
  useEffect(() => {
    if (!moreMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [moreMenuOpen]);

  useLayoutEffect(() => {
    if (!moreMenuOpen) return;
    if (typeof window === "undefined" || window.innerWidth >= 640) {
      setMoreMenuMobileTop(null);
      return;
    }
    if (moreMenuTriggerRef.current) {
      setMoreMenuMobileTop(moreMenuTriggerRef.current.getBoundingClientRect().bottom + 8);
    }
  }, [moreMenuOpen]);

  if (pathname?.includes("/clinical-report/")) {
    return <>{children}</>;
  }
  const { theme, toggleTheme, mounted } = useTheme();

  const slug =
    ((params as { slug?: string })?.slug as string) ||
    ((params as { Slug?: string })?.Slug as string) ||
    "";

  const publicUrl = useMemo(() => `https://orbyx.cl/${slug}`, [slug]);
  const [copiedPublicUrl, setCopiedPublicUrl] = useState(false);

  async function copyPublicUrl() {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedPublicUrl(true);
      setTimeout(() => setCopiedPublicUrl(false), 1500);
    } catch {
      alert("No se pudo copiar la URL");
    }
  }

  // QR de la página pública — se genera en el cliente (librería `qrcode`,
  // sin backend) al abrir el modal, apuntando siempre a publicUrl.
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrError, setQrError] = useState("");

  async function openQrModal() {
    setShowQrModal(true);
    setQrError("");
    try {
      const dataUrl = await QRCode.toDataURL(publicUrl, {
        width: 512,
        margin: 1,
      });
      setQrDataUrl(dataUrl);
    } catch {
      setQrError("No se pudo generar el código QR");
    }
  }

  async function handleLogout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
  }

  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [unreadTickets, setUnreadTickets] = useState(0);
  const [businessName, setBusinessName] = useState("");
  // Teléfono/dirección del negocio (tenants.phone/address): si falta alguno,
  // punto rojo junto a "Mi Negocio" (el correo de confirmación de reserva
  // los necesita). null = todavía no cargado (no se muestra nada).
  const [businessContact, setBusinessContact] = useState<{ phone: string; address: string } | null>(null);
  // "" (no plan legacy hardcodeado) hasta que llegue la respuesta real de
  // GET /public/business/:slug -- antes usaba "pro" (plan legado) como
  // valor inicial, lo que hacía parpadear "Plan Pro" una fracción de
  // segundo en cada carga del dashboard, incluso para tenants que nunca
  // tuvieron ese plan.
  const [plan, setPlan] = useState("");
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchesError, setBranchesError] = useState("");
  const [businessCategory, setBusinessCategory] = useState("");
  const isPacientes = ["veterinaria", "vet", "clinica", "odontologia"].includes(businessCategory);
  const [memberRole, setMemberRole] = useState("");
  const [memberPermissions, setMemberPermissions] = useState<ModulePermissions | null>(null);
  const [memberLoaded, setMemberLoaded] = useState(false);
  const [currentUserLabel, setCurrentUserLabel] = useState("");
  const [currentUserEmail, setCurrentUserEmail] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const userMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [userMenuMobileTop, setUserMenuMobileTop] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
  const branchDropdownRef = useRef<HTMLDivElement>(null);
  const [notifications, setNotifications] = useState<NotificationEvent[]>([]);
  const [notifPanelOpen, setNotifPanelOpen] = useState(false);
  const [toasts, setToasts] = useState<NotificationEvent[]>([]);
  const notifPanelRef = useRef<HTMLDivElement>(null);
  const notifTriggerRef = useRef<HTMLButtonElement>(null);
  const [notifMobileTop, setNotifMobileTop] = useState<number | null>(null);
  const unreadNotifCount = notifications.filter((n) => !n.read).length;

  // Los paneles de notificaciones y de cuenta se anclan al botón que los abre
  // con `absolute right-0`, lo que en mobile puede empujarlos fuera de
  // pantalla si el botón no está pegado al borde derecho real. Mismo patrón
  // ya usado en AccountStatusWidget.tsx: en <640px el panel pasa a `fixed`
  // con el top medido en vivo contra el botón, y en >=640px mantiene el
  // comportamiento original (absolute, anclado al botón).
  useLayoutEffect(() => {
    if (!notifPanelOpen) return;
    if (typeof window === "undefined" || window.innerWidth >= 640) {
      setNotifMobileTop(null);
      return;
    }
    if (notifTriggerRef.current) {
      setNotifMobileTop(notifTriggerRef.current.getBoundingClientRect().bottom + 8);
    }
  }, [notifPanelOpen]);

  useLayoutEffect(() => {
    if (!userMenuOpen) return;
    if (typeof window === "undefined" || window.innerWidth >= 640) {
      setUserMenuMobileTop(null);
      return;
    }
    if (userMenuTriggerRef.current) {
      setUserMenuMobileTop(userMenuTriggerRef.current.getBoundingClientRect().bottom + 8);
    }
  }, [userMenuOpen]);

  const { status: accountStatus } = useAccountStatus(tenantId);
  const isBillingPage = pathname === `/dashboard/${slug}/billing` || pathname?.startsWith(`/dashboard/${slug}/billing/`);
  const isAccountBlocked = Boolean(accountStatus?.blocked) && !isBillingPage;

  // Banner de vencimiento de prueba: solo tenants en trial sin suscripción
  // de pago activa (trial_active/trial_expired ya excluyen
  // hasActiveSubscription y el caso "trialing" en Flow -- tarjeta ya
  // registrada -- del lado del backend, ver GET /billing/account-status).
  // Un tenant que ya inscribió tarjeta nunca ve esto, sin importar cuántos
  // días de trial le queden. trial_expired no trae dias_restantes_trial
  // (queda null tras vencer), así que ese caso se calcula acá con la fecha
  // cruda para poder seguir mostrando el aviso indefinidamente después del
  // vencimiento.
  const billingNotice = accountStatus && !accountStatus.blocked ? accountStatus.billing_notice ?? null : null;

  const trialBannerDiasRestantes = accountStatus?.trial_active
    ? accountStatus.dias_restantes_trial
    : null;
  const showTrialBanner = Boolean(
    (accountStatus?.trial_active && trialBannerDiasRestantes != null && trialBannerDiasRestantes <= 5) ||
      accountStatus?.trial_expired
  );
  const trialBannerBlinking = Boolean(
    accountStatus?.trial_expired || (trialBannerDiasRestantes != null && trialBannerDiasRestantes <= 3)
  );
  // Colores del banner de prueba, compartidos con la píldora de plan del
  // header (mismas ventanas: 4-5 días advertencia, <=3 días/vencido urgente).
  const TRIAL_WARNING_BG = "linear-gradient(135deg, rgb(217,119,6), rgb(245,158,11))";
  const TRIAL_URGENT_BG = "linear-gradient(135deg, rgb(190,18,60), rgb(225,29,72))";
  // Píldora "Plan X" del header: mismo criterio y mismas ventanas que el
  // banner (showTrialBanner/trialBannerBlinking), sin cálculo nuevo. Fuera
  // de esas ventanas (o con tarjeta inscrita) queda exactamente igual.
  const trialPillState: "warning" | "urgent" | null = showTrialBanner
    ? trialBannerBlinking
      ? "urgent"
      : "warning"
    : null;
  const trialPillSuffix = accountStatus?.trial_expired
    ? "Vencido"
    : trialBannerDiasRestantes != null
      ? `${trialBannerDiasRestantes} día${trialBannerDiasRestantes === 1 ? "" : "s"}`
      : "";
  const trialBannerMessage = accountStatus?.trial_expired
    ? "Tu prueba gratuita ya terminó. Inscribe tu tarjeta para continuar con tu negocio."
    : `Te quedan ${trialBannerDiasRestantes} día${trialBannerDiasRestantes === 1 ? "" : "s"} para terminar tu prueba gratuita. Inscribe tu tarjeta para continuar con tu negocio.`;

  // Días vencido para la pantalla de bloqueo total (isAccountBlocked) --
  // idem cálculo del banner, pero acá porque ese bloque solo se arma en el
  // caso blocked_reason === "trial_expired".
  const blockedDiasVencido =
    accountStatus?.blocked_reason === "trial_expired" && accountStatus?.trial_ends_at
      ? Math.max(
          0,
          Math.ceil((Date.now() - new Date(accountStatus.trial_ends_at).getTime()) / (24 * 60 * 60 * 1000))
        )
      : null;

  // Modal de bienvenida (una sola vez por tenant, ver WelcomeModal +
  // tenants.dashboard_welcome_seen_at) -- welcomeDismissedLocally solo evita
  // que reaparezca un instante mientras se espera el próximo refresh de
  // accountStatus tras cerrarlo; la fuente de verdad sigue siendo el backend.
  const [welcomeDismissedLocally, setWelcomeDismissedLocally] = useState(false);
  const showWelcomeModal =
    Boolean(accountStatus) && accountStatus?.dashboard_welcome_seen === false && !welcomeDismissedLocally;

  useEffect(() => {
    if (!branchDropdownOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (branchDropdownRef.current && !branchDropdownRef.current.contains(e.target as Node)) {
        setBranchDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [branchDropdownOpen]);

  useEffect(() => {
    if (!notifPanelOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (notifPanelRef.current && !notifPanelRef.current.contains(e.target as Node)) {
        setNotifPanelOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [notifPanelOpen]);

  useEffect(() => {
    if (!userMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [userMenuOpen]);

  const planLabel = getPlanLabel(plan);
  const planBadgeStyle = PLAN_BADGE_STYLES[PLAN_BADGE_TIER[plan] || "business"];

  const branchStorageKey = useMemo(() => {
    return slug ? `orbyx_active_branch_${slug}` : "";
  }, [slug]);

  function isItemActive(fullHref: string) {
    if (fullHref === `/dashboard/${slug}`) {
      return pathname === fullHref;
    }

    return pathname === fullHref || pathname.startsWith(`${fullHref}/`);
  }

  function notifyBranchChanged(branchId: string) {
    if (typeof window === "undefined") return;

    window.dispatchEvent(
      new CustomEvent("orbyx-branch-changed", {
        detail: {
          slug,
          branchId,
        },
      })
    );
  }

  function persistSelectedBranch(branchId: string) {
    setSelectedBranchId(branchId);

    if (typeof window !== "undefined" && branchStorageKey) {
      localStorage.setItem(branchStorageKey, branchId);
    }

    notifyBranchChanged(branchId);
  }

  useEffect(() => {
    if (!slug) return;

    async function loadBranchesForSidebar() {
      try {
        setLoadingBranches(true);
        setBranchesError("");

        const businessRes = await apiFetch(`${BACKEND_URL}/public/business/${slug}`);
        const businessData: BusinessResponse | { error?: string } =
          await businessRes.json();

        if (!businessRes.ok) {
          throw new Error(
            "error" in businessData && businessData.error
              ? businessData.error
              : "No se pudo cargar el negocio"
          );
        }

        if (!("business" in businessData)) {
          throw new Error("Respuesta inválida del backend");
        }

        const currentTenantId = businessData.business.id;
        setTenantId(currentTenantId);
        setBusinessName(businessData.business.name || slug);
        setBusinessContact({
          phone: businessData.business.phone || "",
          address: businessData.business.address || "",
        });
        // Fallback defensivo si plan_slug viniera vacío (no debería pasar
        // para un tenant real) -- "starter" (plan vigente), no "pro"
        // (legado, ya no se asigna a nadie desde la migración a 3 planes).
        setPlan(String(businessData.business.plan_slug || "starter").toLowerCase());
        setBusinessCategory(String(businessData.business.business_category || "").trim().toLowerCase());
        // Pedido de permiso de notificación de escritorio para depósitos —
        // llamado directo (no otro hook) para no sumar otro useState/useEffect
        // a este componente, que ya tiene un early return (línea ~207) antes
        // de sus hooks — un problema preexistente, fuera de alcance acá.
        requestDepositNotificationPermissionIfNeeded(businessData.business.deposit_required);

        const branchesRes = await apiFetch(
          `${BACKEND_URL}/branches?tenant_id=${currentTenantId}`
        );
        const branchesData = await branchesRes.json();

        if (!branchesRes.ok) {
          throw new Error(
            branchesData?.error || "No se pudieron cargar las sucursales"
          );
        }

        const rows: BranchItem[] = Array.isArray(branchesData?.branches)
          ? branchesData.branches
          : [];
        const activeRows = rows.filter((branch) => branch.is_active !== false);

        setBranches(activeRows);

        if (activeRows.length === 0) {
          setSelectedBranchId("");
          if (typeof window !== "undefined" && branchStorageKey) {
            localStorage.removeItem(branchStorageKey);
          }
          return;
        }

        const storedBranchId =
          typeof window !== "undefined" && branchStorageKey
            ? localStorage.getItem(branchStorageKey) || ""
            : "";

        const storedExists = rows.some((branch) => branch.id === storedBranchId);
        const activeStoredExists = activeRows.some(
          (branch) => branch.id === storedBranchId
        );

        if (storedExists && activeStoredExists) {
          setSelectedBranchId(storedBranchId);
          return;
        }

        const defaultBranchId = activeRows[0].id;
        setSelectedBranchId(defaultBranchId);

        if (typeof window !== "undefined" && branchStorageKey) {
          localStorage.setItem(branchStorageKey, defaultBranchId);
        }

        notifyBranchChanged(defaultBranchId);
      } catch (error: unknown) {
        setBranches([]);
        setSelectedBranchId("");
        setBranchesError(
          error instanceof Error
            ? error.message
            : "No se pudieron cargar las sucursales"
        );
      } finally {
        setLoadingBranches(false);
      }
    }

    loadBranchesForSidebar();
  }, [slug, branchStorageKey]);

  // Mi Negocio avisa al guardar (BusinessPanel -> "orbyx-business-updated",
  // mismo patrón que "orbyx-branch-changed") para que el punto rojo de
  // contacto faltante se apague sin recargar la página.
  useEffect(() => {
    function handleBusinessUpdated(event: Event) {
      const detail = (event as CustomEvent<{ phone?: string; address?: string }>).detail;
      if (!detail) return;
      setBusinessContact({ phone: detail.phone || "", address: detail.address || "" });
    }
    window.addEventListener("orbyx-business-updated", handleBusinessUpdated);
    return () => window.removeEventListener("orbyx-business-updated", handleBusinessUpdated);
  }, []);

  useEffect(() => {
    if (!tenantId) return;

    async function loadOwnMembership() {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) return;

        const res = await apiFetch(`${BACKEND_URL}/members?tenant_id=${tenantId}`);
        const data = await res.json();
        if (!res.ok) return;

        const own = (data.members || []).find((m: any) => m.user_id === user.id);

        // tenant_users.full_name (guardado en el registro, ambos flujos) es
        // la fuente real -- user_metadata.name solo queda poblado en el
        // flujo gratis/Starter (supabase.auth.signUp con options.data), no
        // en el flujo pago (el owner ahí se crea vía
        // supabase.auth.admin.createUser en POST /signup/claim-account, sin
        // user_metadata), que era por qué el header mostraba el correo en
        // cuentas Business/Premium. Correo como último fallback si ninguno
        // de los dos existe (cuentas viejas antes de 2026-09-05-owner-full-
        // name.sql).
        setCurrentUserLabel(String(own?.full_name || user.user_metadata?.name || user.email || ""));
        setCurrentUserEmail(String(user.email || ""));

        if (own) {
          setMemberRole(String(own.role || ""));
          setMemberPermissions(own.permissions || null);
        }
      } catch {
        // si falla, no restringimos la sidebar (el backend igual aplica el enforcement real)
      } finally {
        setMemberLoaded(true);
      }
    }

    loadOwnMembership();
  }, [tenantId]);

  const isOwnerOrAdmin = !memberLoaded || memberRole === "owner" || memberRole === "admin";

  function getModuleAccessByKey(moduleKey: string): boolean | "view" | "edit" {
    if (!memberPermissions) return "edit";
    const value = memberPermissions[moduleKey];
    if (value === undefined || value === null) return "edit";
    return value;
  }

  function getModuleAccess(href: string): boolean | "view" | "edit" {
    const moduleKey = NAV_MODULE_MAP[href];
    if (!moduleKey) return "edit";
    return getModuleAccessByKey(moduleKey);
  }

  const visibleNavSections = useMemo(() => {
    // Cuenta bloqueada (vencida/pausada, sin suscripción activa): el
    // middleware ya redirige cualquier panel que no sea /billing hacia
    // ahí, para cualquier rol -- el sidebar no debe ni mostrar el resto de
    // las opciones, no solo bloquear el acceso al hacer click.
    const blocked = Boolean(accountStatus?.blocked);
    return navSections
      .map((section) => ({
        ...section,
        items: section.items
          .filter((item) => {
            if (blocked) return item.href === "/billing";
            if (item.href === "/billing") return isOwnerOrAdmin;
            if (isOwnerOrAdmin) return true;
            // "Mi Negocio" hospeda 2 pestañas (Negocio y Sucursales, ver
            // business/page.tsx) con permisos independientes -- se
            // muestra el link si tiene acceso a cualquiera de las dos,
            // no solo a "negocio" (si no, alguien con acceso real a
            // Sucursales pero no a Negocio se quedaría sin ver el link).
            if (item.href === "/business") {
              return getModuleAccess(item.href) !== false || getModuleAccessByKey("sucursales") !== false;
            }
            return getModuleAccess(item.href) !== false;
          })
          .map((item) => ({
            ...item,
            readOnly: !isOwnerOrAdmin && getModuleAccess(item.href) === "view",
          })),
      }))
      .filter((section) => section.items.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwnerOrAdmin, memberPermissions, accountStatus?.blocked]);

  // "Sin acceso" a un módulo bloquea también la página, no solo el link del
  // sidebar (auditoría 2026-09-29 sesión 2, I8) — antes, escribiendo la URL
  // se veía igual. Un solo chequeo acá cubre todas las páginas del módulo
  // (incluidas subrutas como /customers/[id]). El backend aplica la misma
  // regla a las lecturas (requireModuleReadAccess en server.js). "Mi
  // Negocio" se bloquea solo si no tiene acceso a ninguna de sus 2
  // pestañas; cada pestaña se filtra en business/page.tsx.
  const dashboardBasePath = `/dashboard/${slug}`;
  const dashboardSubPath =
    pathname && pathname.startsWith(dashboardBasePath)
      ? pathname.slice(dashboardBasePath.length).replace(/\/$/, "")
      : null;
  let currentModuleKeys: string[] | null = null;
  if (dashboardSubPath === "") {
    currentModuleKeys = [NAV_MODULE_MAP[""]];
  } else if (dashboardSubPath) {
    if (dashboardSubPath === "/business" || dashboardSubPath.startsWith("/business/")) {
      currentModuleKeys = ["negocio", "sucursales"];
    } else if (dashboardSubPath === "/branches" || dashboardSubPath.startsWith("/branches/")) {
      currentModuleKeys = ["sucursales"];
    } else {
      const matchedHref = Object.keys(NAV_MODULE_MAP).find(
        (href) => href && (dashboardSubPath === href || dashboardSubPath.startsWith(`${href}/`))
      );
      if (matchedHref) currentModuleKeys = [NAV_MODULE_MAP[matchedHref]];
    }
  }
  const currentModuleDenied =
    memberLoaded &&
    !isOwnerOrAdmin &&
    Boolean(currentModuleKeys) &&
    (currentModuleKeys || []).every((key) => getModuleAccessByKey(key) === false);
  const firstAllowedHref =
    visibleNavSections.flatMap((section) => section.items)[0]?.href ?? null;

  useEffect(() => {
    if (!tenantId) return;
    apiFetch(`${BACKEND_URL}/support/tickets/unread-count?tenant_id=${tenantId}`)
      .then((res) => res.json())
      .then((data) => setUnreadTickets(data.count ?? 0))
      .catch(() => {});
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`appointments-notify-${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "appointments",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (row.status !== "booked") return;

          const now = Date.now();
          const event: NotificationEvent = {
            id: `${row.id}-insert-${now}`,
            type: "new_booking",
            customerName: row.customer_name || "Cliente",
            serviceName: row.service_name_snapshot || "Servicio",
            startAt: row.start_at,
            read: false,
            createdAt: now,
          };

          setNotifications((prev) => [event, ...prev].slice(0, 50));
          setToasts((prev) => [...prev, event]);
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== event.id));
          }, 15000);
          window.dispatchEvent(
            new CustomEvent("orbyx-appointment-new", { detail: row })
          );
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "appointments",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, any>;
          const prevRow = payload.old as Record<string, any>;

          // Aviso genérico para las páginas del dashboard que necesitan
          // reaccionar a cualquier cambio de una cita (ej. el contador
          // "Depósitos pendientes" de Agenda) sin abrir un canal propio.
          window.dispatchEvent(
            new CustomEvent("orbyx-appointment-updated", {
              detail: { row, prev: prevRow },
            })
          );

          if (row.status === "canceled" && prevRow.status !== "canceled") {
            const now = Date.now();
            const event: NotificationEvent = {
              id: `${row.id}-canceled-${now}`,
              type: "canceled",
              customerName: row.customer_name || "Cliente",
              serviceName: row.service_name_snapshot || "Servicio",
              startAt: row.start_at,
              read: false,
              createdAt: now,
            };
            setNotifications((prev) => [event, ...prev].slice(0, 50));
            window.dispatchEvent(
              new CustomEvent("orbyx-appointment-canceled", {
                detail: { id: row.id },
              })
            );
            return;
          }

          if (prevRow.notes !== undefined && row.notes !== prevRow.notes) {
            const now = Date.now();
            const event: NotificationEvent = {
              id: `${row.id}-comment-${now}`,
              type: "comment",
              customerName: row.customer_name || "Cliente",
              serviceName: row.service_name_snapshot || "Servicio",
              startAt: row.start_at,
              read: false,
              createdAt: now,
            };
            setNotifications((prev) => [event, ...prev].slice(0, 50));
          }

          // Depósito: comprobante recién subido (deposit_receipt_path pasó de
          // vacío a tener valor, mientras sigue pending). No se dispara al
          // crear la reserva ni al arrancar el cronómetro de 10 min — recién
          // acá hay algo que el tenant puede revisar. Reutiliza esta misma
          // suscripción Realtime (ya escucha UPDATE de appointments por
          // tenant_id) en vez de abrir un canal nuevo.
          if (
            row.deposit_status === "pending" &&
            row.deposit_receipt_path &&
            !prevRow.deposit_receipt_path
          ) {
            const now = Date.now();
            const event: NotificationEvent = {
              id: `${row.id}-deposit-${now}`,
              type: "deposit_receipt",
              customerName: row.customer_name || "Cliente",
              serviceName: row.service_name_snapshot || "Servicio",
              startAt: row.start_at,
              read: false,
              createdAt: now,
            };
            setNotifications((prev) => [event, ...prev].slice(0, 50));

            // Complemento del badge/campana, no un reemplazo — solo si el
            // navegador ya tiene permiso concedido (pedido de forma no
            // intrusiva en el useEffect de más abajo).
            if (typeof Notification !== "undefined" && Notification.permission === "granted") {
              try {
                new Notification("Depósito para revisar", {
                  body: `${event.customerName} · ${event.serviceName}`,
                  tag: `deposit-${row.id}`,
                });
              } catch {}
            }
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "reviews",
          filter: `tenant_id=eq.${tenantId}`,
        },
        (payload) => {
          // Solo dispara en un INSERT real (reseña nueva) — si un cliente
          // reenvía/actualiza la suya, POST /public/reviews/:slug hace un
          // upsert que Postgres resuelve como UPDATE, no INSERT, así que no
          // hay notificación duplicada por eso.
          const row = payload.new as Record<string, any>;
          const now = Date.now();
          const event: NotificationEvent = {
            id: `${row.id}-review-${now}`,
            type: "new_review",
            customerName: row.client_name || "Cliente",
            serviceName: reviewNotificationSubtitle(Number(row.rating) || 0, row.comment),
            startAt: row.created_at,
            read: false,
            createdAt: now,
          };

          setNotifications((prev) => [event, ...prev].slice(0, 50));
          setToasts((prev) => [...prev, event]);
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== event.id));
          }, 15000);
        }
      )
      .subscribe((status) => console.log("[REALTIME]", status));

    return () => {
      supabase.removeChannel(channel);
    };
  }, [tenantId]);

  const groupedNotifications = useMemo(() => {
    const todayKey = getSantiagoDayKey(Date.now());
    const groups: { key: string; label: string; items: NotificationEvent[] }[] = [];

    for (const n of notifications) {
      const key = getSantiagoDayKey(n.createdAt);
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = {
          key,
          label: key === todayKey ? "Hoy" : formatNotifGroupDate(n.createdAt),
          items: [],
        };
        groups.push(group);
      }
      group.items.push(n);
    }

    return groups;
  }, [notifications]);

  const selectedBranchName =
    branches.find((branch) => branch.id === selectedBranchId)?.name || "";

  const showBranchSelector = branches.length > 1;
  const hasSingleBranch = branches.length === 1;

  const isNocturno = theme === "nocturno";
  const sidebarBg = isNocturno
    ? "#0B1428"
    : "linear-gradient(180deg, #f3f7ff, #eaf1ff 46%, #eef4ff)";
  const sidebarBorder = isNocturno
    ? "#203A61"
    : "rgba(59,130,246,0.18)";
  const softBg = isNocturno
    ? "#101B31"
    : "rgba(220,232,255,0.72)";
  const dropdownBg = isNocturno ? "#101B31" : "rgb(236,244,255)";
  const cardBg = isNocturno
    ? "#172640"
    : "rgba(243,247,255,0.86)";
  const textMain = isNocturno ? "#E6EBF5" : "var(--text-main)";
  const textMuted = isNocturno ? "#94A3BB" : "var(--text-muted)";
  const mainBg = isNocturno
    ? "#080F20"
    : "linear-gradient(180deg, #f8fbff, #eef4ff)";

  function BranchSelectorBlock({ compact = false }: { compact?: boolean }) {
    if (compact) {
      if (loadingBranches) {
        return (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs"
            style={{ borderColor: sidebarBorder, background: softBg, color: textMuted }}
          >
            Cargando sucursales...
          </span>
        );
      }

      if (branchesError) {
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
            {branchesError}
          </span>
        );
      }

      if (branches.length === 0) {
        return (
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs"
            style={{ borderColor: sidebarBorder, background: softBg, color: textMuted }}
          >
            No hay sucursales creadas.
          </span>
        );
      }

      return (
        <div
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5"
          style={{ borderColor: sidebarBorder, background: softBg }}
        >
          <Store size={14} className="shrink-0" style={{ color: textMuted }} />
          {showBranchSelector ? (
            <>
              <Select
                value={selectedBranchId}
                onChange={(e) => persistSelectedBranch(e.target.value)}
                hideChevron
                className="max-w-[140px] truncate bg-transparent text-sm font-semibold outline-none"
                style={{ color: textMain }}
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
              <ChevronDown size={13} className="shrink-0" style={{ color: textMuted }} />
            </>
          ) : (
            <span className="max-w-[160px] truncate text-sm font-semibold" style={{ color: textMain }}>
              {selectedBranchName || branches[0]?.name || "Sucursal"}
            </span>
          )}
        </div>
      );
    }

    if (loadingBranches) {
      return (
        <div
          className={clsx("border text-sm", compact ? "rounded-2xl p-3" : "rounded-3xl p-4")}
          style={{
            background: softBg,
            borderColor: sidebarBorder,
            color: textMuted,
          }}
        >
          Cargando sucursales...
        </div>
      );
    }

    if (branchesError) {
      return (
        <div className={clsx("border border-rose-200 bg-rose-50 text-sm text-rose-700", compact ? "rounded-2xl p-3" : "rounded-3xl p-4")}>
          {branchesError}
        </div>
      );
    }

    if (branches.length === 0) {
      return (
        <div
          className={clsx("border text-sm", compact ? "rounded-2xl p-3" : "rounded-3xl p-4")}
          style={{
            background: softBg,
            borderColor: sidebarBorder,
            color: textMuted,
          }}
        >
          No hay sucursales creadas.
        </div>
      );
    }

    return (
      <div
        className={clsx("border", compact ? "rounded-2xl p-3" : "rounded-3xl p-4")}
        style={{
          background: softBg,
          borderColor: sidebarBorder,
        }}
      >
        <div className="mb-2 flex items-center gap-2">
          <GitBranch size={16} style={{ color: textMuted }} />
          <p
            className="text-xs font-semibold uppercase tracking-[0.16em]"
            style={{ color: textMuted }}
          >
            Sucursal activa
          </p>
        </div>

        {showBranchSelector ? (
          <Select
            value={selectedBranchId}
            onChange={(e) => persistSelectedBranch(e.target.value)}
            className="h-11 w-full rounded-2xl border px-4 text-sm outline-none transition"
            style={{
              background: cardBg,
              borderColor: sidebarBorder,
              color: textMain,
            }}
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        ) : hasSingleBranch ? (
          <div
            className="flex h-11 items-center rounded-2xl border px-4 text-sm font-medium"
            style={{
              background: cardBg,
              borderColor: sidebarBorder,
              color: textMain,
            }}
          >
            {selectedBranchName || branches[0]?.name || "Sucursal"}
          </div>
        ) : null}

        {!compact ? (
          <p className="mt-3 text-xs" style={{ color: textMuted }}>
            Lo que veas en agenda, staff y servicios dependerá de esta sucursal.
          </p>
        ) : null}
      </div>
    );
  }

  const missingBusinessContact = businessContact
    ? [
        !businessContact.address.trim() ? "dirección" : null,
        !businessContact.phone.trim() ? "teléfono" : null,
      ].filter(Boolean)
    : [];
  const missingBusinessContactLabel =
    missingBusinessContact.length > 0
      ? `Falta ${missingBusinessContact.join(" y ")} del negocio: complétalo en Mi Negocio para que aparezca en los correos de reserva.`
      : "";

  // Avisos "Falta completar" con deep-link: negocio (teléfono/dirección) y, por
  // separado, cada sucursal con contacto propio (use_global_contact === false).
  // Las que usan contacto global quedan cubiertas por el chequeo del negocio.
  const contactNotices: { key: string; text: string; href: string }[] = [];
  if (businessContact && missingBusinessContact.length > 0) {
    const focus = [
      !businessContact.phone.trim() ? "phone" : null,
      !businessContact.address.trim() ? "address" : null,
    ].filter(Boolean).join(",");
    contactNotices.push({
      key: "business",
      text: `Falta el ${[
        !businessContact.phone.trim() ? "teléfono" : null,
        !businessContact.address.trim() ? "dirección" : null,
      ].filter(Boolean).join(" y la ")} de tu negocio`.replace("el dirección", "la dirección"),
      href: `/dashboard/${slug}/business?tab=negocio&focus=${focus}`,
    });
  }
  for (const branch of branches) {
    if (branch.use_global_contact !== false) continue;
    const noPhone = !String(branch.phone || "").trim();
    const noAddress = !String(branch.address || "").trim();
    if (!noPhone && !noAddress) continue;
    contactNotices.push({
      key: `branch-${branch.id}`,
      text: `Falta ${[noPhone ? "el teléfono" : null, noAddress ? "la dirección" : null].filter(Boolean).join(" y ")} de la sucursal ${branch.name}`,
      href: `/dashboard/${slug}/business?tab=sucursales&branch=${branch.id}&focus=${[noPhone ? "phone" : null, noAddress ? "address" : null].filter(Boolean).join(",")}`,
    });
  }

  // Punto rojo con pulso (solo CSS: animate-ping de Tailwind, respeta
  // prefers-reduced-motion). Sin opción de descartarlo: desaparece solo
  // cuando el negocio tiene teléfono y dirección.
  function ContactMissingDot({ className = "" }: { className?: string }) {
    if (!missingBusinessContactLabel) return null;
    return (
      <span
        className={clsx("pointer-events-none absolute flex h-2.5 w-2.5", className)}
        title={missingBusinessContactLabel}
      >
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-70 motion-reduce:animate-none" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white/80" />
        <span className="sr-only">{missingBusinessContactLabel}</span>
      </span>
    );
  }

  function NavLinks({
    onNavigate,
    collapsed = false,
  }: {
    onNavigate?: () => void;
    collapsed?: boolean;
  }) {
    return (
      <nav className={clsx("space-y-3", collapsed && "space-y-2")}>
        {visibleNavSections.map((section) => (
          <div key={section.title}>
            {!collapsed ? (
              <div
                className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.18em]"
                style={{ color: textMuted }}
              >
                {section.title}
              </div>
            ) : section.title !== "Principal" ? (
              <div
                className="mx-auto mb-2 h-px w-10"
                style={{ background: sidebarBorder }}
              />
            ) : null}

            <div className="space-y-1.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const fullHref = `/dashboard/${slug}${item.href}`;
                const active =
                  item.label === "Indicadores"
                    ? isItemActive(fullHref)
                    : item.href
                    ? isItemActive(fullHref)
                    : false;

                return (
                  <div key={`${section.title}-${item.label}`} className="relative">
                  {item.label === "Soporte" && unreadTickets > 0 && (
                    <span className="absolute top-1 right-2 z-10 bg-red-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center pointer-events-none">
                      {unreadTickets > 9 ? "9+" : unreadTickets}
                    </span>
                  )}
                  <Link
                    href={fullHref}
                    title={
                      item.href === "/business" && missingBusinessContactLabel
                        ? missingBusinessContactLabel
                        : collapsed
                        ? item.label
                        : undefined
                    }
                    onClick={onNavigate}
                    className={clsx(
                      "group flex items-center rounded-xl border text-sm font-semibold transition-all duration-200 hover:!border-cyan-300/30 hover:!bg-blue-500/10",
                      collapsed
                        ? "h-11 w-11 justify-center p-0"
                        : "h-11 justify-between px-3",
                      active
                        ? "translate-x-0"
                        : "hover:translate-x-0.5"
                    )}
                    style={{
                      background: active
                        ? "linear-gradient(135deg, rgb(79 70 229), rgb(37 99 235) 45%, rgb(14 165 233))"
                        : "transparent",
                      borderColor: active
                        ? "rgba(103,232,249,0.58)"
                        : "rgba(59,130,246,0)",
                      color: active ? "white" : textMuted,
                      boxShadow: active
                        ? "0 0 0 1px rgba(103,232,249,0.16), 0 14px 30px -18px rgba(14,165,233,0.95), inset 0 1px 0 rgba(255,255,255,0.18)"
                        : "none",
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-all duration-200 group-hover:text-cyan-300"
                        style={{
                          background: active
                            ? "rgba(255,255,255,0.12)"
                            : isNocturno
                            ? "rgba(15,23,42,0.36)"
                            : "rgba(220,232,255,0.62)",
                          color: active ? "white" : "currentColor",
                        }}
                      >
                        <Icon size={17} />
                        {item.href === "/business" ? <ContactMissingDot className="-right-1 -top-1" /> : null}
                      </div>
                      {!collapsed ? (
                        <span className="truncate flex items-center gap-1.5">
                          {item.href === "/customers" && isPacientes ? "Pacientes" : item.label}
                          {item.readOnly ? (
                            <span title="Solo lectura" style={{ display: "inline-flex", flexShrink: 0 }}>
                              <Eye size={12} style={{ opacity: 0.6 }} />
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>

                    {!collapsed ? (
                      <ChevronRight
                        size={15}
                        className={clsx(
                          "transition-opacity",
                          active
                            ? "opacity-90"
                            : "opacity-0 group-hover:opacity-45"
                        )}
                      />
                    ) : null}
                  </Link>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </nav>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: mainBg }}>
      <style>{`
        .orbyx-sidebar-scroll {
          scrollbar-width: thin;
          scrollbar-color: #2563eb rgba(37, 99, 235, 0.1);
        }

        .orbyx-sidebar-scroll::-webkit-scrollbar {
          width: 8px;
        }

        .orbyx-sidebar-scroll::-webkit-scrollbar-track {
          margin: 14px 3px;
          border-radius: 999px;
          background: rgba(37, 99, 235, 0.08);
        }

        .orbyx-sidebar-scroll::-webkit-scrollbar-thumb {
          border: 2px solid transparent;
          border-radius: 999px;
          background:
            linear-gradient(180deg, #7c3aed 0%, #2563eb 48%, #22d3ee 100%)
            border-box;
          box-shadow: 0 0 10px rgba(34, 211, 238, 0.18);
        }

        .orbyx-sidebar-scroll::-webkit-scrollbar-thumb:hover {
          background:
            linear-gradient(180deg, #8b5cf6 0%, #1d4ed8 45%, #06b6d4 100%)
            border-box;
        }

        @keyframes orbyxToastIn {
          from { opacity: 0; transform: translateY(12px); }
          to   { opacity: 1; transform: translateY(0); }
        }

        .orbyx-plan-badge {
          position: relative;
          overflow: hidden;
        }

        .orbyx-plan-badge::after {
          content: "";
          position: absolute;
          top: 0;
          left: -60%;
          width: 40%;
          height: 100%;
          background: linear-gradient(115deg, transparent, rgba(255,255,255,0.75), transparent);
          animation: orbyxPlanShine 3.2s ease-in-out infinite;
        }

        @keyframes orbyxPlanShine {
          0% { left: -60%; }
          55% { left: 130%; }
          100% { left: 130%; }
        }

        /* Pulso sutil (opacidad), no parpadeo tipo alarma -- ver banner de
           vencimiento de prueba en el header. */
        @keyframes orbyxTrialBannerPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.55; }
        }

        .orbyx-trial-banner-blink {
          animation: orbyxTrialBannerPulse 2.2s ease-in-out infinite;
        }
      `}</style>
      <div className="flex min-h-screen">
        <aside
          className={clsx(
            "relative hidden shrink-0 border-r transition-[width] duration-200 xl:block",
            sidebarCollapsed ? "w-20" : "w-72"
          )}
          style={{
            background: sidebarBg,
            borderColor: sidebarBorder,
          }}
        >
          <button
            type="button"
            aria-label={sidebarCollapsed ? "Expandir sidebar" : "Colapsar sidebar"}
            onClick={() => setSidebarCollapsed((value) => !value)}
            className="absolute right-0 top-[350px] z-30 flex h-28 w-8 translate-x-full -translate-y-1/2 items-center justify-center rounded-r-xl rounded-l-none border border-l-0 transition-all duration-200 hover:shadow-[0_0_22px_-10px_rgba(34,211,238,0.95)]"
            style={{
              background: isNocturno
                ? "linear-gradient(180deg, rgba(37,99,235,0.28), rgba(14,165,233,0.14))"
                : "linear-gradient(180deg, #dbeafe, #bae6fd)",
              borderColor: "rgba(34,211,238,0.38)",
              color: isNocturno ? "#dff8ff" : "#0f3f8f",
              boxShadow: isNocturno
                ? "0 14px 34px -24px rgba(34,211,238,0.95), inset 0 1px 0 rgba(255,255,255,0.12)"
                : "0 14px 30px -22px rgba(37,99,235,0.7), inset 0 1px 0 rgba(255,255,255,0.76)",
            }}
          >
            {sidebarCollapsed ? <ChevronsRight size={18} /> : <ChevronsLeft size={18} />}
          </button>
          <div className="orbyx-sidebar-scroll sticky top-0 flex h-screen flex-col overflow-y-auto py-4 pl-3 pr-5">
            <div
              className={clsx(
                "mb-4 flex items-center rounded-2xl border p-3",
                sidebarCollapsed ? "justify-center" : "justify-start"
              )}
              style={{ borderColor: sidebarBorder }}
            >
              <div className="flex items-center gap-3">
                <img
                  src={isNocturno ? "/orbyx-mark-dark.png" : "/orbyx-mark.png"}
                  alt="Orbyx"
                  className="h-10 w-10 shrink-0"
                />
                {!sidebarCollapsed ? (
                <div>
                  <h1
                    className="text-lg font-semibold tracking-tight"
                    style={{ color: textMain }}
                  >
                    Orbyx
                  </h1>
                  <p className="text-sm" style={{ color: textMuted }}>
                    Panel de negocio
                  </p>
                </div>
                ) : null}
              </div>
            </div>

            <div className={clsx("flex-1", sidebarCollapsed ? "px-1" : "px-1")}>
              <NavLinks collapsed={sidebarCollapsed} />
            </div>

            <div className="mt-auto space-y-3">
              {!sidebarCollapsed ? (
                <>
                  <div ref={branchDropdownRef} className="relative">
                    {/* Dropdown — abre hacia arriba */}
                    {branchDropdownOpen && branches.length > 0 ? (
                      <div
                        className="absolute bottom-[calc(100%+6px)] left-0 right-0 z-50 overflow-hidden rounded-2xl border"
                        style={{
                          background: dropdownBg,
                          borderColor: sidebarBorder,
                          border: `0.5px solid ${sidebarBorder}`,
                          boxShadow: "0 -12px 40px -8px rgba(0,0,0,0.28), 0 -4px 16px -4px rgba(0,0,0,0.18)",
                          animation: "branchDropIn 150ms ease-out forwards",
                          zIndex: 200,
                        }}
                      >
                        <div className="px-3 pt-3 pb-1">
                          <p
                            className="text-[10px] font-semibold uppercase tracking-[0.18em]"
                            style={{ color: textMuted }}
                          >
                            Cambiar sucursal
                          </p>
                        </div>
                        <div className="py-1">
                          {branches.map((branch) => {
                            const isSelected = branch.id === selectedBranchId || (!selectedBranchId && branch.id === branches[0]?.id);
                            const subtitle = branch.address || branch.slug || "";
                            return (
                              <button
                                key={branch.id}
                                type="button"
                                onClick={() => {
                                  persistSelectedBranch(branch.id);
                                  setBranchDropdownOpen(false);
                                }}
                                className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150"
                                style={{
                                  background: isSelected ? "rgba(37,99,235,0.10)" : "transparent",
                                  cursor: "pointer",
                                }}
                                onMouseEnter={(e) => {
                                  if (!isSelected) (e.currentTarget as HTMLElement).style.background = "rgba(148,163,184,0.08)";
                                }}
                                onMouseLeave={(e) => {
                                  (e.currentTarget as HTMLElement).style.background = isSelected ? "rgba(37,99,235,0.10)" : "transparent";
                                }}
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{
                                    background: isSelected ? "rgb(52 211 153)" : "transparent",
                                    border: isSelected ? "none" : `1.5px solid ${sidebarBorder}`,
                                    boxShadow: isSelected ? "0 0 8px rgba(52,211,153,0.7)" : "none",
                                  }}
                                />
                                <div className="min-w-0 flex-1">
                                  <p
                                    className="truncate text-sm font-semibold"
                                    style={{ color: isSelected ? textMain : textMain }}
                                  >
                                    {branch.name}
                                  </p>
                                  {subtitle ? (
                                    <p className="truncate text-[11px]" style={{ color: textMuted }}>
                                      {subtitle}
                                    </p>
                                  ) : null}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Selector — botón trigger */}
                    <button
                      type="button"
                      onClick={() => setBranchDropdownOpen((prev) => !prev)}
                      className="w-full rounded-none border px-3 py-2.5 text-left transition-colors duration-150"
                      style={{
                        background: branchDropdownOpen ? "rgba(37,99,235,0.08)" : softBg,
                        borderColor: branchDropdownOpen ? "rgba(37,99,235,0.40)" : sidebarBorder,
                        cursor: "pointer",
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-medium" style={{ color: textMuted }}>
                            Sucursal activa
                          </p>
                          <p className="truncate text-sm font-semibold" style={{ color: textMain }}>
                            {selectedBranchName || branches[0]?.name || "Sin sucursal"}
                          </p>
                          <p className="truncate text-xs" style={{ color: textMuted }}>
                            {branches.find((b) => b.id === selectedBranchId)?.address ||
                              branches.find((b) => b.id === selectedBranchId)?.slug ||
                              "Casa Matriz"}
                          </p>
                        </div>
                        {branchDropdownOpen ? (
                          <ChevronUp className="ml-auto shrink-0" size={15} style={{ color: textMuted }} />
                        ) : (
                          <ChevronRight className="ml-auto shrink-0" size={15} style={{ color: textMuted }} />
                        )}
                      </div>
                    </button>

                    <style>{`
                      @keyframes branchDropIn {
                        from { opacity: 0; transform: translateY(4px); }
                        to   { opacity: 1; transform: translateY(0); }
                      }
                    `}</style>
                  </div>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex h-11 w-full items-center gap-3 rounded-xl border px-3 text-sm font-semibold transition-all duration-200 hover:!border-rose-400/40 hover:!bg-rose-500/10"
                    style={{
                      background: "transparent",
                      borderColor: "rgba(59,130,246,0)",
                      color: textMuted,
                    }}
                  >
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                      style={{
                        background: isNocturno
                          ? "rgba(15,23,42,0.36)"
                          : "rgba(220,232,255,0.62)",
                      }}
                    >
                      <LogOut size={17} />
                    </div>
                    <span>Cerrar sesión</span>
                  </button>
                </>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <div className="h-px w-10" style={{ background: sidebarBorder }} />
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border text-emerald-400" title={selectedBranchName || "Sucursal activa"} style={{ background: softBg, borderColor: sidebarBorder }}>
                    <Store size={18} />
                  </div>
                  <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[linear-gradient(135deg,rgb(14,165,233),rgb(79,70,229))] text-xs font-bold text-white" title={businessName || slug}>
                    {businessName
                      ? businessName.slice(0, 2).toUpperCase()
                      : slug.slice(0, 2).toUpperCase()}
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    title="Cerrar sesión"
                    className="flex h-11 w-11 items-center justify-center rounded-xl border transition-all duration-200 hover:!border-rose-400/40 hover:!bg-rose-500/10"
                    style={{
                      background: softBg,
                      borderColor: sidebarBorder,
                      color: textMuted,
                    }}
                  >
                    <LogOut size={18} />
                  </button>
                </div>
              )}
            </div>

            <div className="hidden">
              {loadingBranches ? (
                <div
                  className="rounded-3xl border p-4 text-sm"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                    color: textMuted,
                  }}
                >
                  Cargando sucursales...
                </div>
              ) : branchesError ? (
                <div className="rounded-3xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {branchesError}
                </div>
              ) : branches.length === 0 ? (
                <div
                  className="rounded-3xl border p-4 text-sm"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                    color: textMuted,
                  }}
                >
                  No hay sucursales creadas.
                </div>
              ) : (
                <div
                  className="rounded-3xl border p-4"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                  }}
                >
                  <div className="mb-2 flex items-center gap-2">
                    <GitBranch size={16} style={{ color: textMuted }} />
                    <p
                      className="text-xs font-semibold uppercase tracking-[0.16em]"
                      style={{ color: textMuted }}
                    >
                      Sucursal activa
                    </p>
                  </div>

                  {showBranchSelector ? (
                    <Select
                      value={selectedBranchId}
                      onChange={(e) => persistSelectedBranch(e.target.value)}
                      className="h-11 w-full rounded-2xl border px-4 text-sm outline-none transition"
                      style={{
                        background: cardBg,
                        borderColor: sidebarBorder,
                        color: textMain,
                      }}
                    >
                      {branches.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  ) : hasSingleBranch ? (
                    <div
                      className="flex h-11 items-center rounded-2xl border px-4 text-sm font-medium"
                      style={{
                        background: cardBg,
                        borderColor: sidebarBorder,
                        color: textMain,
                      }}
                    >
                      {selectedBranchName || branches[0]?.name || "Sucursal"}
                    </div>
                  ) : null}

                  <p className="mt-3 text-xs" style={{ color: textMuted }}>
                    Lo que veas en agenda, staff y servicios dependerá de esta
                    sucursal.
                  </p>
                </div>
              )}
            </div>

            <div className="hidden">
              <div
                className="mb-3 px-3 text-[11px] font-semibold uppercase tracking-[0.18em]"
                style={{ color: textMuted }}
              >
                Navegación
              </div>

              <nav className="space-y-1.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const fullHref = `/dashboard/${slug}${item.href}`;
                  const active = isItemActive(fullHref);
                  const hasAccent = Boolean(item.accent);

                  const itemBackground = active
                    ? "var(--text-main)"
                    : hasAccent
                    ? "linear-gradient(135deg, rgba(37,99,235,0.08), rgba(168,85,247,0.06))"
                    : "transparent";

                  const itemBorder = !active && hasAccent
                    ? "1px solid rgba(37,99,235,0.14)"
                    : "1px solid transparent";

                  const itemColor = active ? "var(--bg-card)" : textMuted;

                  const iconBackground = active
                    ? "rgba(255,255,255,0.14)"
                    : hasAccent
                    ? "linear-gradient(135deg, rgba(37,99,235,0.16), rgba(168,85,247,0.14))"
                    : softBg;

                  const iconColor = active
                    ? "var(--bg-card)"
                    : hasAccent
                    ? "#2563eb"
                    : textMuted;

                  const iconShadow =
                    !active && hasAccent
                      ? "0 8px 18px rgba(37,99,235,0.12)"
                      : "none";

                  return (
                    <Link
                      key={item.label}
                      href={fullHref}
                      className={clsx(
                        "group flex items-center justify-between rounded-2xl px-3.5 py-3 text-sm font-medium transition-all",
                        active ? "shadow-sm" : ""
                      )}
                      style={{
                        background: itemBackground,
                        color: itemColor,
                        border: itemBorder,
                        boxShadow:
                          !active && hasAccent
                            ? "0 8px 24px rgba(37,99,235,0.04)"
                            : "none",
                      }}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className="flex h-9 w-9 items-center justify-center rounded-xl transition-all"
                          style={{
                            background: iconBackground,
                            color: iconColor,
                            boxShadow: iconShadow,
                          }}
                        >
                          <Icon size={18} />
                        </div>
                        <span>{item.href === "/customers" && isPacientes ? "Pacientes" : item.label}</span>
                      </div>

                      <ChevronRight
                        size={16}
                        className={clsx(
                          "transition-opacity",
                          active ? "opacity-100" : "opacity-0 group-hover:opacity-50"
                        )}
                      />
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="hidden">
              <div
                className="rounded-3xl border p-4"
                style={{
                  background: softBg,
                  borderColor: sidebarBorder,
                }}
              >
                <p
                  className="text-xs font-semibold uppercase tracking-[0.16em]"
                  style={{ color: textMuted }}
                >
                  Negocio activo
                </p>
                <p
                  className="mt-2 truncate text-sm font-semibold"
                  style={{ color: textMain }}
                >
                  {slug}
                </p>
                <p className="mt-1 text-sm" style={{ color: textMuted }}>
                  Administra métricas, clientes, campañas, agenda y
                  configuración del negocio.
                </p>
              </div>
            </div>
          </div>
        </aside>

        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 xl:hidden">
            <button
              type="button"
              aria-label="Cerrar menu"
              className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm"
              onClick={() => setMobileMenuOpen(false)}
            />

            <aside
              className="absolute left-0 top-0 flex h-full w-[min(88vw,340px)] flex-col border-r shadow-2xl"
              style={{
                background: sidebarBg,
                borderColor: sidebarBorder,
              }}
            >
              <div
                className="flex items-center justify-between border-b px-5 py-4"
                style={{ borderColor: sidebarBorder }}
              >
                <div className="flex items-center gap-3">
                  <img
                    src={isNocturno ? "/orbyx-mark-dark.png" : "/orbyx-mark.png"}
                    alt="Orbyx"
                    className="h-10 w-10 shrink-0"
                  />
                  <div>
                    <h2
                      className="text-base font-semibold tracking-tight"
                      style={{ color: textMain }}
                    >
                      Orbyx
                    </h2>
                    <p className="text-xs" style={{ color: textMuted }}>
                      Panel de negocio
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="Cerrar menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl border transition"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                    color: textMain,
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-5">
                {/* "Principal" (sucursal, se ve como selector con flechita)
                    va arriba del todo, junto a la navegación. "Activaciones"
                    (widget de estado), el badge de plan y "copiar enlace" ya
                    no viven acá — están siempre visibles en el header. */}
                <div className="mb-4 flex flex-wrap items-center gap-2 border-b pb-4" style={{ borderColor: sidebarBorder }}>
                  <BranchSelectorBlock compact />
                </div>

                <NavLinks onNavigate={() => setMobileMenuOpen(false)} />
              </div>

              <div className="space-y-2 border-t p-4" style={{ borderColor: sidebarBorder }}>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-medium text-rose-400 transition hover:!border-rose-400/40 hover:!bg-rose-500/10"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                  }}
                >
                  <LogOut size={17} />
                  Cerrar sesión
                </button>
              </div>
            </aside>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header
            className="sticky top-0 z-30 border-b backdrop-blur"
            style={{
              background:
                theme === "nocturno"
                  ? "rgba(17,24,39,0.88)"
                  : "rgba(255,255,255,0.88)",
              borderColor: sidebarBorder,
            }}
          >
            <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-2 px-3 py-2 sm:gap-3 sm:px-5 sm:py-3 lg:px-8 xl:px-10">
              <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  aria-label="Abrir menu"
                  onClick={() => setMobileMenuOpen(true)}
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition md:inline-flex xl:hidden sm:h-11 sm:w-11"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                    color: textMain,
                  }}
                >
                  <Menu size={20} />
                </button>

                <div className="min-w-0">
                <p
                  className="text-[9px] font-semibold uppercase tracking-[0.18em] sm:text-xs"
                  style={{ color: textMuted }}
                >
                  Dashboard
                </p>
                <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-2 sm:mt-1 sm:gap-3">
                  <h2
                    className="line-clamp-2 break-words text-base font-semibold leading-tight tracking-tight sm:truncate sm:text-xl"
                    style={{ color: textMain }}
                  >
                    {businessName || slug || "Gestión del negocio"}
                  </h2>
                  {plan ? (
                    <span
                      className={clsx(
                        "orbyx-plan-badge inline-flex h-6 shrink-0 items-center rounded-md border px-2 text-[10px] font-semibold sm:h-8 sm:px-3 sm:text-sm",
                        trialPillState === "urgent" && "orbyx-trial-banner-blink"
                      )}
                      style={
                        trialPillState
                          ? {
                              borderColor: "transparent",
                              background: trialPillState === "urgent" ? TRIAL_URGENT_BG : TRIAL_WARNING_BG,
                              color: "#ffffff",
                            }
                          : {
                              borderColor: isNocturno ? planBadgeStyle.borderDark : planBadgeStyle.borderLight,
                              background: isNocturno ? planBadgeStyle.bgDark : planBadgeStyle.bgLight,
                              color: isNocturno ? planBadgeStyle.textDark : planBadgeStyle.textLight,
                            }
                      }
                    >
                      {trialPillState ? `${planLabel} · ${trialPillSuffix}` : `Plan ${planLabel}`}
                    </span>
                  ) : null}
                </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                <div ref={moreMenuRef} className="relative sm:hidden">
                  <button
                    ref={moreMenuTriggerRef}
                    type="button"
                    aria-label="Acciones rápidas"
                    aria-haspopup="menu"
                    aria-expanded={moreMenuOpen}
                    onClick={() => setMoreMenuOpen((prev) => !prev)}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition"
                    style={{
                      background: moreMenuOpen ? "rgba(37,99,235,0.08)" : softBg,
                      borderColor: moreMenuOpen ? "rgba(37,99,235,0.40)" : sidebarBorder,
                      color: textMain,
                    }}
                  >
                    <MoreHorizontal size={18} />
                  </button>

                  {moreMenuOpen ? (
                    <div
                      role="menu"
                      className="fixed left-4 right-4 z-50 overflow-hidden rounded-2xl border"
                      style={{
                        top: moreMenuMobileTop !== null ? `${moreMenuMobileTop}px` : undefined,
                        background: dropdownBg,
                        borderColor: sidebarBorder,
                        boxShadow:
                          "0 12px 40px -8px rgba(0,0,0,0.28), 0 4px 16px -4px rgba(0,0,0,0.18)",
                      }}
                    >
                      {slug ? (
                        <a
                          href={`/${slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          role="menuitem"
                          onClick={() => setMoreMenuOpen(false)}
                          className="flex w-full items-center gap-2.5 px-4 py-3 text-left text-sm font-semibold transition hover:bg-black/5"
                          style={{ color: "var(--accent-solid, #2563eb)" }}
                        >
                          <ExternalLink size={16} />
                          Ver mi página pública
                        </a>
                      ) : null}
                      {slug ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            void copyPublicUrl();
                            setMoreMenuOpen(false);
                          }}
                          className="flex w-full items-center gap-2.5 border-t px-4 py-3 text-left text-sm font-medium transition hover:bg-black/5"
                          style={{ color: textMain, borderColor: sidebarBorder }}
                        >
                          <Link2 size={16} />
                          Copiar URL pública
                        </button>
                      ) : null}
                      {slug ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            void openQrModal();
                          }}
                          className="flex w-full items-center gap-2.5 border-t px-4 py-3 text-left text-sm font-medium transition hover:bg-black/5"
                          style={{ color: textMain, borderColor: sidebarBorder }}
                        >
                          <QrCode size={16} />
                          Generar QR
                        </button>
                      ) : null}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          toggleTheme();
                          setMoreMenuOpen(false);
                        }}
                        className="flex w-full items-center gap-2.5 border-t px-4 py-3 text-left text-sm font-medium transition hover:bg-black/5"
                        style={{ color: textMain, borderColor: sidebarBorder }}
                      >
                        {mounted && theme === "nocturno" ? <Sun size={16} /> : <Moon size={16} />}
                        {mounted && theme === "nocturno" ? "Cambiar a clásico" : "Cambiar a nocturno"}
                      </button>
                    </div>
                  ) : null}
                </div>

                {slug ? (
                  <a
                    href={`/${slug}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Ver mi página pública"
                    title="Ver mi página pública"
                    className="hidden h-9 shrink-0 items-center justify-center gap-1.5 rounded-2xl border px-2.5 text-xs font-semibold transition hover:brightness-110 sm:inline-flex sm:h-11 sm:px-3 sm:text-sm"
                    style={{
                      background: "var(--accent-solid, #2563eb)",
                      borderColor: "var(--accent-solid, #2563eb)",
                      color: "#ffffff",
                    }}
                  >
                    <ExternalLink size={16} />
                    <span className="hidden lg:inline">Ver mi página</span>
                  </a>
                ) : null}

                {slug ? (
                  <button
                    type="button"
                    onClick={copyPublicUrl}
                    aria-label="Copiar URL pública"
                    title={`Copiar ${publicUrl}`}
                    className="hidden h-9 shrink-0 items-center justify-center gap-1.5 rounded-2xl border px-2.5 text-xs font-semibold transition sm:inline-flex sm:h-11 sm:px-3 sm:text-sm"
                    style={{
                      background: copiedPublicUrl ? "rgba(16,185,129,0.12)" : softBg,
                      borderColor: copiedPublicUrl ? "rgba(16,185,129,0.45)" : sidebarBorder,
                      color: copiedPublicUrl ? "rgb(16 185 129)" : textMain,
                    }}
                  >
                    {copiedPublicUrl ? <Check size={16} /> : <Link2 size={16} />}
                    <span className="hidden max-w-[140px] truncate lg:inline">
                      {copiedPublicUrl ? "URL copiada" : `orbyx.cl/${slug}`}
                    </span>
                  </button>
                ) : null}

                {slug ? (
                  <button
                    type="button"
                    onClick={openQrModal}
                    aria-label="Generar QR de la página pública"
                    title="Generar QR"
                    className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition sm:inline-flex sm:h-11 sm:w-11"
                    style={{
                      background: softBg,
                      borderColor: sidebarBorder,
                      color: textMain,
                    }}
                  >
                    <QrCode size={16} />
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={
                    mounted
                      ? theme === "clasico"
                        ? "Cambiar a nocturno"
                        : "Cambiar a clásico"
                      : "Cambiar tema"
                  }
                  title={
                    mounted
                      ? theme === "clasico"
                        ? "Cambiar a nocturno"
                        : "Cambiar a clásico"
                      : "Cambiar tema"
                  }
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition sm:inline-flex sm:h-11 sm:w-11"
                  style={{
                    background: softBg,
                    borderColor: sidebarBorder,
                    color: textMain,
                  }}
                >
                  {mounted ? (
                    theme === "clasico" ? (
                      <Moon size={16} />
                    ) : (
                      <Sun size={16} />
                    )
                  ) : (
                    <Moon size={16} />
                  )}
                </button>

                {/* "Activaciones" (2026-09-29): antes vivía en el sidebar
                    mobile (y como pill con texto junto al nombre en >=768px).
                    Ahora es un solo botón de ícono en esta fila, con el
                    mismo tamaño/estilo que los demás, y reutiliza el
                    accountStatus que este layout ya cargó -- sin fetch
                    propio, así aparece de inmediato. */}
                {tenantId ? (
                  <AccountStatusWidget
                    tenantId={tenantId}
                    slug={slug}
                    isNocturno={isNocturno}
                    isOwnerOrAdmin={isOwnerOrAdmin}
                    status={accountStatus}
                    triggerClassName="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border transition sm:h-11 sm:w-11"
                    neutralTriggerStyle={{
                      background: softBg,
                      borderColor: sidebarBorder,
                      color: textMain,
                    }}
                  />
                ) : null}

                <div ref={notifPanelRef} className="relative">
                  <button
                    ref={notifTriggerRef}
                    type="button"
                    aria-label="Notificaciones"
                    onClick={() => {
                      setNotifPanelOpen((prev) => !prev);
                      if (!notifPanelOpen) {
                        setNotifications((prev) =>
                          prev.map((n) => ({ ...n, read: true }))
                        );
                      }
                    }}
                    className="relative inline-flex h-9 w-9 items-center justify-center rounded-2xl border transition sm:h-11 sm:w-11"
                    style={{
                      background: notifPanelOpen ? "rgba(37,99,235,0.08)" : softBg,
                      borderColor: notifPanelOpen
                        ? "rgba(37,99,235,0.40)"
                        : sidebarBorder,
                      color: textMain,
                    }}
                  >
                    <Bell size={18} />
                    {unreadNotifCount > 0 ? (
                      <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white">
                        {unreadNotifCount > 9 ? "9+" : unreadNotifCount}
                      </span>
                    ) : null}
                  </button>

                  {notifPanelOpen ? (
                    <div
                      className="fixed left-4 right-4 z-50 max-h-[70vh] w-auto overflow-hidden rounded-2xl border sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+8px)] sm:max-h-none sm:w-[min(20rem,calc(100vw-2rem))]"
                      style={{
                        top: notifMobileTop !== null ? `${notifMobileTop}px` : undefined,
                        background: dropdownBg,
                        borderColor: sidebarBorder,
                        boxShadow:
                          "0 12px 40px -8px rgba(0,0,0,0.28), 0 4px 16px -4px rgba(0,0,0,0.18)",
                      }}
                    >
                      <div className="px-4 pb-2 pt-3">
                        <p
                          className="text-xs font-semibold uppercase tracking-[0.16em]"
                          style={{ color: textMuted }}
                        >
                          Notificaciones
                        </p>
                      </div>
                      <div className="max-h-80 overflow-y-auto">
                        {groupedNotifications.length === 0 ? (
                          <p
                            className="px-4 pb-4 text-sm"
                            style={{ color: textMuted }}
                          >
                            Sin notificaciones por ahora.
                          </p>
                        ) : (
                          groupedNotifications.map((group) => (
                            <div key={group.key}>
                              <p
                                className="px-4 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em]"
                                style={{ color: textMuted, background: softBg }}
                              >
                                {group.label}
                              </p>
                              {group.items.map((n) => (
                                <div
                                  key={n.id}
                                  className="border-t px-4 py-3"
                                  style={{
                                    borderColor: sidebarBorder,
                                    cursor:
                                      n.type === "deposit_receipt" || n.type === "new_review"
                                        ? "pointer"
                                        : "default",
                                  }}
                                  onClick={() => {
                                    if (n.type === "deposit_receipt") {
                                      setNotifPanelOpen(false);
                                      router.push(`/dashboard/${slug}/agenda?openDeposits=1`);
                                      return;
                                    }
                                    if (n.type === "new_review") {
                                      setNotifPanelOpen(false);
                                      router.push(`/dashboard/${slug}/reviews`);
                                    }
                                  }}
                                >
                                  <p
                                    className="text-sm font-semibold"
                                    style={{ color: textMain }}
                                  >
                                    {n.type === "new_booking"
                                      ? "Nueva reserva"
                                      : n.type === "canceled"
                                      ? "Cita cancelada"
                                      : n.type === "deposit_receipt"
                                      ? "Depósito para revisar"
                                      : n.type === "new_review"
                                      ? "Nueva reseña"
                                      : "Nuevo comentario en reserva"}
                                  </p>
                                  <p
                                    className="mt-0.5 text-xs"
                                    style={{ color: textMuted }}
                                  >
                                    {n.customerName} · {n.serviceName} ·{" "}
                                    {formatNotifTime(n.startAt)}
                                  </p>
                                </div>
                              ))}
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div ref={userMenuRef} className="relative border-l pl-2 sm:pl-3" style={{ borderColor: sidebarBorder }}>
                  <button
                    ref={userMenuTriggerRef}
                    type="button"
                    onClick={() => setUserMenuOpen((prev) => !prev)}
                    className="flex items-center gap-2 rounded-2xl px-1 py-1 text-left transition sm:gap-3"
                    style={{ background: userMenuOpen ? softBg : "transparent" }}
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[linear-gradient(135deg,rgb(37,99,235),rgb(79,70,229))] text-[10px] font-bold text-white sm:h-10 sm:w-10 sm:text-xs">
                      {currentUserLabel
                        ? currentUserLabel.slice(0, 2).toUpperCase()
                        : slug.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="hidden min-w-0 sm:block">
                      <p className="truncate text-sm font-semibold" style={{ color: textMain }}>
                        {currentUserLabel || "Usuario"}
                      </p>
                      <p className="truncate text-xs" style={{ color: textMuted }}>
                        {ROLE_LABEL[memberRole] || (memberLoaded ? memberRole : "")}
                      </p>
                    </div>
                  </button>

                  {userMenuOpen ? (
                    <div
                      className="fixed left-4 right-4 z-50 overflow-hidden rounded-2xl border sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-64"
                      style={{
                        top: userMenuMobileTop !== null ? `${userMenuMobileTop}px` : undefined,
                        background: dropdownBg,
                        borderColor: sidebarBorder,
                        boxShadow:
                          "0 12px 40px -8px rgba(0,0,0,0.28), 0 4px 16px -4px rgba(0,0,0,0.18)",
                      }}
                    >
                      <div className="border-b px-4 py-3" style={{ borderColor: sidebarBorder }}>
                        <p className="truncate text-sm font-semibold" style={{ color: textMain }}>
                          {currentUserLabel || "Usuario"}
                        </p>
                        <p className="truncate text-xs" style={{ color: textMuted }}>
                          {currentUserEmail || "—"}
                        </p>
                      </div>
                      {isOwnerOrAdmin ? (
                        <Link
                          href={`/dashboard/${slug}/configuracion`}
                          onClick={() => setUserMenuOpen(false)}
                          className="flex items-center gap-2.5 px-4 py-3 text-sm font-medium transition hover:bg-black/5"
                          style={{ color: textMain }}
                        >
                          <Settings size={16} />
                          Configuración
                        </Link>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </header>

          {/* Aviso de cobro en todas las páginas: durante la gracia (rojo) o
              antes del próximo cobro (discreto). Reemplaza al de prueba. */}
          {billingNotice ? (
            <div
              className={clsx(
                "flex flex-wrap items-center justify-center gap-2 px-4 text-center text-sm font-medium sm:gap-3",
                billingNotice.type === "grace" ? "py-2.5 text-white" : "border-b py-1.5"
              )}
              style={
                billingNotice.type === "grace"
                  ? { background: TRIAL_URGENT_BG }
                  : { borderColor: "var(--border-color)", color: textMuted }
              }
              role="status"
            >
              <span>{billingNotice.message}</span>
              {isOwnerOrAdmin && billingNotice.type === "grace" && !isBillingPage ? (
                <Link
                  href={`/dashboard/${slug}/billing#billing-flow-action`}
                  className="inline-flex h-8 shrink-0 items-center justify-center rounded-xl bg-white/20 px-3 text-xs font-semibold text-white transition hover:bg-white/30"
                >
                  {billingNotice.button_label}
                </Link>
              ) : null}
            </div>
          ) : null}

          {showTrialBanner && billingNotice?.type !== "grace" ? (
            <div
              className={clsx(
                "flex flex-wrap items-center justify-center gap-2 px-4 py-2.5 text-center text-sm font-medium text-white sm:gap-3",
                trialBannerBlinking && "orbyx-trial-banner-blink"
              )}
              style={{
                background: trialBannerBlinking ? TRIAL_URGENT_BG : TRIAL_WARNING_BG,
              }}
              role="status"
            >
              <span>{trialBannerMessage}</span>
              <Link
                href={`/dashboard/${slug}/billing#billing-flow-action`}
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-xl bg-white/20 px-3 text-xs font-semibold text-white transition hover:bg-white/30"
              >
                Inscribir tarjeta
              </Link>
            </div>
          ) : null}

          <main className="flex-1">
            <div className="mx-auto w-full max-w-[1600px] px-3 pb-24 pt-4 sm:px-5 sm:pb-6 sm:pt-6 lg:px-8 xl:px-10 2xl:px-12">
              {isAccountBlocked ? (
                <div
                  className="mx-auto mt-10 max-w-lg rounded-3xl border p-8 text-center"
                  style={{ borderColor: "rgba(244,63,94,0.4)", background: "rgba(244,63,94,0.08)" }}
                >
                  <h2 className="text-lg font-semibold" style={{ color: textMain }}>
                    {accountStatus?.blocked_reason === "paused" ? "Tu cuenta está pausada" : "Tu cuenta está en modo limitado"}
                  </h2>
                  <p className="mt-2 text-sm" style={{ color: textMuted }}>
                    {accountStatus?.blocked_reason === "paused"
                      ? "Tu cuenta fue pausada temporalmente por Orbyx. Contacta a soporte para más información."
                      : accountStatus?.blocked_reason === "trial_expired"
                      ? `Tu trial gratuito terminó${
                          blockedDiasVencido != null
                            ? ` hace ${blockedDiasVencido} día${blockedDiasVencido === 1 ? "" : "s"}`
                            : ""
                        } y todavía no tienes un método de pago activo. Inscribe una tarjeta para recuperar el acceso completo al panel.`
                      : accountStatus?.payment_failed
                      ? "No pudimos cobrar tu plan y se cumplieron los 3 días de plazo. Paga o cambia tu tarjeta para recuperar el acceso completo al panel."
                      : "Tu plan venció y no tiene un cobro activo. Paga o inscribe una tarjeta para recuperar el acceso completo al panel."}
                  </p>
                  {accountStatus?.blocked_reason !== "paused" ? (
                    <Link
                      href={`/dashboard/${slug}/billing`}
                      className="mt-5 inline-flex h-11 items-center justify-center rounded-2xl px-5 text-sm font-semibold text-white"
                      style={{ background: "linear-gradient(135deg, rgb(37,99,235), rgb(14,165,233))" }}
                    >
                      Pagar o inscribir tarjeta
                    </Link>
                  ) : null}
                </div>
              ) : (
                <PermissionsProvider
                  value={{
                    role: memberRole,
                    permissions: memberPermissions,
                    loaded: memberLoaded,
                    isOwnerOrAdmin,
                  }}
                >
                  <AccountStatusProvider value={accountStatus}>
                    {isOwnerOrAdmin && accountStatus?.missing_card_warning && !accountStatus.blocked ? (
                      <div className="mb-4">
                        <Link
                          href={`/dashboard/${slug}/billing`}
                          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition hover:brightness-110"
                          style={{
                            borderColor: "rgba(245,158,11,0.5)",
                            background: "rgba(245,158,11,0.10)",
                            color: "#d97706",
                          }}
                        >
                          <span className="relative flex h-2.5 w-2.5 shrink-0">
                            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
                          </span>
                          <span className="min-w-0">
                            Te falta una tarjeta: tu renovación es{" "}
                            {accountStatus.missing_card_warning.days_until_renewal <= 0
                              ? "hoy"
                              : accountStatus.missing_card_warning.days_until_renewal === 1
                              ? "mañana"
                              : `en ${accountStatus.missing_card_warning.days_until_renewal} días`}
                            <span className="block text-xs font-medium opacity-80">
                              Toca para inscribirla y no perder el acceso a tu negocio.
                            </span>
                          </span>
                        </Link>
                      </div>
                    ) : null}
                    {isOwnerOrAdmin && contactNotices.length > 0 ? (
                      <div className="mb-4 space-y-2">
                        {contactNotices.map((notice) => (
                          <Link
                            key={notice.key}
                            href={notice.href}
                            className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition hover:brightness-110"
                            style={{
                              borderColor: "rgba(239,68,68,0.45)",
                              background: "rgba(239,68,68,0.10)",
                              color: "#ef4444",
                            }}
                          >
                            <span className="relative flex h-2.5 w-2.5 shrink-0">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-70 motion-reduce:animate-none" />
                              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
                            </span>
                            <span className="min-w-0">
                              Falta completar: {notice.text}
                              <span className="block text-xs font-medium opacity-80">
                                Toca para completarlo. Sin esto no aparecerá en los correos de reserva.
                              </span>
                            </span>
                          </Link>
                        ))}
                      </div>
                    ) : null}
                    {currentModuleDenied ? (
                      <div
                        className="mx-auto mt-10 max-w-lg rounded-3xl border p-8 text-center"
                        style={{ borderColor: "var(--border-color)", background: "var(--bg-card)" }}
                      >
                        <h2 className="text-lg font-semibold" style={{ color: textMain }}>
                          No tienes acceso a esta sección
                        </h2>
                        <p className="mt-2 text-sm" style={{ color: textMuted }}>
                          El administrador de tu negocio no te dio permiso para ver este módulo. Si lo necesitas, pídele que lo habilite en Configuración → Equipo.
                        </p>
                        {firstAllowedHref !== null ? (
                          <Link
                            href={`/dashboard/${slug}${firstAllowedHref}`}
                            className="mt-5 inline-flex h-11 items-center justify-center rounded-2xl px-5 text-sm font-semibold text-white"
                            style={{ background: "linear-gradient(135deg, rgb(37,99,235), rgb(14,165,233))" }}
                          >
                            Ir a una sección disponible
                          </Link>
                        ) : null}
                      </div>
                    ) : (
                      children
                    )}
                  </AccountStatusProvider>
                </PermissionsProvider>
              )}
            </div>
          </main>

          {isAccountBlocked ? null : <InstallAppBanner />}
        </div>
      </div>

      {/* Barra de navegación inferior — solo celulares (<768px). Reemplaza al
          menú hamburguesa como acceso principal a la navegación en ese rango
          (ver botón "Más", que abre el mismo drawer `mobileMenuOpen`); desde
          768px hacia arriba sigue existiendo el hamburguesa de siempre. */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex items-stretch border-t md:hidden"
        style={{
          background: isNocturno ? "rgba(17,24,39,0.94)" : "rgba(255,255,255,0.94)",
          borderColor: sidebarBorder,
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
      >
        {[
          { label: "Agenda", href: "/agenda", icon: CalendarDays },
          { label: isPacientes ? "Pacientes" : "Clientes", href: "/customers", icon: Users },
          { label: "Reseñas", href: "/reviews", icon: Star },
          { label: "Mi Negocio", href: "/business", icon: Briefcase },
        ]
          .filter((item) => isOwnerOrAdmin || getModuleAccess(item.href) !== false)
          .map((item) => {
            const Icon = item.icon;
            const fullHref = `/dashboard/${slug}${item.href}`;
            const active = isItemActive(fullHref);
            return (
              <Link
                key={item.href}
                href={fullHref}
                className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium"
                style={{ color: active ? "#3B82F6" : textMuted }}
              >
                <span className="relative inline-flex">
                  <Icon size={20} />
                  {item.href === "/business" ? <ContactMissingDot className="-right-1.5 -top-1" /> : null}
                </span>
                {item.label}
              </Link>
            );
          })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Más opciones"
          className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium"
          style={{ color: mobileMenuOpen ? "#3B82F6" : textMuted }}
        >
          <span className="relative inline-flex">
            <MoreHorizontal size={20} />
            <ContactMissingDot className="-right-1.5 -top-1" />
          </span>
          Más
        </button>
      </nav>

      {mounted && typeof window !== "undefined" && tenantId
        ? createPortal(
            <WelcomeModal
              tenantId={tenantId}
              open={showWelcomeModal}
              onDismiss={() => setWelcomeDismissedLocally(true)}
            />,
            document.body
          )
        : null}

      {mounted && typeof window !== "undefined" && toasts.length > 0
        ? createPortal(
            <div
              style={{
                position: "fixed",
                bottom: 24,
                right: 24,
                zIndex: 9999,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className="relative w-80 rounded-2xl border px-4 py-3 pr-8"
                  style={{
                    background: dropdownBg,
                    borderColor: sidebarBorder,
                    boxShadow: "0 12px 30px -10px rgba(0,0,0,0.35)",
                    animation: "orbyxToastIn 200ms ease-out",
                  }}
                >
                  <button
                    type="button"
                    aria-label="Cerrar notificación"
                    onClick={() =>
                      setToasts((prev) =>
                        prev.filter((toast) => toast.id !== t.id)
                      )
                    }
                    className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full text-xs leading-none transition"
                    style={{ color: textMuted }}
                  >
                    ×
                  </button>
                  <p
                    className="text-sm font-semibold"
                    style={{ color: textMain }}
                  >
                    {t.type === "new_review" ? "Nueva reseña" : "Nueva reserva"}
                  </p>
                  <p className="mt-0.5 text-xs" style={{ color: textMuted }}>
                    {t.customerName} · {t.serviceName} ·{" "}
                    {formatNotifTime(t.startAt)}
                  </p>
                </div>
              ))}
            </div>,
            document.body
          )
        : null}

      {mounted && typeof window !== "undefined" && showQrModal
        ? createPortal(
            <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
              <button
                type="button"
                aria-label="Cerrar"
                className="absolute inset-0 bg-slate-950/55 backdrop-blur-sm"
                onClick={() => setShowQrModal(false)}
              />

              <div
                className="relative w-full max-w-sm rounded-3xl border p-6 text-center shadow-2xl"
                style={{ background: dropdownBg, borderColor: sidebarBorder }}
              >
                <button
                  type="button"
                  aria-label="Cerrar"
                  onClick={() => setShowQrModal(false)}
                  className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition"
                  style={{ color: textMuted }}
                >
                  ×
                </button>

                <p className="text-sm font-semibold" style={{ color: textMain }}>
                  QR de tu página de reservas
                </p>
                <p className="mt-1 text-xs" style={{ color: textMuted }}>
                  {publicUrl}
                </p>

                <div className="mt-4 flex items-center justify-center">
                  {qrError ? (
                    <p className="py-10 text-sm text-rose-500">{qrError}</p>
                  ) : qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`Código QR de ${publicUrl}`}
                      className="h-64 w-64 rounded-2xl border p-2"
                      style={{ borderColor: sidebarBorder, background: "#fff" }}
                    />
                  ) : (
                    <div className="flex h-64 w-64 items-center justify-center text-sm" style={{ color: textMuted }}>
                      Generando...
                    </div>
                  )}
                </div>

                {qrDataUrl ? (
                  <a
                    href={qrDataUrl}
                    download={`orbyx-qr-${slug}.png`}
                    className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-700"
                  >
                    <Download size={16} />
                    Descargar QR
                  </a>
                ) : null}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
