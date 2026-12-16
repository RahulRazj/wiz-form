// Shared pieces for the Wholesale admin section.
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { formatDate, localDateString } from "../../lib.js";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "../../icons.jsx";

// Shown on invoices. Add address / PAN / phone here if they should be printed.
export const INVOICE_BUSINESS = { name: "Wizzzey Technologies", lines: [] };

export const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "bank", label: "Bank transfer" },
  { value: "esewa", label: "eSewa" },
  { value: "khalti", label: "Khalti" },
  { value: "fonepay", label: "Fonepay" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" }
];

export function paymentMethodLabel(value) {
  return PAYMENT_METHODS.find((method) => method.value === value)?.label || value;
}

// ---------------------------------------------------------------------------
// Workspace context: API access + cross-page actions (open order, etc.)
// ---------------------------------------------------------------------------

export const WholesaleContext = createContext(null);

export function useWholesale() {
  return useContext(WholesaleContext);
}

// ---------------------------------------------------------------------------
// Status pills (reuse retail pill colors)
// ---------------------------------------------------------------------------

export function getPaymentState(order) {
  if (order.status === "cancelled") return "cancelled";
  if (Number(order.dueAmount) <= 0) return "paid";
  return Number(order.paidAmount) > 0 ? "partial" : "unpaid";
}

const PAYMENT_STATE_META = {
  paid: { label: "Paid", pill: "delivered" },
  partial: { label: "Partially paid", pill: "placed" },
  unpaid: { label: "Unpaid", pill: "exchange" },
  cancelled: { label: "Cancelled", pill: "cancelled" }
};

export function OrderStatePill({ order }) {
  const meta = PAYMENT_STATE_META[getPaymentState(order)];
  return <span className={`status-pill status-pill-${meta.pill}`}>{meta.label}</span>;
}

export function DuePill({ amount }) {
  return Number(amount) > 0
    ? <span className="status-pill status-pill-exchange">Due</span>
    : <span className="status-pill status-pill-delivered">Clear</span>;
}

// ---------------------------------------------------------------------------
// Small hooks
// ---------------------------------------------------------------------------

export function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}

// Loads a paginated admin list; reloads when `path` or the workspace version changes.
export function usePagedList(path) {
  const { api, version } = useWholesale();
  const [state, setState] = useState({ rows: [], pagination: { page: 1, total: 0, totalPages: 0 }, loading: true, error: "" });

  useEffect(() => {
    const controller = new AbortController();
    setState((current) => ({ ...current, loading: true, error: "" }));

    api(path, { signal: controller.signal })
      .then((response) => setState({ rows: response.data || [], pagination: response.pagination, loading: false, error: "" }))
      .catch((error) => {
        if (error.name !== "AbortError") {
          setState((current) => ({ ...current, loading: false, error: error.message || "Failed to load." }));
        }
      });

    return () => controller.abort();
  }, [api, path, version]);

  return state;
}

export function useResource(path) {
  const { api, version } = useWholesale();
  const [state, setState] = useState({ data: null, loading: true, error: "" });

  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    setState((current) => ({ ...current, loading: true, error: "" }));

    api(path, { signal: controller.signal })
      .then((response) => setState({ data: response.data, loading: false, error: "" }))
      .catch((error) => {
        if (error.name !== "AbortError") {
          setState((current) => ({ ...current, loading: false, error: error.message || "Failed to load." }));
        }
      });

    return () => controller.abort();
  }, [api, path, version]);

  return state;
}

// ---------------------------------------------------------------------------
// Modal shell: dialog on desktop, full-screen sheet on phones. Stacks safely.
// ---------------------------------------------------------------------------

const openModals = [];

