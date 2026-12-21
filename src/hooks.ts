import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api } from "./api/client";
import type {
  AuditPage,
  AdminRow,
  Analytics,
  Industry,
  IndustryInput,
  NotificationTemplate,
  PaymentsResponse,
  PlatformOverview,
  Tariff,
  TenantDetail,
  TenantNotification,
  TenantRow,
} from "./types";

export const useOverview = () =>
  useQuery<PlatformOverview>({
    queryKey: ["overview"],
    queryFn: async () => (await api.get("/api/platform/overview")).data,
  });

export const useTenants = (opts: {
  search?: string;
  status?: string;
  filter?: string;
  industryId?: string;
  tariffId?: string;
  includeDeleted?: boolean;
  sort?: string;
}) =>
  useQuery<TenantRow[]>({
    queryKey: [
      "tenants",
      opts.search,
      opts.status,
      opts.filter,
      opts.industryId,
      opts.tariffId,
      opts.includeDeleted,
      opts.sort,
    ],
    queryFn: async () =>
      (
        await api.get("/api/platform/tenants", {
          params: {
            search: opts.search || undefined,
            status: opts.status || undefined,
            filter: opts.filter || undefined,
            industryId: opts.industryId || undefined,
            tariffId: opts.tariffId || undefined,
            includeDeleted: opts.includeDeleted ? "1" : undefined,
            sort: opts.sort || undefined,
          },
        })
      ).data,
    // Новый фильтр/буква поиска — показываем прошлый список, без спиннера и «0».
    placeholderData: keepPreviousData,
  });

export const useTenant = (id: string | null) =>
  useQuery<TenantDetail>({
    queryKey: ["tenant", id],
    enabled: !!id,
    queryFn: async () => (await api.get(`/api/platform/tenants/${id}`)).data,
  });

export const useTariffs = () =>
  useQuery<Tariff[]>({
    queryKey: ["tariffs"],
    queryFn: async () => (await api.get("/api/platform/tariffs")).data,
  });

// ── Биллинг (Ч6): все счета онлайн+ручные, ручная отметка оплаты ──
export interface BillingInvoiceRow {
  id: string;
  tenantId: string;
  tenantName: string | null;
  amount: string;
  currency: string;
  periodMonths: number;
  bonusMonths?: number;
  status:
    | "draft"
    | "pending"
    | "paid"
    | "expired"
    | "cancelled"
    | "failed";
  provider: string;
  providerTransactionId: string | null;
  signatureValid: boolean;
  paidAt: string | null;
  paidUntil: string | null;
  createdAt: string;
  kind?: "subscription" | "addon";
  addonKey?: string | null;
  addonQty?: number | null;
  /** Ручная оплата: способ, комментарий и логин администратора (мигр.490). */
  manualMethod?: string | null;
  note?: string | null;
  adminLogin?: string | null;
}

export const useBillingInvoices = () =>
  useQuery<BillingInvoiceRow[]>({
    queryKey: ["billing-invoices"],
    queryFn: async () =>
      (await api.get("/api/platform/billing/invoices")).data,
  });

/** 1.3 Оплачено ≠ используется: превышения лимитов (ежедневная сверка). */
export interface LimitOverageRow {
  tenantId: string;
  tenantName: string | null;
  optionKey: string;
  paidQty: number | null;
  usedQty: number;
  overSince: string | null;
  blockedAt: string | null;
}

export const useLimitOverages = () =>
  useQuery<LimitOverageRow[]>({
    queryKey: ["billing-limit-overages"],
    queryFn: async () =>
      (await api.get("/api/platform/billing/limit-overages")).data,
    refetchInterval: 5 * 60_000,
  });

export interface BillingJournalRow {
  id: string;
  tenantId: string;
  event: string;
  title: string;
  amount: string | null;
  invoiceId: string | null;
  createdAt: string;
}

/** Журнал биллинга компании (оплаты/продления/докупки/смена тарифа). */
export const useBillingJournal = (tenantId: string | null) =>
  useQuery<BillingJournalRow[]>({
    queryKey: ["billing-journal", tenantId],
    enabled: !!tenantId,
    queryFn: async () =>
      (
        await api.get("/api/platform/billing/journal", {
          params: { tenantId },
        })
      ).data,
  });

