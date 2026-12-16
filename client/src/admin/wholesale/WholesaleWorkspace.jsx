import { useCallback, useEffect, useMemo, useState } from "react";
import { adminRequest, formatNpr, localDateString } from "../../lib.js";
import CustomerDetail from "./CustomerDetail.jsx";
import CustomerForm from "./CustomerForm.jsx";
import CustomersPage from "./CustomersPage.jsx";
import Dashboard from "./Dashboard.jsx";
import OrderDetail from "./OrderDetail.jsx";
import OrderForm from "./OrderForm.jsx";
import OrdersPage from "./OrdersPage.jsx";
import PaymentForm from "./PaymentForm.jsx";
import PaymentsPage from "./PaymentsPage.jsx";
import { FieldError, Modal, WholesaleContext } from "./shared.jsx";

export const WHOLESALE_PAGES = {
  "/admin/wholesale": Dashboard,
  "/admin/wholesale/customers": CustomersPage,
  "/admin/wholesale/orders": OrdersPage,
  "/admin/wholesale/payments": PaymentsPage
};

let nextModalKey = 1;

function CancelOrderDialog({ order, onClose, onCancelled }) {
  const [reason, setReason] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setIsSaving(true);
    setError("");
    const ok = await onCancelled(reason);
    setIsSaving(false);
    if (!ok) setError("Could not cancel the order.");
  }

  return (
    <Modal
      as="form"
      onSubmit={handleSubmit}
      title={`Cancel order ${order.orderNumber}?`}
      subtitle="The order and invoice are kept for the record but no longer count towards sales or dues. This can't be undone."
      onClose={onClose}
      busy={isSaving}
      size="narrow"
      footer={
        <div className="bulk-form-actions">
          <button type="button" className="secondary-button" onClick={onClose} disabled={isSaving}>Keep order</button>
          <button type="submit" className="danger-button" disabled={isSaving}>{isSaving ? "Cancelling..." : "Cancel order"}</button>
        </div>
      }
    >
      <section className="bulk-form-section">
        <label className="bulk-field">
          <span>Reason<em> · optional</em></span>
          <textarea rows={3} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Customer changed the order" data-autofocus />
        </label>
        <FieldError message={error} />
      </section>
    </Modal>
  );
}

export default function WholesaleWorkspace({ pathname, adminToken, onAuthError, requestConfirm, navigate }) {
  const [modals, setModals] = useState([]);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState(null);
  const [pageState, setPageState] = useState(null);
  const Page = WHOLESALE_PAGES[pathname] || Dashboard;

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  // Every call carries the admin's local date so "today" follows their calendar.
  const api = useCallback(async (path, options) => {
    const separator = path.includes("?") ? "&" : "?";
    const fullPath = /[?&]today=/.test(path) ? path : `${path}${separator}today=${localDateString()}`;

    try {
      return await adminRequest(fullPath, adminToken, options);
    } catch (error) {
      if (error.status === 401) onAuthError();
      throw error;
    }
  }, [adminToken, onAuthError]);

  const actions = useMemo(() => {
    const push = (type, props = {}) => setModals((current) => [...current, { key: nextModalKey++, type, props }]);
    const bump = () => setVersion((value) => value + 1);
    const notify = (message, tone = "success") => setNotice({ message, tone, id: Date.now() });

    return {
      openCustomer: (id) => push("customer", { customerId: id }),
      openOrder: (id) => push("order", { orderId: id }),
      newOrder: ({ customer } = {}) => push("order-form", { initialCustomer: customer }),
      editOrder: (order) => push("order-form", { order }),
      newCustomer: () => push("customer-form", {}),
      editCustomer: (customer) => push("customer-form", { customer }),
      recordPayment: ({ order, customer } = {}) => push("payment-form", { order, customer }),
      cancelOrder: (order) => push("cancel-order", { order }),
      confirm: requestConfirm,
      notify,
      goTo: (path, state = null) => {
        setModals([]);
        setPageState(state);
        navigate(path);
      },
      // Runs a mutation, refreshes every open view, and reports the outcome.
      run: async (mutation, successMessage) => {
        try {
          await mutation();
          bump();
          if (successMessage) notify(successMessage);
          return true;
        } catch (error) {
          notify(error.message || "Something went wrong.", "error");
          return false;
        }
      },
      paymentRecorded: ({ payment, order }) => {
        bump();
        notify(`Payment ${formatNpr(payment.amount)} recorded for ${order.orderNumber}. Due now ${formatNpr(order.dueAmount)}.`);
      },
      _push: push,
      _bump: bump
    };
  }, [navigate, requestConfirm]);

  const closeModal = (key) => setModals((current) => current.filter((modal) => modal.key !== key));
  const context = useMemo(() => ({ api, actions, version, pageState }), [api, actions, version, pageState]);

  function renderModal(modal) {
    const close = () => closeModal(modal.key);

    switch (modal.type) {
      case "customer":
        return <CustomerDetail key={modal.key} customerId={modal.props.customerId} onClose={close} />;
      case "order":
        return <OrderDetail key={modal.key} orderId={modal.props.orderId} onClose={close} />;
      case "order-form":
        return (
          <OrderForm
            key={modal.key}
            {...modal.props}
            onClose={close}
            onSaved={(order, { isNew }) => {
              close();
              actions._bump();
              if (isNew) {
                actions.notify(`Order ${order.orderNumber} saved — invoice ${order.invoiceNumber} generated.`);
                actions.openOrder(order.id);
              } else {
                actions.notify(`Order ${order.orderNumber} updated.`);
              }
            }}
          />
        );
      case "customer-form":
        return (
          <CustomerForm
            key={modal.key}
            {...modal.props}
            onClose={close}
            onSaved={(customer) => {
              close();
              actions._bump();
              actions.notify(modal.props.customer ? "Customer updated." : `Customer ${customer.businessName || customer.name} added.`);
              if (!modal.props.customer) actions.openCustomer(customer.id);
            }}
          />
        );
      case "payment-form":
        return <PaymentForm key={modal.key} {...modal.props} onClose={close} />;
      case "cancel-order":
        return (
          <CancelOrderDialog
            key={modal.key}
            order={modal.props.order}
            onClose={close}
            onCancelled={async (reason) => {
              const ok = await actions.run(
                () => api(`/api/wholesale/orders/${modal.props.order.id}/cancel`, { method: "POST", body: { reason } }),
                `Order ${modal.props.order.orderNumber} cancelled.`
              );
              if (ok) close();
              return ok;
            }}
          />
        );
      default:
        return null;
    }
  }

  return (
    <WholesaleContext.Provider value={context}>
      <Page key={pathname} />
      {modals.map(renderModal)}
      {notice ? (
        <div key={notice.id} className={`ws-toast ws-toast-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>
          {notice.message}
        </div>
      ) : null}
    </WholesaleContext.Provider>
  );
}
