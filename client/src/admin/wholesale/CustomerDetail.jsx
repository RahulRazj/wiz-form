import { useState } from "react";
import { formatDate, formatNpr, formatNumber } from "../../lib.js";
import { EditIcon, PlusIcon, TrashIcon } from "../../icons.jsx";
import { ActivityList } from "./OrderDetail.jsx";
import { DuePill, Modal, OrderStatePill, SegmentedControl, paymentMethodLabel, useResource, useWholesale } from "./shared.jsx";

const TABS = [
  { value: "orders", label: "Orders" },
  { value: "payments", label: "Payments" },
  { value: "activity", label: "History" }
];

function groupByDate(rows, dateKey) {
  const groups = [];

  rows.forEach((row) => {
    const last = groups[groups.length - 1];
    if (last && last.date === row[dateKey]) last.rows.push(row);
    else groups.push({ date: row[dateKey], rows: [row] });
  });

  return groups;
}

export default function CustomerDetail({ customerId, onClose }) {
  const { api, actions } = useWholesale();
  const { data: customer, loading, error } = useResource(`/api/wholesale/customers/${customerId}`);
  const [tab, setTab] = useState("orders");

  function deleteCustomer() {
    actions.confirm({
      title: "Delete customer",
      message: `Delete ${customer.businessName || customer.name} (${customer.phone})? This cannot be undone.`,
      confirmText: "Delete customer",
      isDanger: true,
      onConfirm: () =>
        actions.run(() => api(`/api/wholesale/customers/${customer.id}`, { method: "DELETE" }), "Customer deleted.").then((ok) => ok && onClose())
    });
  }

  return (
    <Modal
      title={customer ? customer.businessName || customer.name : "Customer"}
      badge={customer ? <DuePill amount={customer.outstanding} /> : null}
      subtitle={customer ? [customer.businessName ? customer.name : null, customer.phone, customer.city].filter(Boolean).join(" · ") : null}
      onClose={onClose}
      size="wide"
    >
      {loading && !customer ? <p className="dashboard-state">Loading customer...</p> : null}
      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}

      {customer ? (
        <>
          <div className="ws-toolbar" role="toolbar" aria-label="Customer actions">
            <button type="button" className="primary-button compact-button" onClick={() => actions.newOrder({ customer })}>
              <PlusIcon />
              New order
            </button>
            {Number(customer.outstanding) > 0 ? (
              <button type="button" className="secondary-button compact-button" onClick={() => actions.recordPayment({ customer })}>
                Record payment
              </button>
            ) : null}
            <span className="ws-toolbar-spacer" />
            <button type="button" className="secondary-button compact-button" onClick={() => actions.editCustomer(customer)}>
              <EditIcon />
              Edit
            </button>
            <button
              type="button"
              className="secondary-button compact-button ws-danger-button"
              onClick={deleteCustomer}
              disabled={customer.orders.length > 0}
              title={customer.orders.length > 0 ? "Customers with orders can't be deleted." : undefined}
            >
              <TrashIcon />
              Delete
            </button>
          </div>

          <div className="ws-balance">
            <div>
              <span>Total billed</span>
              <strong>{formatNpr(customer.totalBilled)}</strong>
              <small>{formatNumber(customer.orderCount)} active order{customer.orderCount === 1 ? "" : "s"}</small>
            </div>
            <div>
              <span>Paid</span>
              <strong>{formatNpr(customer.totalPaid)}</strong>
              <small>{customer.payments.length} payment{customer.payments.length === 1 ? "" : "s"}</small>
            </div>
            <div className={Number(customer.outstanding) > 0 ? "is-due" : ""}>
              <span>Outstanding</span>
              <strong>{formatNpr(customer.outstanding)}</strong>
              <small>{customer.lastOrderDate ? `Last order ${formatDate(customer.lastOrderDate)}` : "No orders yet"}</small>
            </div>
          </div>

          {customer.address || customer.notes ? (
            <p className="ws-customer-notes">
              {customer.address ? <span>{customer.address}</span> : null}
              {customer.notes ? <span>{customer.notes}</span> : null}
            </p>
          ) : null}

          <SegmentedControl label="Customer records" options={TABS} value={tab} onChange={setTab} className="ws-tabs" />

          {tab === "orders" ? (
            customer.orders.length === 0 ? (
              <p className="bulk-muted ws-section-empty">No orders yet.</p>
            ) : (
              groupByDate(customer.orders, "orderDate").map((group) => (
                <section key={group.date} className="ws-date-group">
                  <h5>{formatDate(group.date)}</h5>
                  <ul className="ws-list">
                    {group.rows.map((order) => (
                      <li key={order.id}>
                        <button type="button" className="ws-list-button" onClick={() => actions.openOrder(order.id)}>
                          <div>
                            <strong>{order.orderNumber}</strong>
                            <span>
                              {order.invoiceNumber} · {formatNumber(order.totalQuantity)} pcs · {order.items.map((item) => item.brand).slice(0, 3).join(", ")}
                              {order.items.length > 3 ? "…" : ""}
                            </span>
                          </div>
                          <div className="ws-list-amounts">
                            <strong>{formatNpr(order.grandTotal)}</strong>
                            {order.status === "active" && Number(order.dueAmount) > 0 ? <span className="ws-due-text">{formatNpr(order.dueAmount)} due</span> : null}
                            <OrderStatePill order={order} />
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )
          ) : null}

          {tab === "payments" ? (
            customer.payments.length === 0 ? (
              <p className="bulk-muted ws-section-empty">No payments yet.</p>
            ) : (
              groupByDate(customer.payments, "paymentDate").map((group) => (
                <section key={group.date} className="ws-date-group">
                  <h5>{formatDate(group.date)}</h5>
                  <ul className="ws-list">
                    {group.rows.map((payment) => (
                      <li key={payment.id}>
                        <button type="button" className="ws-list-button" onClick={() => actions.openOrder(payment.orderId)}>
                          <div>
                            <strong>{formatNpr(payment.amount)}</strong>
                            <span>
                              {payment.order?.orderNumber} · {paymentMethodLabel(payment.method)}
                              {payment.reference ? ` · ${payment.reference}` : ""}
                            </span>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )
          ) : null}

          {tab === "activity" ? <ActivityList items={customer.history} /> : null}
        </>
      ) : null}
    </Modal>
  );
}