export const useMarkManualPayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      tenantId: string;
      periodMonths: number;
      amount?: number | null;
      method?: string | null;
      note?: string | null;
    }) => (await api.post("/api/platform/billing/manual-payment", body)).data,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["tenant", v.tenantId] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
    },
  });
};

/** Способ ручной оплаты подписки. */
export type ManualMethod = "transfer" | "cash" | "card" | "free";

/** Итог ручной подписки с сервера (до сохранения). */
export interface ManualQuote {
  tenantId: string;
  tenantName: string;
  tariffId: string | null;
  tariffName: string | null;
  tariffChanged: boolean;
  currency: string;
  months: number;
  method: ManualMethod;
  /** Цена тарифа в месяц (с индивидуальной ценой). */
  monthly: number;
  /** Месяц по всем позициям: тариф + продлеваемые опции. */
  monthlyTotal?: number;
  /** Позиции счёта: тариф и опции на тот же срок со скидкой. */
  items?: Array<{
    type: "plan" | "addon" | "addon_auto" | "topup";
    code: string;
    label: string;
    quantity: number;
    months: number;
    unitPrice: number;
    subtotal: number;
    discount: number;
    total: number;
  }>;
  /** Опции с действующей предоплатой — в этот счёт не входят. */
  prepaidAddons?: Array<{ key: string; qty: number; paidUntil: string }>;
  /** Подключённые опции без цены в тарифе — в счёт не вошли. */
  unpricedAddons?: string[];
  discountPct: number;
  /** Месяцы в подарок за этот срок. */
  bonusMonths?: number;
  fullAmount: number;
  computedAmount: number;
  amount: number;
  customAmount: boolean;
  paidUntilBefore: string | null;
  startsFrom: string;
  paidUntilAfter: string;
  statusBefore: string;
  frozenManually: boolean;
}

export interface ManualSubscriptionInput {
  tenantId: string;
  tariffId?: string | null;
  periodMonths: number;
  method: ManualMethod;
  amount?: number | null;
  note?: string | null;
}

/**
 * Расчёт ручной подписки: сумма по тарифу со скидкой и новая дата «оплачено
 * до» — считает сервер (те же правила, что у оплаты клиентом). Пока меняются
 * поля, показываем прошлый итог, без мигания.
 */
export const useManualQuote = (
  input: Omit<ManualSubscriptionInput, "amount" | "note"> | null,
) =>
  useQuery<ManualQuote>({
    queryKey: ["manual-quote", input],
    enabled: !!input?.tenantId && (input?.periodMonths ?? 0) >= 1,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    queryFn: async () =>
      (await api.post("/api/platform/billing/manual-subscription/quote", input))
        .data,
  });

/** Всё, что показывает подписку/оплаты компании, — перечитать. */
const invalidateSubscription = (
  qc: ReturnType<typeof useQueryClient>,
  tenantId: string,
) => {
  for (const key of [
    ["tenants"],
    ["tenant", tenantId],
    ["payments", tenantId],
    ["billing-invoices"],
    ["billing-journal", tenantId],
    ["overview"],
    ["attention"],
    ["analytics"],
    ["audit"],
    ["manual-quote"],
  ]) {
    void qc.invalidateQueries({ queryKey: key });
  }
};

/** «Добавить подписку» вручную: тариф (необяз.) + срок + способ + сумма. */
export const useAddSubscription = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ManualSubscriptionInput) =>
      (await api.post("/api/platform/billing/manual-subscription", input))
        .data as { tenant: TenantRow; invoiceId: string; quote: ManualQuote },
    onSuccess: (_d, v) => invalidateSubscription(qc, v.tenantId),
  });
};

export interface BillingHealth {
  invalidSignatureLastHour: number;
  webhookLastHour: number;
  stuckPending: Array<{ invoiceId: string; tenantId: string; createdAt: string }>;
}

/** (4.2/4.3) Здоровье приёма вебхуков — для баннера-алерта в админке. */
export const useBillingHealth = () =>
  useQuery<BillingHealth>({
    queryKey: ["billing-health"],
    queryFn: async () =>
      (await api.get("/api/platform/billing/health")).data,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
  });

export interface UnverifiedEvent {
  eventId: string;
  receivedAt: string;
  paymentId: string | null;
  transactionId: string | null;
  webhookAmount: string | null;
  invoiceId: string | null;
  invoiceStatus: string | null;
  invoiceAmount: string | null;
  periodMonths: number | null;
  tenantId: string | null;
  tenantName: string | null;
}

