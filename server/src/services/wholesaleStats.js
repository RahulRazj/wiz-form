// Wholesale dashboard figures. Pure functions over plain rows so they can be
// unit-tested without Supabase. Dates are "YYYY-MM-DD" strings handled in UTC;
// "today" comes from the admin's browser so ranges follow their calendar.

import { roundMoney, isValidDateString } from "../validators/wholesaleValidators.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TOP_LIMIT = 5;

function toDate(value) {
    return new Date(`${value}T00:00:00Z`);
}

function toKey(date) {
    return date.toISOString().slice(0, 10);
}

function addDays(value, days) {
    const date = toDate(value);
    date.setUTCDate(date.getUTCDate() + days);
    return toKey(date);
}

function startOfMonth(value, monthOffset = 0) {
    const date = toDate(value);
    return toKey(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + monthOffset, 1)));
}

function startOfYear(value, yearOffset = 0) {
    return `${toDate(value).getUTCFullYear() + yearOffset}-01-01`;
}

function daysBetween(start, end) {
    return Math.round((toDate(end) - toDate(start)) / 86_400_000);
}

function minDate(a, b) {
    return a < b ? a : b;
}

function maxDate(a, b) {
    return a > b ? a : b;
}

function dayLabel(value) {
    const date = toDate(value);
    return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function monthLabel(value) {
    const date = toDate(value);
    return `${MONTHS[date.getUTCMonth()]} '${String(date.getUTCFullYear()).slice(2)}`;
}

function buildBuckets(start, end, granularity) {
    const buckets = [];

    if (granularity === "day") {
        for (let day = start; day <= end; day = addDays(day, 1)) {
            buckets.push({ start: day, end: day, label: dayLabel(day) });
        }
    } else if (granularity === "week") {
        for (let weekStart = start; weekStart <= end; weekStart = addDays(weekStart, 7)) {
            buckets.push({ start: weekStart, end: minDate(addDays(weekStart, 6), end), label: dayLabel(weekStart) });
        }
    } else if (granularity === "month") {
        for (let month = startOfMonth(start); month <= end; month = startOfMonth(month, 1)) {
            buckets.push({
                start: maxDate(month, start),
                end: minDate(addDays(startOfMonth(month, 1), -1), end),
                label: monthLabel(month)
            });
        }
    } else {
        for (let year = startOfYear(start); year <= end; year = startOfYear(year, 1)) {
            buckets.push({
                start: maxDate(year, start),
                end: minDate(addDays(startOfYear(year, 1), -1), end),
                label: year.slice(0, 4)
            });
        }
    }

    return buckets;
}

export function pickGranularity(start, end) {
    const days = daysBetween(start, end) + 1;

    if (days <= 45) return "day";
    if (days <= 190) return "week";
    if (days <= 3 * 366) return "month";
    return "year";
}

// Resolves the filter window. Missing `from` means "since the first record".
export function resolveStatsWindow({ from, to, today, earliest }) {
    const resolvedToday = isValidDateString(today || "") ? today : new Date().toISOString().slice(0, 10);
    let end = isValidDateString(to || "") ? to : resolvedToday;
    let start = isValidDateString(from || "") ? from : (earliest && earliest < end ? earliest : end);

    if (start > end) {
        [start, end] = [end, start];
    }

    const granularity = pickGranularity(start, end);
    return { start, end, today: resolvedToday, granularity, buckets: buildBuckets(start, end, granularity) };
}

function num(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * orders:    [{ customerId, orderDate, status, items, totalQuantity, grandTotal, dueAmount }]
 * payments:  [{ paymentDate, amount }]
 * customers: [{ id, name, businessName, phone, createdDate }]
 */
export function computeWholesaleStats({ orders = [], payments = [], customers = [] }, { from, to, today } = {}) {
    const validOrders = orders.filter((row) => isValidDateString(String(row?.orderDate || "")));
    const validPayments = payments.filter((row) => isValidDateString(String(row?.paymentDate || "")));
    const earliest = [...validOrders.map((row) => row.orderDate), ...validPayments.map((row) => row.paymentDate)]
        .reduce((min, date) => (min && min < date ? min : date), null);
    const window = resolveStatsWindow({ from, to, today, earliest });
    const inWindow = (date, start = window.start, end = window.end) => date >= start && date <= end;

    const activeOrders = validOrders.filter((row) => row.status !== "cancelled");
    const ordersInRange = activeOrders.filter((row) => inWindow(row.orderDate));
    const paymentsInRange = validPayments.filter((row) => inWindow(row.paymentDate));
    const sales = roundMoney(ordersInRange.reduce((sum, row) => sum + num(row.grandTotal), 0));
    const received = roundMoney(paymentsInRange.reduce((sum, row) => sum + num(row.amount), 0));

    const dueByCustomer = new Map();
    activeOrders.forEach((row) => {
        const entry = dueByCustomer.get(row.customerId) || { outstanding: 0, openOrders: 0 };
        entry.outstanding += num(row.dueAmount);
        entry.openOrders += num(row.dueAmount) > 0 ? 1 : 0;
        dueByCustomer.set(row.customerId, entry);
    });

    const customersById = new Map(customers.map((customer) => [customer.id, customer]));
    const topDues = [...dueByCustomer.entries()]
        .filter(([, entry]) => entry.outstanding > 0)
        .map(([customerId, entry]) => {
            const customer = customersById.get(customerId) || {};
            return {
                customerId,
                name: customer.businessName || customer.name || "Unknown customer",
                contact: customer.businessName ? customer.name : null,
                phone: customer.phone || null,
                outstanding: roundMoney(entry.outstanding),
                openOrders: entry.openOrders
            };
        })
        .sort((a, b) => b.outstanding - a.outstanding)
        .slice(0, TOP_LIMIT);

    const brands = new Map();
    ordersInRange.forEach((row) => {
        (Array.isArray(row.items) ? row.items : []).forEach((item) => {
            const name = String(item?.brand || "").trim();
            if (!name) return;
            const key = name.toLowerCase();
            const entry = brands.get(key) || { brand: name, quantity: 0, sales: 0 };
            entry.quantity += num(item.quantity);
            entry.sales += num(item.lineTotal ?? num(item.quantity) * num(item.rate));
            brands.set(key, entry);
        });
    });

    const trend = window.buckets.map((bucket) => {
        const bucketOrders = ordersInRange.filter((row) => inWindow(row.orderDate, bucket.start, bucket.end));
        const bucketPayments = paymentsInRange.filter((row) => inWindow(row.paymentDate, bucket.start, bucket.end));
        return {
            ...bucket,
            orders: bucketOrders.length,
            sales: roundMoney(bucketOrders.reduce((sum, row) => sum + num(row.grandTotal), 0)),
            received: roundMoney(bucketPayments.reduce((sum, row) => sum + num(row.amount), 0))
        };
    });

    const outstanding = roundMoney([...dueByCustomer.values()].reduce((sum, entry) => sum + entry.outstanding, 0));

    return {
        from: window.start,
        to: window.end,
        today: window.today,
        granularity: window.granularity,
        totals: {
            customers: customers.length,
            newCustomers: customers.filter((customer) => customer.createdDate && inWindow(customer.createdDate)).length,
            orders: ordersInRange.length,
            cancelledOrders: validOrders.filter((row) => row.status === "cancelled" && inWindow(row.orderDate)).length,
            units: ordersInRange.reduce((sum, row) => sum + num(row.totalQuantity), 0),
            sales,
            paymentsReceived: received,
            paymentsCount: paymentsInRange.length,
            // Dues are a balance, not a flow: always the current all-time figure.
            outstanding,
            customersWithDues: [...dueByCustomer.values()].filter((entry) => entry.outstanding > 0).length
        },
        trend,
        topDues,
        topBrands: [...brands.values()]
            .map((entry) => ({ ...entry, sales: roundMoney(entry.sales) }))
            .sort((a, b) => b.quantity - a.quantity || b.sales - a.sales)
            .slice(0, TOP_LIMIT)
    };
}
