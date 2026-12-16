import { useState } from "react";
import { formatCompactNpr, formatDate, formatNpr, formatNumber, localDateString } from "../../lib.js";
import { PlusIcon } from "../../icons.jsx";
import TrendChart from "./TrendChart.jsx";
import { DATE_PRESETS, SegmentedControl, describeRange, useResource, useWholesale } from "./shared.jsx";

const METRICS = [
  { value: "sales", label: "Sales", format: formatNpr, axis: formatCompactNpr },
  { value: "received", label: "Received", format: formatNpr, axis: formatCompactNpr },
  { value: "orders", label: "Orders", format: formatNumber, axis: formatNumber }
];

const PER = { day: "day", week: "week", month: "month", year: "year" };

function Tile({ label, value, hint, tone, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag type={onClick ? "button" : undefined} className={`bulk-tile ${tone ? `bulk-tile-${tone}` : ""} ${onClick ? "is-clickable" : ""}`} onClick={onClick}>
      <span className="bulk-tile-label">{label}</span>
      <strong className="bulk-tile-value">{value}</strong>
      {hint ? <span className="bulk-tile-hint">{hint}</span> : null}
    </Tag>
  );
}

export default function Dashboard() {
  const { actions } = useWholesale();
  const [range, setRange] = useState(() => ({ preset: "month", ...DATE_PRESETS.find((preset) => preset.value === "month").range() }));
  const [metric, setMetric] = useState("sales");
  const query = new URLSearchParams({ today: localDateString(), ...(range.from ? { from: range.from } : {}), ...(range.to ? { to: range.to } : {}) });
  const { data: stats, loading, error } = useResource(`/api/wholesale/stats?${query}`);
  const metricMeta = METRICS.find((entry) => entry.value === metric);
  const totals = stats?.totals;
  const isEmpty = stats && totals.customers === 0 && totals.outstanding === 0 && stats.trend.every((bucket) => !bucket.orders && !bucket.received);

  function choosePreset(value) {
    const preset = DATE_PRESETS.find((entry) => entry.value === value);
    setRange(preset.range ? { preset: value, ...preset.range() } : { ...range, preset: value });
  }

  const chartTitle = `${metricMeta.label} per ${PER[stats?.granularity] || "day"}`;
  const chartData = (stats?.trend || []).map((bucket) => ({
    key: bucket.start,
    label: bucket.label,
    value: bucket[metric],
    tooltipTitle: bucket.start === bucket.end ? formatDate(bucket.start) : `${formatDate(bucket.start)} – ${formatDate(bucket.end)}`,
    tooltipRows: METRICS.filter((entry) => entry.value !== metric).map((entry) => [entry.label, entry.format(bucket[entry.value])])
  }));

  return (
    <div className="bulk-analytics">
      <div className="bulk-toolbar">
        <div>
          <h2>Wholesale Dashboard</h2>
          <p className="dashboard-header-hint">{stats ? describeRange({ from: stats.from, to: stats.to }) : describeRange(range)}</p>
        </div>

        <div className="bulk-toolbar-actions ws-dashboard-filters">
          <label className="ws-inline-field">
            <span className="visually-hidden">Date range</span>
            <select value={range.preset} onChange={(event) => choosePreset(event.target.value)}>
              {DATE_PRESETS.map((preset) => <option key={preset.value} value={preset.value}>{preset.label}</option>)}
            </select>
          </label>
          {range.preset === "custom" ? (
            <>
              <label className="ws-inline-field">
                <span className="visually-hidden">From</span>
                <input type="date" value={range.from} max={range.to || localDateString()} onChange={(event) => setRange({ ...range, from: event.target.value })} />
              </label>
              <label className="ws-inline-field">
                <span className="visually-hidden">To</span>
                <input type="date" value={range.to} min={range.from || undefined} max={localDateString()} onChange={(event) => setRange({ ...range, to: event.target.value })} />
              </label>
            </>
          ) : null}
          <button type="button" className="secondary-button compact-button bulk-new-button" onClick={() => actions.recordPayment({})}>Record payment</button>
          <button type="button" className="primary-button compact-button bulk-new-button" onClick={() => actions.newOrder()}>
            <PlusIcon />
            New order
          </button>
        </div>
      </div>

      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}
      {!stats && loading ? <p className="dashboard-state">Loading dashboard...</p> : null}

      {isEmpty ? (
        <div className="dashboard-card bulk-empty">
          <strong>Welcome to Wholesale</strong>
          <p>Start with a customer and an order. Invoices, dues and these totals update automatically.</p>
          <button type="button" className="primary-button compact-button" onClick={() => actions.newOrder()}>
            <PlusIcon />
            Create first order
          </button>
        </div>
      ) : null}

      {stats && !isEmpty ? (
        <div className={loading ? "is-refreshing" : ""}>
          <section className="ws-kpis" aria-label="Totals">
            <Tile
              label="Customers"
              value={formatNumber(totals.customers)}
              hint={`${formatNumber(totals.newCustomers)} new in this period`}
              onClick={() => actions.goTo("/admin/wholesale/customers")}
            />
            <Tile
              label="Orders"
              value={formatNumber(totals.orders)}
              hint={`${formatNumber(totals.units)} pcs${totals.cancelledOrders ? ` · ${totals.cancelledOrders} cancelled` : ""}`}
              onClick={() => actions.goTo("/admin/wholesale/orders")}
            />
            <Tile label="Sales" value={formatNpr(totals.sales)} hint="Invoiced in this period" />
            <Tile
              label="Payments received"
              value={formatNpr(totals.paymentsReceived)}
              hint={`${formatNumber(totals.paymentsCount)} payment${totals.paymentsCount === 1 ? "" : "s"}`}
              onClick={() => actions.goTo("/admin/wholesale/payments")}
            />
            <Tile
              label="Outstanding dues"
              value={formatNpr(totals.outstanding)}
              hint={`${formatNumber(totals.customersWithDues)} customer${totals.customersWithDues === 1 ? "" : "s"} · as of today`}
              tone={totals.outstanding > 0 ? "attention" : null}
              onClick={() => actions.goTo("/admin/wholesale/customers", { dues: true })}
            />
          </section>

          <section className="dashboard-card bulk-trend" aria-labelledby="ws-trend-title">
            <div className="bulk-card-head">
              <h3 id="ws-trend-title" className="bulk-panel-title">{chartTitle}</h3>
              <SegmentedControl label="Trend metric" options={METRICS} value={metric} onChange={setMetric} className="segmented-small" />
            </div>
            <TrendChart data={chartData} title={chartTitle} formatValue={metricMeta.format} formatAxis={metricMeta.axis} />
            <details className="bulk-table-toggle">
              <summary>View as table</summary>
              <div className="bulk-table-wrap">
                <table className="bulk-data-table">
                  <thead>
                    <tr>
                      <th scope="col">Period</th>
                      <th scope="col" className="is-numeric">Orders</th>
                      <th scope="col" className="is-numeric">Sales</th>
                      <th scope="col" className="is-numeric">Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.trend.map((bucket) => (
                      <tr key={bucket.start}>
                        <th scope="row">{bucket.label}</th>
                        <td className="is-numeric">{formatNumber(bucket.orders)}</td>
                        <td className="is-numeric">{formatNpr(bucket.sales)}</td>
                        <td className="is-numeric">{formatNpr(bucket.received)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>

          <div className="bulk-panels">
            <div className="bulk-panel">
              <h3 className="bulk-panel-title">Highest outstanding dues</h3>
              {stats.topDues.length === 0 ? (
                <p className="bulk-muted bulk-panel-empty">No outstanding dues — everyone is paid up.</p>
              ) : (
                <ul className="ws-list ws-list-compact">
                  {stats.topDues.map((entry) => (
                    <li key={entry.customerId}>
                      <button type="button" className="ws-list-button" onClick={() => actions.openCustomer(entry.customerId)}>
                        <div>
                          <strong>{entry.name}</strong>
                          <span>{entry.phone} · {entry.openOrders} open order{entry.openOrders === 1 ? "" : "s"}</span>
                        </div>
                        <div className="ws-list-amounts">
                          <strong className="ws-due-text">{formatNpr(entry.outstanding)}</strong>
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bulk-panel">
              <h3 className="bulk-panel-title">Top brands · this period</h3>
              {stats.topBrands.length === 0 ? (
                <p className="bulk-muted bulk-panel-empty">No orders in this period.</p>
              ) : (
                <ol className="bulk-ranked">
                  {stats.topBrands.map((brand) => (
                    <li key={brand.brand}>
                      <div className="bulk-ranked-head">
                        <span className="bulk-ranked-name">{brand.brand}</span>
                        <strong>{formatNumber(brand.quantity)} pcs</strong>
                      </div>
                      <div className="bulk-meter" aria-hidden="true">
                        <span style={{ width: `${Math.max(2, (brand.quantity / stats.topBrands[0].quantity) * 100)}%` }} />
                      </div>
                      <span className="bulk-ranked-meta">{formatNpr(brand.sales)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <button type="button" className="bulk-fab" onClick={() => actions.newOrder()} aria-label="New order">
        <PlusIcon />
      </button>
    </div>
  );
}