/** (п.2) События вебхуков с непроверенной подписью — на ручное подтверждение. */
export const useUnverifiedEvents = () =>
  useQuery<UnverifiedEvent[]>({
    queryKey: ["billing-unverified"],
    queryFn: async () =>
      (await api.get("/api/platform/billing/unverified-events")).data,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
  });

/** (п.2) Подтвердить событие вручную → активировать подписку + аудит. */
export const useConfirmEvent = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: string) =>
      (await api.post(`/api/platform/billing/events/${eventId}/confirm`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["billing-unverified"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["billing-health"] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
    },
  });
};

/** Провести КОНКРЕТНЫЙ pending-счёт (оплата в Finik была, вебхук не зачислил). */
export const useMarkInvoicePaid = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (invoiceId: string) =>
      (await api.post(`/api/platform/billing/invoices/${invoiceId}/mark-paid`))
        .data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
    },
  });
};

export interface ModuleGroup {
  key: string;
  label: string;
  sections: Array<{ key: string; label: string; alwaysOn?: boolean; flag?: boolean }>;
}
export interface ModuleCatalog {
  groups: ModuleGroup[];
  addons: Array<{ key: string; label: string; unit: string }>;
}

/** Единый справочник модулей-пакетов и аддонов с бэка (единственный источник). */
export const useModuleCatalog = () =>
  useQuery<ModuleCatalog>({
    queryKey: ["module-catalog"],
    queryFn: async () =>
      (await api.get("/api/platform/module-catalog")).data,
    staleTime: 60 * 60_000,
  });

/** Общая инвалидация после действия над компанией. */
const useInvalidateTenant = () => {
  const qc = useQueryClient();
  return (id: string) => {
    void qc.invalidateQueries({ queryKey: ["tenant", id] });
    void qc.invalidateQueries({ queryKey: ["tenants"] });
    void qc.invalidateQueries({ queryKey: ["overview"] });
    void qc.invalidateQueries({ queryKey: ["attention"] });
  };
};

