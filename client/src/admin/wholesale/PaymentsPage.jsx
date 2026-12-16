import { useState } from "react";
import { formatDate, formatNpr, formatNumber } from "../../lib.js";
import { PlusIcon, TrashIcon } from "../../icons.jsx";
import { DateRangeFilter, EmptyState, PAYMENT_METHODS, Pagination, paymentMethodLabel, useDebouncedValue, usePagedList, useWholesale } from "./shared.jsx";

export default function PaymentsPage() {
  const { api, actions } = useWholesale();
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState("");
  const [range, setRange] = useState({ preset: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim());

  const query = new URLSearchParams({ page: String(page), limit: "20" });
  if (debouncedSearch) query.set("search", debouncedSearch);
  if (method) query.set("method", method);
  if (range.from) query.set("from", range.from);
  if (range.to) query.set("to", range.to);

  const { rows, pagination, loading, error } = usePagedList(`/api/wholesale/payments?${query}`);
  const filtered = Boolean(debouncedSearch) || Boolean(method) || range.preset !== "all";

  function deletePayment(payment) {
    actions.confirm({
      title: "Delete payment",
      message: `Delete the ${formatNpr(payment.amount)} payment from ${formatDate(payment.paymentDate)} on ${payment.order?.orderNumber}? The order's due and the customer's balance will go back up.`,
      confirmText: "Delete payment",
      isDanger: true,
      onConfirm: () => actions.run(() => api(`/api/wholesale/payments/${payment.id}`, { method: "DELETE" }), "Payment deleted.")
    });
  }

  return (
    <section className="dashboard-card bulk-page">
      <div className="dashboard-header bulk-page-header">
        <div>
          <h2>Payments &amp; Dues</h2>
          <p className="dashboard-header-hint">{formatNumber(pagination?.total || 0)} payment{pagination?.total === 1 ? "" : "s"} {filtered ? "matching" : "recorded"}</p>
        </div>
        <div className="ws-header-actions">
          <button type="button" className="secondary-button compact-button" onClick={() => actions.goTo("/admin/wholesale/customers", { dues: true })}>
            View customers with dues
          </button>
          <button type="button" className="primary-button compact-button bulk-new-button" onClick={() => actions.recordPayment({})}>
            <PlusIcon />
            Record payment
          </button>
        </div>
      </div>

      <div className="bulk-filters ws-filters-4">
        <label className="bulk-filter-search">
          <span className="visually-hidden">Search payments</span>
          <input type="search" placeholder="Customer, phone, order no. or reference…" value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} />
        </label>
        <label>
          <span>Method</span>
          <select value={method} onChange={(event) => { setPage(1); setMethod(event.target.value); }}>
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <DateRangeFilter value={range} onChange={(next) => { setPage(1); setRange(next); }} label="Payment date" />
      </div>

      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}

      {loading && rows.length === 0 ? (
        <p className="dashboard-state">Loading payments...</p>
      ) : rows.length === 0 && !error ? (
        <EmptyState
          title={filtered ? "No payments match" : "No payments yet"}
          text={filtered ? "Try a different search or filter." : "Payments are recorded separately from orders, as they come in."}
          action={!filtered ? <button type="button" className="primary-button compact-button" onClick={() => actions.recordPayment({})}><PlusIcon />Record payment</button> : null}
        />
      ) : (
        <div className={`bulk-table-wrap ${loading ? "is-refreshing" : ""}`}>
          <table className="bulk-table ws-table">
            <thead>
              <tr>
                <th scope="col">Amount</th>
                <th scope="col">Date</th>
                <th scope="col">Customer</th>
                <th scope="col">Order</th>
                <th scope="col">Method</th>
                <th scope="col" className="is-numeric">Order due now</th>
                <th scope="col"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((payment) => (
                <tr key={payment.id} className="bulk-row" tabIndex={0} onClick={() => actions.openOrder(payment.orderId)} onKeyDown={(event) => event.key === "Enter" && actions.openOrder(payment.orderId)}>
                  <td className="ws-cell-primary">
                    <strong>{formatNpr(payment.amount)}</strong>
                    <span className="ws-mobile-only">{formatDate(payment.paymentDate)}</span>
                  </td>
                  <td data-label="Date" className="ws-desktop-only">{formatDate(payment.paymentDate)}</td>
                  <td data-label="Customer" className="ws-cell-customer">
                    <strong>{payment.customer?.businessName || payment.customer?.name}</strong>
                    <span>{payment.customer?.phone}</span>
                  </td>
                  <td data-label="Order">{payment.order?.orderNumber}</td>
                  <td data-label="Method">
                    {paymentMethodLabel(payment.method)}
                    {payment.reference ? <span className="bulk-muted"> · {payment.reference}</span> : null}
                  </td>
                  <td data-label="Order due now" className={`is-numeric ${Number(payment.order?.dueAmount) > 0 ? "ws-due-text" : ""}`}>{formatNpr(payment.order?.dueAmount)}</td>
                  <td className="bulk-cell-actions ws-cell-actions">
                    <button
                      type="button"
                      className="bulk-icon-button bulk-icon-button-danger"
                      title="Delete payment"
                      aria-label={`Delete payment of ${formatNpr(payment.amount)}`}
                      onClick={(event) => { event.stopPropagation(); deletePayment(payment); }}
                    >
                      <TrashIcon />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination pagination={pagination} page={page} onPage={setPage} loading={loading} />

      <button type="button" className="bulk-fab" onClick={() => actions.recordPayment({})} aria-label="Record payment">
        <PlusIcon />
      </button>
    </section>
  );
}
