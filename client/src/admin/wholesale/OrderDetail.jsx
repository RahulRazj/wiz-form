import { useCallback, useState } from "react";
import { formatDate, formatNpr } from "../../lib.js";
import { EditIcon, PlusIcon, TrashIcon } from "../../icons.jsx";
import Invoice, { PrintInvoice } from "./Invoice.jsx";
import { downloadInvoicePdf } from "./invoicePdf.js";
import { Modal, OrderStatePill, paymentMethodLabel, useResource, useWholesale } from "./shared.jsx";

export function ActivityList({ items }) {
  if (!items?.length) {
    return <p className="bulk-muted ws-section-empty">No changes recorded yet.</p>;
  }

  return (
    <ol className="ws-activity">
      {items.map((entry) => (
        <li key={entry.id}>
          <span className={`ws-activity-dot ws-activity-${entry.action}`} aria-hidden="true" />
          <div>
            <span>{entry.summary}</span>
            <time dateTime={entry.created_at}>
              {new Date(entry.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default function OrderDetail({ orderId, onClose }) {
  const { api, actions } = useWholesale();
  const { data: order, loading, error } = useResource(`/api/wholesale/orders/${orderId}`);
  const [isPrinting, setIsPrinting] = useState(false);
  const [pdfState, setPdfState] = useState("");
  const finishPrinting = useCallback(() => setIsPrinting(false), []);

  const isActive = order?.status === "active";
  const hasPayments = Boolean(order?.payments?.length);

  async function handlePdf() {
    try {
      setPdfState("working");
      await downloadInvoicePdf(order);
      setPdfState("");
    } catch (pdfError) {
      setPdfState(pdfError.message || "Could not create the PDF.");
    }
  }

  function deletePayment(payment) {
    actions.confirm({
      title: "Delete payment",
      message: `Delete the ${formatNpr(payment.amount)} payment from ${formatDate(payment.paymentDate)}? The order's due amount and the customer's balance will go back up.`,
      confirmText: "Delete payment",
      isDanger: true,
      onConfirm: () => actions.run(() => api(`/api/wholesale/payments/${payment.id}`, { method: "DELETE" }), "Payment deleted.")
    });
  }

  function deleteOrder() {
    actions.confirm({
      title: "Delete order",
      message: `Permanently delete order ${order.orderNumber} and invoice ${order.invoiceNumber}? Use “Cancel order” instead if you want to keep a record.`,
      confirmText: "Delete order",
      isDanger: true,
      onConfirm: () =>
        actions.run(() => api(`/api/wholesale/orders/${order.id}`, { method: "DELETE" }), `Order ${order.orderNumber} deleted.`).then((ok) => ok && onClose())
    });
  }

  return (
    <Modal
      title={order ? `Order ${order.orderNumber}` : "Order"}
      badge={order ? <OrderStatePill order={order} /> : null}
      subtitle={order ? `Invoice ${order.invoiceNumber} · ${formatDate(order.orderDate)}` : null}
      onClose={onClose}
      size="wide"
    >
      {loading && !order ? <p className="dashboard-state">Loading order...</p> : null}
      {error ? <p className="dashboard-state dashboard-state-error">{error}</p> : null}

      {order ? (
        <>
          <div className="ws-toolbar" role="toolbar" aria-label="Order actions">
            <button type="button" className="secondary-button compact-button" onClick={() => setIsPrinting(true)}>Print</button>
            <button type="button" className="secondary-button compact-button" onClick={handlePdf} disabled={pdfState === "working"}>
              {pdfState === "working" ? "Preparing PDF…" : "Download PDF"}
            </button>
            {isActive && Number(order.dueAmount) > 0 ? (
              <button type="button" className="primary-button compact-button" onClick={() => actions.recordPayment({ order })}>
                <PlusIcon />
                Record payment
              </button>
            ) : null}
            <span className="ws-toolbar-spacer" />
            {isActive ? (
              <button type="button" className="secondary-button compact-button" onClick={() => actions.editOrder(order)}>
                <EditIcon />
                Edit
              </button>
            ) : null}
            {isActive ? (
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={() => actions.cancelOrder(order)}
                disabled={hasPayments}
                title={hasPayments ? "Delete this order's payments before cancelling it." : undefined}
              >
                Cancel order
              </button>
            ) : null}
            <button
              type="button"
              className="secondary-button compact-button ws-danger-button"
              onClick={deleteOrder}
              disabled={hasPayments}
              title={hasPayments ? "Delete this order's payments before deleting it." : undefined}
            >
              <TrashIcon />
              Delete
            </button>
          </div>
          {pdfState && pdfState !== "working" ? <p className="dashboard-state dashboard-state-error">{pdfState}</p> : null}
          {order.status === "cancelled" ? (
            <p className="ws-cancel-note">
              Cancelled {order.cancelledAt ? formatDate(order.cancelledAt) : ""}{order.cancelReason ? ` — ${order.cancelReason}` : ""}. It no longer counts towards sales or dues.
            </p>
          ) : null}

          <div className="ws-invoice-frame">
            <Invoice order={order} />
          </div>

          <section className="ws-detail-section">
            <div className="ws-detail-head">
              <h4>Payments</h4>
              <span>{formatNpr(order.paidAmount)} paid · {formatNpr(order.dueAmount)} due</span>
            </div>
            {hasPayments ? (
              <ul className="ws-list">
                {order.payments.map((payment) => (
                  <li key={payment.id}>
                    <div>
                      <strong>{formatNpr(payment.amount)}</strong>
                      <span>
                        {formatDate(payment.paymentDate)} · {paymentMethodLabel(payment.method)}
                        {payment.reference ? ` · ${payment.reference}` : ""}
                        {payment.note ? ` · ${payment.note}` : ""}
                      </span>
                    </div>
                    <button type="button" className="bulk-icon-button bulk-icon-button-danger" aria-label={`Delete payment of ${formatNpr(payment.amount)}`} title="Delete payment" onClick={() => deletePayment(payment)}>
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="bulk-muted ws-section-empty">No payments recorded yet.</p>
            )}
          </section>

          <section className="ws-detail-section">
            <div className="ws-detail-head">
              <h4>Change history</h4>
              <button type="button" className="ws-link-button" onClick={() => actions.openCustomer(order.customerId)}>
                View customer
              </button>
            </div>
            <ActivityList items={order.history} />
          </section>

          {isPrinting ? <PrintInvoice order={order} onDone={finishPrinting} /> : null}
        </>
      ) : null}
    </Modal>
  );
}