export const useSetStatus = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: { id: string; status: string }) =>
      (
        await api.patch(`/api/platform/tenants/${v.id}/status`, {
          status: v.status,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export interface TenantImpact {
  deals: number;
  clients: number;
  products: number;
  employees: number;
  files: number;
  purgeAfter: string | null;
}

export const useTenantImpact = (id: string | null, enabled: boolean) =>
  useQuery<TenantImpact>({
    queryKey: ["tenant-impact", id],
    enabled: enabled && !!id,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${id}/impact`)).data,
  });

export interface TenantDataVolume {
  totalRows: number;
  top: Array<{ table: string; rows: number }>;
}

export const useTenantDataVolume = (id: string | null, enabled: boolean) =>
  useQuery<TenantDataVolume>({
    queryKey: ["tenant-data-volume", id],
    enabled: enabled && !!id,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${id}/data-volume`)).data,
  });

export interface TenantInventory {
  totalQty: number;
  totalValue: number; // деньги в товаре (себестоимость FIFO)
  totalRetail: number; // потенциальная выручка (по цене продажи)
  productsInStock: number;
  top: Array<{ name: string; qty: number; value: number }>;
}

export const useTenantInventory = (id: string | null, enabled: boolean) =>
  useQuery<TenantInventory>({
    queryKey: ["tenant-inventory", id],
    enabled: enabled && !!id,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${id}/inventory`)).data,
  });

export const useSoftDeleteTenant = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: {
      id: string;
      reason: string;
      confirmSlug: string;
    }) =>
      (
        await api.post(`/api/platform/tenants/${v.id}/soft-delete`, {
          reason: v.reason,
          confirmSlug: v.confirmSlug,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export const useRestoreTenant = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: { id: string }) =>
      (await api.post(`/api/platform/tenants/${v.id}/restore`)).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export const usePurgeTestTenant = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: { id: string; confirmSlug: string }) =>
      (
        await api.post(`/api/platform/tenants/${v.id}/purge-test`, {
          confirmSlug: v.confirmSlug,
        })
      ).data as { totalRows: number },
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export const useExtendTrial = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: { id: string; days: number }) =>
      (
        await api.patch(`/api/platform/tenants/${v.id}/trial`, {
          days: v.days,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export const useSetTariff = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: { id: string; tariffId: string }) =>
      (
        await api.patch(`/api/platform/tenants/${v.id}/tariff`, {
          tariffId: v.tariffId,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export const useSetTest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; isTest: boolean }) =>
      (await api.patch(`/api/platform/tenants/${v.id}/test`, { isTest: v.isTest }))
        .data as TenantRow,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["analytics"] });
    },
  });
};

export const useSetContacts = () => {
  const invalidate = useInvalidateTenant();
  return useMutation({
    mutationFn: async (v: {
      id: string;
      contactPhone: string;
      contactEmail: string;
    }) =>
      (
        await api.patch(`/api/platform/tenants/${v.id}/contacts`, {
          contactPhone: v.contactPhone,
          contactEmail: v.contactEmail,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidate(v.id),
  });
};

export interface CreateTenantResult {
  tenant: TenantRow;
  login: string;
  tempPassword: string;
  trialEndsAt: string;
}

/** Проверка slug на лету (не хук — вызывается из формы с дебаунсом). */
export const checkSlug = async (
  slug: string,
): Promise<{ slug: string; available: boolean }> =>
  (await api.get("/api/platform/slug-check", { params: { slug } })).data;

export const useCreateTenant = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      companyName: string;
      slug?: string;
      tariffId?: string;
      ownerName: string;
      ownerPhone: string;
      ownerEmail: string;
      trialDays?: number;
      isTest?: boolean;
    }) =>
      (await api.post("/api/platform/tenants", input)).data as CreateTenantResult,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tenants"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
};

// ── Уведомления клиентам ────────────────────────────────────────────────────

export const useTemplates = () =>
  useQuery<NotificationTemplate[]>({
    queryKey: ["templates"],
    queryFn: async () => (await api.get("/api/platform/templates")).data,
  });

export const useUpdateTemplate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      key: string;
      title?: string;
      body?: string;
      enabled?: boolean;
    }) =>
      (await api.patch(`/api/platform/templates/${v.key}`, v))
        .data as NotificationTemplate,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["templates"] }),
  });
};

export const useNotifications = (tenantId?: string | null) =>
  useQuery<TenantNotification[]>({
    queryKey: ["notifications", tenantId],
    enabled: !!tenantId,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${tenantId}/notifications`)).data,
  });

export const useSendReminder = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; type: string }) =>
      (await api.post(`/api/platform/tenants/${v.id}/notify`, { type: v.type }))
        .data as { status: string; detail?: string },
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["notifications", v.id] });
      void qc.invalidateQueries({ queryKey: ["audit", v.id] });
    },
  });
};

// ── Аналитика / индив.цена / массовые действия (P5) ─────────────────────────

export const useAnalytics = () =>
  useQuery<Analytics>({
    queryKey: ["analytics"],
    queryFn: async () => (await api.get("/api/platform/analytics")).data,
  });

export const useSetPriceOverride = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; price: number | null }) =>
      (await api.patch(`/api/platform/tenants/${v.id}/price`, { price: v.price }))
        .data as TenantRow,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
};

export const useSetTenantAddons = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; addons: Record<string, number> }) =>
      (await api.patch(`/api/platform/tenants/${v.id}/addons`, v.addons)).data,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
    },
  });
};

export const useSetTenantModules = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      id: string;
      modules: Record<string, boolean>;
    }) =>
      (await api.patch(`/api/platform/tenants/${v.id}/modules`, v.modules)).data,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
    },
  });
};

export const useSetTenantIndustry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; industryId: string | null }) =>
      (
        await api.patch(`/api/platform/tenants/${v.id}/industry`, {
          industryId: v.industryId,
        })
      ).data,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
    },
  });
};

export const useApplyIndustryPreset = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; industryId: string }) =>
      (
        await api.post(`/api/platform/tenants/${v.id}/apply-industry`, {
          industryId: v.industryId,
        })
      ).data,
    onSuccess: (_d, v) => {
      void qc.invalidateQueries({ queryKey: ["tenant", v.id] });
      void qc.invalidateQueries({ queryKey: ["tenants"] });
    },
  });
};

export const useResetOwnerPassword = () =>
  useMutation({
    mutationFn: async (v: { id: string }) =>
      (await api.post(`/api/platform/tenants/${v.id}/owner/reset-password`))
        .data as { email: string | null; name: string; password: string },
  });

