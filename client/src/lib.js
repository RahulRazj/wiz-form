// Small helpers shared by the public form and the admin console.

const API_URL = import.meta.env.API_URL || "";

export function apiUrl(path) {
  if (import.meta.env.DEV || !API_URL) {
    return path;
  }

  return new URL(path, API_URL).toString();
}

const currencyFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
});

export function formatCurrency(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? currencyFormatter.format(amount) : "—";
}

// Nepalese Rupees, used throughout the wholesale section: "Rs. 1,23,456" (decimals only when present).
export function formatNpr(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return "—";
  }

  const hasPaisa = Math.round(amount * 100) % 100 !== 0;
  return `Rs. ${amount.toLocaleString("en-IN", { minimumFractionDigits: hasPaisa ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// Compact NPR for chart axes and tight tiles: Rs 950, Rs 12.5K, Rs 3.2L, Rs 1.4Cr.
export function formatCompactNpr(value) {
  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return "—";
  }

  const abs = Math.abs(amount);
  const trim = (number) => String(Number(number.toFixed(Math.abs(number) >= 100 ? 0 : 1)));

  if (abs >= 1e7) return `Rs ${trim(amount / 1e7)}Cr`;
  if (abs >= 1e5) return `Rs ${trim(amount / 1e5)}L`;
  if (abs >= 1e3) return `Rs ${trim(amount / 1e3)}K`;
  return `Rs ${Math.round(amount)}`;
}

export function formatNumber(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString("en-IN") : "—";
}

// The admin's local calendar date as YYYY-MM-DD.
export function localDateString(date = new Date()) {
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDate(value) {
  if (!value) {
    return "—";
  }

  // Date-only strings are calendar dates; parse as local so they don't shift a day.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// fetch wrapper for admin endpoints: adds the token, parses JSON, throws readable
// errors (with .status and any server-provided .details). FormData is sent as-is.
export async function adminRequest(path, adminToken, { method = "GET", body, signal } = {}) {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const response = await fetch(apiUrl(path), {
    method,
    signal,
    headers: {
      "X-Admin-Token": adminToken,
      ...(body !== undefined && !isFormData ? { "Content-Type": "application/json" } : {})
    },
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body)
  });

  const responseBody = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(responseBody.error || responseBody.message || `Request failed (${response.status}).`);
    error.status = response.status;
    error.details = responseBody.details;
    throw error;
  }

  return responseBody;
}
