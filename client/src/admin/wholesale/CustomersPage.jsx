import { useState } from "react";
import { formatNpr, formatNumber } from "../../lib.js";
import { PlusIcon } from "../../icons.jsx";
import { DuePill, EmptyState, Pagination, useDebouncedValue, usePagedList, useWholesale } from "./shared.jsx";

export default function CustomersPage() {
  const { actions, pageState } = useWholesale();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState(pageState?.dues ? "dues" : "all");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim());
  const query = new URLSearchParams({ page: String(page), limit: "20", sort, ...(debouncedSearch ? { search: debouncedSearch } : {}), ...(show === "dues" ? { withDues: "true" } : {}) });
  const { rows, pagination, loading, error } = usePagedList(`/api/wholesale/customers?${query}`);
  const filtered = Boolean(debouncedSearch) || show !== "all";
  const reset = (setter) => (event) => { setPage(1); setter(event.target.value); };

  return (
    <section className="dashboard-card bulk-page">
      <div className="dashboard-header bulk-page-header">
        <div>
          <h2>Customers</h2>
          <p className="dashboard-header-hint">{formatNumber(pagination?.total || 0)} {filtered ? "matching" : "total"}</p>
        </div>
        <button type="button" className="primary-button compact-button bulk-new-button" onClick={() => actions.newCustomer()}>
          <PlusIcon />
          New customer
        </button>
      </div>

      <div className="bulk-filters">
        <label className="bulk-filter-search">
          <span className="visually-hidden">Search customers</span>
          <input type="search" placeholder="Search phone, name, business or city…" value={search} onChange={reset(setSearch)} />
        </label>
        <label>
          <span>Show</span>
          <select value={show} onChange={reset(setShow)}>
            <option value="all">All customers</option>
            <option value="dues">With outstanding dues</option>
          </select>
        </label>
        <label>
          <span>Sort</span>
          <select value={sort} onChange={reset(setSort)}>
            <option value="recent">Recently added</option>
            <option value="name">Name A–Z</option>
            <option value="outstanding">Highest outstanding</option>
          </select>
        </label>
      </div>

      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}

      {loading && rows.length === 0 ? (
        <p className="dashboard-state">Loading customers...</p>
      ) : rows.length === 0 && !error ? (
        <EmptyState
          title={filtered ? "No customers match" : "No customers yet"}
          text={filtered ? "Try a different search or filter." : "Add a customer, or register one while creating an order."}
          action={!filtered ? <button type="button" className="primary-button compact-button" onClick={() => actions.newCustomer()}><PlusIcon />New customer</button> : null}
        />
      ) : (
        <div className={`bulk-table-wrap ${loading ? "is-refreshing" : ""}`}>
          <table className="bulk-table ws-table">
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">City</th>
                <th scope="col" className="is-numeric">Orders</th>
                <th scope="col" className="is-numeric">Billed</th>
                <th scope="col" className="is-numeric">Paid</th>
                <th scope="col" className="is-numeric">Outstanding</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((customer) => (
                <tr key={customer.id} className="bulk-row" tabIndex={0} onClick={() => actions.openCustomer(customer.id)} onKeyDown={(event) => event.key === "Enter" && actions.openCustomer(customer.id)}>
                  <td className="ws-cell-primary">
                    <strong>{customer.businessName || customer.name}</strong>
                    <span>{customer.businessName ? `${customer.name} · ` : ""}{customer.phone}</span>
                  </td>
                  <td data-label="City">{customer.city || "—"}</td>
                  <td data-label="Orders" className="is-numeric">{formatNumber(customer.orderCount)}</td>
                  <td data-label="Billed" className="is-numeric">{formatNpr(customer.totalBilled)}</td>
                  <td data-label="Paid" className="is-numeric">{formatNpr(customer.totalPaid)}</td>
                  <td data-label="Outstanding" className="is-numeric ws-cell-due">
                    <strong>{formatNpr(customer.outstanding)}</strong>
                    <DuePill amount={customer.outstanding} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pagination pagination={pagination} page={page} onPage={setPage} loading={loading} />

      <button type="button" className="bulk-fab" onClick={() => actions.newCustomer()} aria-label="New customer">
        <PlusIcon />
      </button>
    </section>
  );
}