export const useBulkTariff = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { ids: string[]; tariffId: string }) =>
      (await api.post("/api/platform/tenants/bulk/tariff", v)).data as {
        updated: number;
      },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tenants"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
};

export const useBulkNotify = () =>
  useMutation({
    mutationFn: async (v: { ids: string[]; type: string }) =>
      (await api.post("/api/platform/tenants/bulk/notify", v)).data as {
        sent: number;
        failed: number;
        skipped: number;
      },
  });

export const useBulkExtend = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { ids: string[]; periodMonths: number }) =>
      (await api.post("/api/platform/tenants/bulk/extend", v)).data as {
        extended: number;
        failed: number;
      },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tenants"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
      void qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
};

export const useImpersonate = () =>
  useMutation({
    mutationFn: async (id: string) =>
      (await api.post(`/api/platform/tenants/${id}/impersonate`)).data as {
        token: string;
        userId: string;
        userName: string | null;
      },
  });

export const usePayments = (tenantId: string | null, page = 1, pageSize = 10) =>
  useQuery<PaymentsResponse>({
    queryKey: ["payments", tenantId, page],
    enabled: !!tenantId,
    queryFn: async () =>
      (
        await api.get(`/api/platform/tenants/${tenantId}/payments`, {
          params: { limit: pageSize, offset: (page - 1) * pageSize },
        })
      ).data,
  });

const invalidatePayments = (qc: ReturnType<typeof useQueryClient>, id: string) => {
  void qc.invalidateQueries({ queryKey: ["tenant", id] });
  void qc.invalidateQueries({ queryKey: ["payments", id] });
  void qc.invalidateQueries({ queryKey: ["tenants"] });
  void qc.invalidateQueries({ queryKey: ["overview"] });
  void qc.invalidateQueries({ queryKey: ["attention"] });
  void qc.invalidateQueries({ queryKey: ["audit", id] });
};

export const useRecordPayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      id: string;
      amount: number;
      currency: string;
      periodMonths: number;
      note?: string;
      receipt?: string;
    }) =>
      (
        await api.post(`/api/platform/tenants/${v.id}/payment`, {
          amount: v.amount,
          currency: v.currency,
          periodMonths: v.periodMonths,
          note: v.note,
          receipt: v.receipt,
        })
      ).data as TenantRow,
    onSuccess: (_d, v) => invalidatePayments(qc, v.id),
  });
};

export const useCancelPayment = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; paymentId: string }) =>
      (
        await api.post(
          `/api/platform/tenants/${v.id}/payments/${v.paymentId}/cancel`,
        )
      ).data,
    onSuccess: (_d, v) => invalidatePayments(qc, v.id),
  });
};

/** Периоды ограничения подписки (platform_config) — единственный источник, не env. */
export type SubscriptionPeriodsConfig = {
  graceDays: number;
  readOnlyDays: number;
  trialGraceDays: number;
};

export const useConfig = () =>
  useQuery<SubscriptionPeriodsConfig>({
    queryKey: ["config"],
    queryFn: async () => (await api.get("/api/platform/config")).data,
  });

export const useSetConfig = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Partial<SubscriptionPeriodsConfig>) =>
      (await api.patch("/api/platform/config", input)).data as SubscriptionPeriodsConfig,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["config"] }),
  });
};

/** Аудит-лог: по компании (tenantId) или весь (без id). */
export const useAudit = (
  tenantId?: string | null,
  opts?: { actions?: string[]; limit?: number },
) =>
  useQuery<AuditPage>({
    queryKey: ["audit", tenantId ?? "all", opts?.actions ?? [], opts?.limit ?? 20],
    enabled: tenantId !== undefined,
    // «Показать ещё» меняет limit — прежние строки остаются, без мигания.
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get("/api/platform/audit", {
          params: {
            ...(tenantId ? { tenantId } : {}),
            ...(opts?.actions?.length ? { actions: opts.actions.join(",") } : {}),
            limit: opts?.limit ?? 20,
          },
        })
      ).data,
  });

// §6.2 Изменения структуры воронок/этапов/правил КОМПАНИИ (employee_audit_log).
export interface StructureAuditEntry {
  id: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityName: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}