export function Modal({ title, subtitle, badge, onClose, children, footer, busy = false, size = "", as = "div", onSubmit }) {
  const id = useId();
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = busy ? () => {} : onClose;

  useEffect(() => {
    openModals.push(id);
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.querySelector("[data-autofocus], input:not([type=hidden]), select, textarea")?.focus({ preventScroll: true });

    function handleKeyDown(event) {
      // Only the top-most modal reacts to Escape.
      if (event.key === "Escape" && openModals[openModals.length - 1] === id && !document.querySelector(".custom-confirm-modal")) {
        event.stopPropagation();
        onCloseRef.current();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openModals.splice(openModals.indexOf(id), 1);
      if (!openModals.length) document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, [id]);

  const Tag = as;

  return (
    <div className="image-modal-backdrop bulk-form-backdrop" role="presentation">
      <Tag
        ref={dialogRef}
        className={`bulk-form ${size ? `bulk-form-${size}` : ""}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={onSubmit}
        noValidate={as === "form" ? true : undefined}
      >
        <header className="bulk-form-header">
          <div>
            <h3 id={`${id}-title`}>{title}</h3>
            {badge}
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="bulk-icon-button" onClick={() => onCloseRef.current()} aria-label="Close" disabled={busy}>
            <CloseIcon />
          </button>
        </header>
        <div className="bulk-form-body">{children}</div>
        {footer ? <footer className="bulk-form-footer">{footer}</footer> : null}
      </Tag>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

export function SegmentedControl({ label, options, value, onChange, className = "" }) {
  return (
    <div className={`segmented ${className}`.trim()} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={value === option.value ? "is-selected" : ""}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function shiftDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

export const DATE_PRESETS = [
  { value: "all", label: "All time", range: () => ({ from: "", to: "" }) },
  { value: "month", label: "This month", range: () => ({ from: `${localDateString().slice(0, 7)}-01`, to: localDateString() }) },
  { value: "30d", label: "Last 30 days", range: () => ({ from: shiftDays(-29), to: localDateString() }) },
  { value: "90d", label: "Last 90 days", range: () => ({ from: shiftDays(-89), to: localDateString() }) },
  { value: "year", label: "This year", range: () => ({ from: `${localDateString().slice(0, 4)}-01-01`, to: localDateString() }) },
  { value: "custom", label: "Custom range", range: null }
];

// Preset dropdown + from/to dates (shown for "Custom range").
export function DateRangeFilter({ value, onChange, label = "Date" }) {
  const { preset, from, to } = value;

  function choosePreset(nextPreset) {
    const entry = DATE_PRESETS.find((option) => option.value === nextPreset);
    onChange(entry.range ? { preset: nextPreset, ...entry.range() } : { preset: nextPreset, from, to });
  }

  return (
    <>
      <label>
        <span>{label}</span>
        <select value={preset} onChange={(event) => choosePreset(event.target.value)}>
          {DATE_PRESETS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
      {preset === "custom" ? (
        <>
          <label>
            <span>From</span>
            <input type="date" value={from} max={to || localDateString()} onChange={(event) => onChange({ preset, from: event.target.value, to })} />
          </label>
          <label>
            <span>To</span>
            <input type="date" value={to} min={from || undefined} max={localDateString()} onChange={(event) => onChange({ preset, from, to: event.target.value })} />
          </label>
        </>
      ) : null}
    </>
  );
}

export function describeRange({ from, to }) {
  if (!from && !to) return "All time";
  return `${from ? formatDate(from) : "Start"} – ${to ? formatDate(to) : "Today"}`;
}

export function Pagination({ pagination, page, onPage, loading }) {
  if (!pagination || pagination.totalPages <= 1) return null;

  return (
    <nav className="bulk-pagination" aria-label="Pages">
      <button type="button" className="secondary-button compact-button" disabled={page <= 1 || loading} onClick={() => onPage(page - 1)}>
        <ChevronLeftIcon />
        Prev
      </button>
      <span>Page {pagination.page} of {pagination.totalPages}</span>
      <button type="button" className="secondary-button compact-button" disabled={page >= pagination.totalPages || loading} onClick={() => onPage(page + 1)}>
        Next
        <ChevronRightIcon />
      </button>
    </nav>
  );
}

export function EmptyState({ title, text, action }) {
  return (
    <div className="bulk-empty">
      <strong>{title}</strong>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

export function FieldError({ message }) {
  return message ? <small className="bulk-field-error">{message}</small> : null;
}
