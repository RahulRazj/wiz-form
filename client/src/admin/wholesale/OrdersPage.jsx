import { useState } from "react";
import { formatDate, formatNpr, formatNumber } from "../../lib.js";
import { PlusIcon } from "../../icons.jsx";
import { DateRangeFilter, EmptyState, OrderStatePill, Pagination, useDebouncedValue, usePagedList, useWholesale } from "./shared.jsx";

export default function OrdersPage() {
  const { actions } = useWholesale();
  const [search, setSearch] = useState("");
  const [payment, setPayment] = useState("all");
  const [range, setRange] = useState({ preset: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim());

  const query = new URLSearchParams({ page: String(page), limit: "20" });
  if (debouncedSearch) query.set("search", debouncedSearch);
  if (payment === "cancelled") query.set("status", "cancelled");
  else if (payment !== "all") query.set("payment", payment);
  if (range.from) query.set("from", range.from);
  if (range.to) query.set("to", range.to);

  const { rows, pagination, loading, error } = usePagedList(`/api/wholesale/orders?${query}`);
  const filtered = Boolean(debouncedSearch) || payment !== "all" || range.preset !== "all";

  return (
    <section className="dashboard-card bulk-page">
      <div className="dashboard-header bulk-page-header">
        <div>
          <h2>All Orders</h2>
          <p className="dashboard-header-hint">{formatNumber(pagination?.total || 0)} {filtered ? "matching" : "total"}</p>
        </div>
        <button type="button" className="primary-button compact-button bulk-new-button" onClick={() => actions.newOrder()}>
          <PlusIcon />
          New order
        </button>
      </div>

      <div className="bulk-filters ws-filters-4">
        <label className="bulk-filter-search">
          <span className="visually-hidden">Search orders</span>
          <input type="search" placeholder="Order no., invoice no., customer or phone…" value={search} onChange={(event) => { setPage(1); setSearch(event.target.value); }} />
        </label>
        <label>
          <span>Payment</span>
          <select value={payment} onChange={(event) => { setPage(1); setPayment(event.target.value); }}>
            <option value="all">All orders</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partially paid</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
        <DateRangeFilter value={range} onChange={(next) => { setPage(1); setRange(next); }} label="Order date" />
      </div>

      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}

      {loading && rows.length === 0 ? (
        <p className="dashboard-state">Loading orders...</p>
      ) : rows.length === 0 && !error ? (
        <EmptyState
          title={filtered ? "No orders match" : "No orders yet"}
          text={filtered ? "Try a different search or filter." : "Create the first wholesale order — its invoice is generated automatically."}
          action={!filtered ? <button type="button" className="primary-button compact-button" onClick={() => actions.newOrder()}><PlusIcon />New order</button> : null}
        />
      ) : (
        <div className={`bulk-table-wrap ${loading ? "is-refreshing" : ""}`}>
          <table className="bulk-table ws-table">
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Customer</th>
                <th scope="col" className="is-numeric">Qty</th>
                <th scope="col" className="is-numeric">Total</th>
                <th scope="col" className="is-numeric">Paid</th>
                <th scope="col" className="is-numeric">Due</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((order) => (
                <tr key={order.id} className={`bulk-row ${order.status === "cancelled" ? "is-cancelled" : ""}`} tabIndex={0} onClick={() => actions.openOrder(order.id)} onKeyDown={(event) => event.key === "Enter" && actions.openOrder(order.id)}>
                  <td className="ws-cell-primary">
                    <strong>{order.orderNumber}</strong>
                    <span>{order.invoiceNumber} · {formatDate(order.orderDate)}</span>
                  </td>
                  <td data-label="Customer" className="ws-cell-customer">
                    <strong>{order.customer?.businessName || order.customer?.name}</strong>
                    <span>{order.customer?.phone}</span>
                  </td>
                  <td data-label="Qty" className="is-numeric">{formatNumber(order.totalQuantity)}</td>
                  <td data-label="Total" className="is-numeric"><strong>{formatNpr(order.grandTotal)}</strong></td>
                  <td data-label="Paid" className="is-numeric">{formatNpr(order.paidAmount)}</td>
                  <td data-label="Due" className={`is-numeric ${Number(order.dueAmount) > 0 ? "ws-due-text" : ""}`}>{formatNpr(order.dueAmount)}</td>
                  <td data-label="Status"><OrderStatePill order={order} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination pagination={pagination} page={page} onPage={setPage} loading={loading} />

      <button type="button" className="bulk-fab" onClick={() => actions.newOrder()} aria-label="New order">
        <PlusIcon />
      </button>
    </section>
  );
}