export interface StructureAuditPage {
  items: StructureAuditEntry[];
  total: number;
}
export const useTenantStructureAudit = (
  tenantId: string | null,
  opts?: { limit?: number; type?: string },
) =>
  useQuery<StructureAuditPage>({
    queryKey: ["structure-audit", tenantId ?? "", opts?.limit ?? 20, opts?.type ?? ""],
    enabled: !!tenantId,
    queryFn: async () =>
      (
        await api.get(`/api/platform/tenants/${tenantId}/structure-audit`, {
          params: {
            limit: opts?.limit ?? 20,
            ...(opts?.type ? { type: opts.type } : {}),
          },
        })
      ).data,
  });

// ── Тарифы (редактирование) ─────────────────────────────────────────────────

export interface TariffPatch {
  name?: string;
  description?: string | null;
  price?: number;
  currency?: string;
  period?: string;
  isPublic?: boolean;
  sortOrder?: number;
  modules?: Record<string, boolean>;
  limits?: Record<string, number | null>;
  discounts?: Record<string, number>;
  bonusMonths?: Record<string, number>;
  addons?: Record<string, number>;
  archived?: boolean;
}

export type TariffCreate = TariffPatch & { code: string; name: string };

export const useEditTariff = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; patch: TariffPatch }) =>
      (await api.patch(`/api/platform/tariffs/${v.id}`, v.patch)).data as Tariff,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tariffs"] });
      void qc.invalidateQueries({ queryKey: ["tenant"] });
    },
  });
};

export const useCreateTariff = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: TariffCreate) =>
      (await api.post(`/api/platform/tariffs`, v)).data as Tariff,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tariffs"] });
    },
  });
};

// ── Админы платформы ────────────────────────────────────────────────────────

export const useAdmins = () =>
  useQuery<AdminRow[]>({
    queryKey: ["admins"],
    queryFn: async () => (await api.get("/api/platform/admins")).data,
  });

const useInvalidateAdmins = () => {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["admins"] });
};

export const useCreateAdmin = () => {
  const invalidate = useInvalidateAdmins();
  return useMutation({
    mutationFn: async (v: {
      login: string;
      name?: string;
      password: string;
      permissions: string[];
    }) => (await api.post("/api/platform/admins", v)).data as AdminRow,
    onSuccess: () => void invalidate(),
  });
};

export const useSetAdminPermissions = () => {
  const invalidate = useInvalidateAdmins();
  return useMutation({
    mutationFn: async (v: { id: string; permissions: string[] }) =>
      (
        await api.patch(`/api/platform/admins/${v.id}/permissions`, {
          permissions: v.permissions,
        })
      ).data as AdminRow,
    onSuccess: () => void invalidate(),
  });
};

export const usePermissionCatalog = () =>
  useQuery<Array<{ key: string; label: string }>>({
    queryKey: ["permissions-catalog"],
    queryFn: async () => (await api.get("/api/platform/permissions")).data,
    staleTime: Infinity,
  });

export const useMe = () =>
  useQuery<AdminRow>({
    queryKey: ["me"],
    queryFn: async () => (await api.get("/api/platform/me")).data,
  });

export const use2faSetup = () =>
  useMutation({
    mutationFn: async () =>
      (await api.post("/api/platform/2fa/setup")).data as {
        secret: string;
        otpauthUrl: string;
      },
  });

export const use2faEnable = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) =>
      (await api.post("/api/platform/2fa/enable", { code })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["me"] }),
  });
};

export const use2faDisable = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (code: string) =>
      (await api.post("/api/platform/2fa/disable", { code })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["me"] }),
  });
};

export const useSetAdminActive = () => {
  const invalidate = useInvalidateAdmins();
  return useMutation({
    mutationFn: async (v: { id: string; isActive: boolean }) =>
      (
        await api.patch(`/api/platform/admins/${v.id}/active`, {
          isActive: v.isActive,
        })
      ).data as AdminRow,
    onSuccess: () => void invalidate(),
  });
};

export const useChangeAdminPassword = () =>
  useMutation({
    mutationFn: async (v: { id: string; password: string }) =>
      (
        await api.patch(`/api/platform/admins/${v.id}/password`, {
          password: v.password,
        })
      ).data as AdminRow,
  });

export const useDeleteAdmin = () => {
  const invalidate = useInvalidateAdmins();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete(`/api/platform/admins/${id}`)).data,
    onSuccess: () => void invalidate(),
  });
};

