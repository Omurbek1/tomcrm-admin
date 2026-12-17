import { Card } from "antd";

import { date, money } from "../lib/format";
import { SINGLE_ADDON_KEYS, type TenantDetail } from "../types";

type AddonMeta = Array<{ key: string; label: string }>;

/** 'YYYY-MM-DD' в прошлом? Сравнение строк — без сдвига часового пояса. */
const isPast = (ymd: string): boolean =>
  ymd.slice(0, 10) < new Date().toISOString().slice(0, 10);

const qtyText = (key: string, qty: number, unit: number): string | null => {
  if (unit === 0) return "бесплатно";
  if (SINGLE_ADDON_KEYS.has(key)) return null;
  return qty > 1 ? `${qty} × ${money(unit)}` : null;
};

/**
 * «Что платит компания» — как чек у клиента: тариф, каждая опция отдельной
 * строкой и итог в месяц. Цифры с сервера (data.price) — строки всегда
 * сходятся с MRR в списке компаний.
 */
export function TenantPriceCard({
  data,
  addonMeta,
}: {
  data: TenantDetail;
  addonMeta: AddonMeta;
}) {
  const p = data.price;
  if (!p) return null;
  const t = data.tenant;
  const label = (key: string) =>
    addonMeta.find((a) => a.key === key)?.label ?? `Неизвестная опция (${key})`;
  const paid = data.addonsPaidUntil ?? {};

  return (
    <Card size="small" title="Что платит компания">
      <ul className="price-lines">
        <li>
          <span className="price-name">
            Тариф {t.tariffName || "не выбран"}
            {p.override != null && (
              <span className="price-sub">индивидуальная цена</span>
            )}
          </span>
          <span className="price-sum">
            {p.override != null && p.override !== p.tariffPrice && (
              <s className="price-old">{money(p.tariffPrice)}</s>
            )}
            {money(p.base)}
          </span>
        </li>
        {p.lines.map((l) => {
          const until = paid[l.key];
          const q = qtyText(l.key, l.qty, l.unitPrice);
          return (
            <li key={l.key}>
              <span className="price-name">
                {label(l.key)}
                {!SINGLE_ADDON_KEYS.has(l.key) && l.qty > 1 && (
                  <span className="price-qty"> ×{l.qty}</span>
                )}
                {(q || until) && (
                  <span className="price-sub">
                    {q}
                    {q && until ? " · " : ""}
                    {until && (
                      <span className={isPast(until) ? "is-bad" : undefined}>
                        {isPast(until) ? "истекла " : "до "}
                        {date(until.slice(0, 10))}
                      </span>
                    )}
                  </span>
                )}
              </span>
              <span className="price-sum">{money(l.sum)}</span>
            </li>
          );
        })}
        <li className="price-total">
          <span className="price-name">Итого в месяц</span>
          <span className="price-sum">{money(p.total)}</span>
        </li>
      </ul>
      <div className="price-foot">
        {t.status === "trial"
          ? `Триал до ${date(t.trialEndsAt)} — после него счёт ${money(p.total)}`
          : `Оплачено до ${date(t.paidUntil)}`}
      </div>
    </Card>
  );
}

/**
 * Итог после сохранения черновика опций: текущий итог + Σ (черновик − сохранено)
 * × цена опции по тарифу. null — черновик ничего не меняет в цене.
 */
export function draftMonthly(
  data: TenantDetail,
  draft: Record<string, number> | null,
): { total: number; delta: number } | null {
  if (!draft || !data.price) return null;
  const prices = data.addonPrices ?? {};
  const saved = data.addons ?? {};
  const keys = new Set([...Object.keys(saved), ...Object.keys(draft)]);
  let delta = 0;
  for (const k of keys) {
    const diff =
      Math.max(0, Math.floor(Number(draft[k] ?? saved[k] ?? 0))) -
      Math.max(0, Math.floor(Number(saved[k] ?? 0)));
    delta += diff * Math.round(Number(prices[k] ?? 0));
  }
  if (!delta) return null;
  return { total: data.price.total + delta, delta };
}