// ── Отрасли (справочник) ─────────────────────────────────────────────────────
export const useIndustries = () =>
  useQuery<Industry[]>({
    queryKey: ["industries"],
    queryFn: async () => (await api.get("/api/platform/industries")).data,
  });

export const useCreateIndustry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: IndustryInput) =>
      (await api.post(`/api/platform/industries`, v)).data as Industry,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["industries"] }),
  });
};

export const useUpdateIndustry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; patch: IndustryInput }) =>
      (await api.patch(`/api/platform/industries/${v.id}`, v.patch))
        .data as Industry,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["industries"] }),
  });
};

export const useDeleteIndustry = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete(`/api/platform/industries/${id}`)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["industries"] }),
  });
};

export const useReorderIndustries = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) =>
      (await api.post(`/api/platform/industries/reorder`, { ids })).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["industries"] }),
  });
};

// ───────────────────────── Поддержка (обращения компаний) ─────────────────────────

export type SupportTicketStatus =
  | "open"
  | "in_progress"
  | "waiting_user"
  | "resolved"
  | "closed";

export interface SupportTicketRow {
  id: string;
  number: number;
  tenantId: string | null;
  tenantName?: string | null;
  tenantSlug?: string | null;
  userId: string;
  authorName?: string | null;
  authorEmail?: string | null;
  category: string;
  subject: string;
  description: string;
  status: SupportTicketStatus;
  priority: "low" | "normal" | "high";
  route?: string | null;
  appVersion?: string | null;
  browser?: string | null;
  lastErrorId?: string | null;
  lastMessageAt?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface SupportTicketDetails extends SupportTicketRow {
  messages: Array<{
    id: string;
    authorType: "user" | "support";
    authorName?: string | null;
    body: string;
    createdAt: string;
  }>;
  attachments: Array<{
    id: string;
    messageId?: string | null;
    fileName: string;
    mimeType: string;
    size: number;
    url: string;
  }>;
  author?: { id: string; name: string; email?: string | null; login?: string | null } | null;
}

export const useSupportTickets = (status?: string) =>
  useQuery<SupportTicketRow[]>({
    queryKey: ["support", "list", status ?? "all"],
    queryFn: async () =>
      (
        await api.get("/api/platform/support/tickets", {
          params: { status: status || undefined, limit: 200 },
        })
      ).data,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

export const useSupportTicket = (id: string | null) =>
  useQuery<SupportTicketDetails>({
    queryKey: ["support", "one", id],
    queryFn: async () => (await api.get(`/api/platform/support/tickets/${id}`)).data,
    enabled: Boolean(id),
  });

export const useSupportReply = (id: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: { body?: string; status?: SupportTicketStatus }) =>
      (await api.post(`/api/platform/support/tickets/${id}/reply`, body)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["support"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
};

/** Ключи Meta-приложения Instagram (platform_config; пусто — env сервера). */
export type InstagramAppSource = "admin" | "env" | null;
export type InstagramAppConfig = {
  appId: string | null;
  appIdSource: InstagramAppSource;
  appSecretSet: boolean;
  appSecretMask: string | null;
  appSecretSource: InstagramAppSource;
  verifyToken: string | null;
  verifyTokenSource: InstagramAppSource;
  redirectUri: string | null;
  redirectUriSource: InstagramAppSource;
  suggestedRedirectUri: string | null;
  webhookUrl: string | null;
  apiVersion: string;
  apiVersionSource: InstagramAppSource;
  tokenKey: "token_enc_key" | "server_secret" | null;
  missing: string[];
  accounts: { total: number; active: number };
};

export type InstagramAppConfigInput = {
  appId?: string;
  appSecret?: string;
  verifyToken?: string;
  regenerateVerifyToken?: boolean;
  redirectUri?: string;
  apiVersion?: string;
};

export const useInstagramAppConfig = () =>
  useQuery<InstagramAppConfig>({
    queryKey: ["instagram-app-config"],
    queryFn: async () =>
      (await api.get("/api/platform/integrations/instagram")).data,
  });

export const useSetInstagramAppConfig = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: InstagramAppConfigInput) =>
      (await api.patch("/api/platform/integrations/instagram", input))
        .data as InstagramAppConfig,
    onSuccess: (data) => qc.setQueryData(["instagram-app-config"], data),
  });
};

// ── Записи звонков: объём и очистка (суперадмин) ────────────────────────────

export interface RecordingsStorage {
  count: number;
  bytes: number;
  unknownSizeCount: number;
  oldestAt: string | null;
  byMonth: Array<{ month: string; count: number; bytes: number }>;
  retentionDays: number | null;
  purge: { running: boolean; total: number; done: number; bytes: number } | null;
}

export type RecordingsPurgeScope =
  | { olderThanDays: number }
  | { olderThan: string }
  | { all: true; confirm: "удалить" };

export interface RecordingsPurgeResult {
  count: number;
  bytes: number;
  deleted?: number;
  failed?: number;
  background?: boolean;
}

export const useTenantRecordingsStorage = (tenantId: string | null) =>
  useQuery<RecordingsStorage>({
    queryKey: ["tenant-recordings", tenantId],
    enabled: !!tenantId,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${tenantId}/recordings/storage`))
        .data,
    refetchInterval: (q) => (q.state.data?.purge?.running ? 3_000 : false),
  });

export const purgeTenantRecordings = async (
  tenantId: string,
  scope: RecordingsPurgeScope,
  dryRun: boolean,
): Promise<RecordingsPurgeResult> =>
  (
    await api.post(
      `/api/platform/tenants/${tenantId}/recordings/purge`,
      { ...scope, dryRun },
      { timeout: 60_000 },
    )
  ).data;

export interface PlatformRecordingsStorage {
  count: number;
  bytes: number;
  tenants: Array<{ tenantId: string; name: string; count: number; bytes: number }>;
}

export const usePlatformRecordingsStorage = () =>
  useQuery<PlatformRecordingsStorage>({
    queryKey: ["platform-recordings"],
    queryFn: async () =>
      (await api.get("/api/platform/recordings/storage")).data,
    staleTime: 60_000,
  });

// ── Звонки: общий выключатель платформы и линии компании ───────────────────

export interface CallsSwitchView {
  /** Итог: звонки выключены (переменная окружения ИЛИ админка). */
  disabled: boolean;
  adminDisabled: boolean;
  /** Выключено переменной окружения — из админки не включить. */
  envDisabled: boolean;
}

export const useCallsSwitch = () =>
  useQuery<CallsSwitchView>({
    queryKey: ["calls-switch"],
    queryFn: async () => (await api.get("/api/platform/calls/switch")).data,
    retry: false,
  });

export const useSetCallsSwitch = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (disabled: boolean) =>
      (await api.put("/api/platform/calls/switch", { disabled }))
        .data as CallsSwitchView,
    onSuccess: (d) => qc.setQueryData(["calls-switch"], d),
  });
};

export interface TenantCallLines {
  /** Своё значение компании; null — по умолчанию платформы. */
  limit: number | null;
  effective: number;
  defaultLimit: number;
  platformCap: number;
  /** Сколько линий занято прямо сейчас (null — нет данных). */
  used: number | null;
}

export const useTenantCallLines = (tenantId: string | null) =>
  useQuery<TenantCallLines>({
    queryKey: ["tenant-call-lines", tenantId],
    enabled: !!tenantId,
    retry: false,
    queryFn: async () =>
      (await api.get(`/api/platform/tenants/${tenantId}/call-lines`)).data,
  });

export const useSetTenantCallLines = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; limit: number | null }) =>
      (await api.put(`/api/platform/tenants/${v.id}/call-lines`, { limit: v.limit }))
        .data as TenantCallLines,
    onSuccess: (d, v) => qc.setQueryData(["tenant-call-lines", v.id], d),
  });
};

// ── Расход AI на ключе платформы по компаниям ─────────────────────────────

export interface AiSpend {
  days: string[];
  /** Дневной лимит на компанию, $ (0 — без лимита). */
  limitUsd: number;
  /** Подсказка: 3× самого дорогого дня самой активной компании. */
  suggestedLimitUsd: number;
  tenants: Array<{
    tenantId: string;
    name: string;
    totalUsd: number;
    maxDayUsd: number;
    byDay: number[];
    byScenario: Record<string, { calls: number; in: number; out: number; usd: number }>;
  }>;
}

export const useAiSpend = () =>
  useQuery<AiSpend>({
    queryKey: ["ai-spend"],
    queryFn: async () =>
      (await api.get("/api/platform/ai-spend", { params: { days: 7 } })).data,
    retry: false,
    staleTime: 5 * 60_000,
  });
