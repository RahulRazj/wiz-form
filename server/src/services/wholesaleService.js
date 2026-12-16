import { WHOLESALE_TABLES } from "../config.js";
import { supabase } from "../lib/supabaseClient.js";
import { logError } from "../lib/logger.js";
import { uploadFile, removeFiles } from "./storageService.js";
import {
    badRequest,
    diffFields,
    normalizePhone,
    parseCancelInput,
    parseCustomerInput,
    parseOrderInput,
    parsePaymentInput
} from "../validators/wholesaleValidators.js";
import { computeWholesaleStats } from "./wholesaleStats.js";

const T = WHOLESALE_TABLES;
const UNIQUE_VIOLATION = "23505";
const PAGE_SIZE = 1000; // Supabase caps a single select at 1000 rows by default.
const CUSTOMER_FIELDS = ["name", "businessName", "phone", "city", "address", "notes"];
const CUSTOMER_EMBED = `customer:${T.customers}(id, name, businessName, phone, city, address)`;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function formatNpr(value) {
    return `Rs. ${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function dbError(error, action) {
    if (error?.code === "42P01" || error?.code === "PGRST205" || /does not exist|Could not find the table/i.test(error?.message || "")) {
        return new Error("Wholesale tables are missing. Run server/migrations/005_create_wholesale.sql in the Supabase SQL editor, then retry.");
    }

    return new Error(`Failed to ${action}: ${error.message}`);
}

function notFound(label) {
    return badRequest(`${label} not found.`, 404);
}

// PostgREST `or()` filters are comma/paren delimited; strip those from free text.
function sanitizeSearch(value) {
    return String(value || "").replace(/[,()*%\\:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

function pagination(page, limit, count) {
    return {
        page,
        limit,
        total: count || 0,
        totalPages: count ? Math.ceil(count / limit) : 0
    };
}

async function fetchAll(buildQuery, action) {
    const rows = [];

    for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error } = await buildQuery().range(offset, offset + PAGE_SIZE - 1);

        if (error) {
            throw dbError(error, action);
        }

        rows.push(...(data || []));

        if (!data || data.length < PAGE_SIZE) {
            return rows;
        }
    }
}

// History is best-effort: a failed audit write is logged but never blocks the change itself.
async function recordHistory(entry) {
    const { error } = await supabase.from(T.history).insert(entry);

    if (error) {
        logError("[wholesale] failed to write change history", { error, entry });
    }
}

async function loadHistory(column, id) {
    const { data, error } = await supabase
        .from(T.history)
        .select("id, created_at, entityType, action, summary, changes")
        .eq(column, id)
        .order("created_at", { ascending: false })
        .limit(50);

    if (error) {
        throw dbError(error, "load change history");
    }

    return data || [];
}

async function findCustomerIdsMatching(term) {
    const digits = term.replace(/\D/g, "");
    const filters = [`name.ilike.%${term}%`, `businessName.ilike.%${term}%`];

    if (digits.length >= 3) {
        filters.push(`phone.ilike.%${digits}%`);
    }

    const { data, error } = await supabase.from(T.customers).select("id").or(filters.join(",")).limit(200);

    if (error) {
        throw dbError(error, "search customers");
    }

    return (data || []).map((row) => row.id);
}

function photoRefs(items) {
    return (items || [])
        .filter((item) => item?.photoPath && item?.photoBucket)
        .map((item) => ({ path: item.photoPath, bucket: item.photoBucket }));
}

async function removePhotos(refs) {
    if (!refs.length) {
        return;
    }

    try {
        await removeFiles(refs);
    } catch (error) {
        logError("[wholesale] failed to remove product photos", { error, refs });
    }
}

// ---------------------------------------------------------------------------
// customers
// ---------------------------------------------------------------------------

const CUSTOMER_SORTS = {
    recent: ["created_at", false],
    name: ["name", true],
    outstanding: ["outstanding", false]
};

export async function listCustomers({ search, sort, withDues, page, limit }) {
    const [column, ascending] = CUSTOMER_SORTS[sort] || CUSTOMER_SORTS.recent;
    const offset = (page - 1) * limit;
    let query = supabase
        .from(T.customerSummary)
        .select("*", { count: "exact" })
        .order(column, { ascending })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

    const term = sanitizeSearch(search);

    if (term) {
        const digits = term.replace(/\D/g, "");
        const filters = [`name.ilike.%${term}%`, `businessName.ilike.%${term}%`, `city.ilike.%${term}%`];
        if (digits.length >= 3) filters.push(`phone.ilike.%${digits}%`);
        query = query.or(filters.join(","));
    }

    if (withDues) {
        query = query.gt("outstanding", 0);
    }

    const { data, error, count } = await query;

    if (error) {
        throw dbError(error, "load customers");
    }

    return { data: data || [], pagination: pagination(page, limit, count) };
}

// Small, fast list for the phone-number picker.
export async function lookupCustomers(search) {
    const term = sanitizeSearch(search);
    let query = supabase
        .from(T.customerSummary)
        .select("id, name, businessName, phone, city, address, outstanding, orderCount")
        .limit(8);

    if (term) {
        const digits = term.replace(/\D/g, "");
        query = digits.length >= 3 && digits.length === term.replace(/[\s+-]/g, "").length
            ? query.ilike("phone", `%${normalizePhone(term) || digits}%`).order("phone")
            : query.or(`name.ilike.%${term}%,businessName.ilike.%${term}%,phone.ilike.%${digits || term}%`).order("name");
    } else {
        query = query.order("updated_at", { ascending: false });
    }

    const { data, error } = await query;

    if (error) {
        throw dbError(error, "search customers");
    }

    return data || [];
}

async function getCustomerRow(id) {
    const { data, error } = await supabase.from(T.customerSummary).select("*").eq("id", id).maybeSingle();

    if (error) {
        throw dbError(error, "load customer");
    }

    if (!data) {
        throw notFound("Customer");
    }

    return data;
}

export async function getCustomer(id) {
    const customer = await getCustomerRow(id);
    const [orders, payments, history] = await Promise.all([
        supabase
            .from(T.orders)
            .select("id, orderNumber, invoiceNumber, orderDate, status, totalQuantity, grandTotal, paidAmount, dueAmount, items")
            .eq("customerId", id)
            .order("orderDate", { ascending: false })
            .order("id", { ascending: false }),
        supabase
            .from(T.payments)
            .select(`id, orderId, amount, paymentDate, method, reference, note, order:${T.orders}(orderNumber)`)
            .eq("customerId", id)
            .order("paymentDate", { ascending: false })
            .order("id", { ascending: false }),
        loadHistory("customerId", id)
    ]);

    if (orders.error) throw dbError(orders.error, "load customer orders");
    if (payments.error) throw dbError(payments.error, "load customer payments");

    return { ...customer, orders: orders.data || [], payments: payments.data || [], history };
}

async function findCustomerByPhone(phone) {
    const { data, error } = await supabase.from(T.customerSummary).select("*").eq("phone", phone).maybeSingle();

    if (error) {
        throw dbError(error, "check customer phone");
    }

    return data;
}

function duplicatePhoneError(existing) {
    const error = badRequest(
        `A customer with phone ${existing.phone} already exists (${existing.businessName || existing.name}).`,
        409
    );
    error.details = { existingCustomer: existing };
    return error;
}

export async function createCustomer(body) {
    const record = parseCustomerInput(body);
    const existing = await findCustomerByPhone(record.phone);

    if (existing) {
        throw duplicatePhoneError(existing);
    }

    const { data, error } = await supabase.from(T.customers).insert(record).select("*").single();

    if (error) {
        if (error.code === UNIQUE_VIOLATION) {
            throw duplicatePhoneError((await findCustomerByPhone(record.phone)) || record);
        }

        throw dbError(error, "create customer");
    }

    await recordHistory({
        entityType: "customer",
        entityId: data.id,
        customerId: data.id,
        action: "created",
        summary: `Customer ${data.businessName || data.name} (${data.phone}) added`
    });

    return getCustomerRow(data.id);
}

export async function updateCustomer(id, body) {
    const before = await getCustomerRow(id);
    const record = parseCustomerInput(body);

    if (record.phone !== before.phone) {
        const existing = await findCustomerByPhone(record.phone);
        if (existing) throw duplicatePhoneError(existing);
    }

    const { error } = await supabase
        .from(T.customers)
        .update({ ...record, updated_at: new Date().toISOString() })
        .eq("id", id);

    if (error) {
        if (error.code === UNIQUE_VIOLATION) {
            throw duplicatePhoneError((await findCustomerByPhone(record.phone)) || record);
        }

        throw dbError(error, "update customer");
    }

    const changes = diffFields(before, record, CUSTOMER_FIELDS);

    if (Object.keys(changes).length) {
        await recordHistory({
            entityType: "customer",
            entityId: id,
            customerId: id,
            action: "updated",
            summary: `Customer details updated (${Object.keys(changes).join(", ")})`,
            changes
        });
    }

    return getCustomerRow(id);
}

export async function deleteCustomer(id) {
    const customer = await getCustomerRow(id);
    const { count, error: countError } = await supabase
        .from(T.orders)
        .select("id", { count: "exact", head: true })
        .eq("customerId", id);

    if (countError) {
        throw dbError(countError, "check customer orders");
    }

    if (count > 0) {
        throw badRequest("This customer has orders and cannot be deleted. Cancel or delete their orders first.");
    }

    const { error } = await supabase.from(T.customers).delete().eq("id", id);

    if (error) {
        throw dbError(error, "delete customer");
    }

    await recordHistory({
        entityType: "customer",
        entityId: id,
        customerId: id,
        action: "deleted",
        summary: `Customer ${customer.businessName || customer.name} (${customer.phone}) deleted`,
        changes: { before: diffFields({}, customer, CUSTOMER_FIELDS) }
    });

    return { id };
}

// ---------------------------------------------------------------------------
// orders
// ---------------------------------------------------------------------------

export async function listOrders({ search, status, payment, from, to, customerId, page, limit }) {
    const offset = (page - 1) * limit;
    let query = supabase
        .from(T.orders)
        .select(`*, ${CUSTOMER_EMBED}`, { count: "exact" })
        .order("orderDate", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

    const term = sanitizeSearch(search);

    if (term) {
        const customerIds = await findCustomerIdsMatching(term);
        const filters = [`orderNumber.ilike.%${term}%`, `invoiceNumber.ilike.%${term}%`];
        if (customerIds.length) filters.push(`customerId.in.(${customerIds.join(",")})`);
        query = query.or(filters.join(","));
    }

    if (status === "active" || status === "cancelled") query = query.eq("status", status);
    if (customerId) query = query.eq("customerId", customerId);
    if (from) query = query.gte("orderDate", from);
    if (to) query = query.lte("orderDate", to);

    if (payment === "paid") {
        query = query.eq("status", "active").lte("dueAmount", 0);
    } else if (payment === "partial") {
        query = query.gt("dueAmount", 0).gt("paidAmount", 0);
    } else if (payment === "unpaid") {
        query = query.gt("dueAmount", 0).lte("paidAmount", 0);
    }

    const { data, error, count } = await query;

    if (error) {
        throw dbError(error, "load orders");
    }

    return { data: data || [], pagination: pagination(page, limit, count) };
}

async function getOrderRow(id) {
    const { data, error } = await supabase.from(T.orders).select(`*, ${CUSTOMER_EMBED}`).eq("id", id).maybeSingle();

    if (error) {
        throw dbError(error, "load order");
    }

    if (!data) {
        throw notFound("Order");
    }

    return data;
}

export async function getOrder(id) {
    const order = await getOrderRow(id);
    const [payments, history] = await Promise.all([
        supabase
            .from(T.payments)
            .select("*")
            .eq("orderId", id)
            .order("paymentDate", { ascending: true })
            .order("id", { ascending: true }),
        loadHistory("orderId", id)
    ]);

    if (payments.error) {
        throw dbError(payments.error, "load order payments");
    }

    return { ...order, payments: payments.data || [], history };
}

export async function createOrder(body, { today } = {}) {
    const { customerId: requestedCustomerId, newCustomer, order } = parseOrderInput(body, { today });
    const customer = newCustomer ? await createCustomer(newCustomer) : await getCustomerRow(requestedCustomerId);

    const { data, error } = await supabase
        .from(T.orders)
        .insert({ ...order, customerId: customer.id })
        .select("id, orderNumber, invoiceNumber, grandTotal")
        .single();

    if (error) {
        throw dbError(error, "create order");
    }

    await recordHistory({
        entityType: "order",
        entityId: data.id,
        orderId: data.id,
        customerId: customer.id,
        action: "created",
        summary: `Order ${data.orderNumber} created with invoice ${data.invoiceNumber} — ${formatNpr(data.grandTotal)}, ${order.items.length} row(s)`
    });

    return getOrder(data.id);
}

export async function updateOrder(id, body, { today } = {}) {
    const before = await getOrderRow(id);

    if (before.status === "cancelled") {
        throw badRequest("Cancelled orders cannot be edited.");
    }

    // The customer of an existing order doesn't change; payments are tied to it.
    const { order } = parseOrderInput({ ...body, customerId: before.customerId, newCustomer: null }, { today });

    if (order.grandTotal + 0.001 < Number(before.paidAmount)) {
        throw badRequest(
            `The new total ${formatNpr(order.grandTotal)} is less than the ${formatNpr(before.paidAmount)} already paid. Remove a payment first.`
        );
    }

    const { error } = await supabase.from(T.orders).update(order).eq("id", id);

    if (error) {
        throw dbError(error, "update order");
    }

    const keptPaths = new Set(order.items.map((item) => item.photoPath).filter(Boolean));
    await removePhotos(photoRefs(before.items).filter((ref) => !keptPaths.has(ref.path)));

    const changes = diffFields(before, order, ["orderDate", "grandTotal", "totalQuantity", "notes"]);
    if (JSON.stringify(before.items) !== JSON.stringify(order.items)) {
        changes.items = { from: `${before.items.length} row(s)`, to: `${order.items.length} row(s)` };
    }

    if (Object.keys(changes).length) {
        await recordHistory({
            entityType: "order",
            entityId: id,
            orderId: id,
            customerId: before.customerId,
            action: "updated",
            summary: changes.grandTotal
                ? `Order updated — total ${formatNpr(changes.grandTotal.from)} → ${formatNpr(changes.grandTotal.to)}`
                : `Order updated (${Object.keys(changes).join(", ")})`,
            changes
        });
    }

    return getOrder(id);
}

export async function cancelOrder(id, body) {
    const { reason } = parseCancelInput(body);
    const order = await getOrderRow(id);

    if (order.status === "cancelled") {
        throw badRequest("This order is already cancelled.");
    }

    if (Number(order.paidAmount) > 0) {
        throw badRequest(`This order has ${formatNpr(order.paidAmount)} in payments. Delete those payments before cancelling it.`);
    }

    const { error } = await supabase
        .from(T.orders)
        .update({ status: "cancelled", cancelledAt: new Date().toISOString(), cancelReason: reason })
        .eq("id", id);

    if (error) {
        throw dbError(error, "cancel order");
    }

    await recordHistory({
        entityType: "order",
        entityId: id,
        orderId: id,
        customerId: order.customerId,
        action: "cancelled",
        summary: `Order ${order.orderNumber} cancelled${reason ? `: ${reason}` : ""}`,
        changes: { status: { from: "active", to: "cancelled" }, grandTotal: order.grandTotal }
    });

    return getOrder(id);
}

export async function deleteOrder(id) {
    const order = await getOrderRow(id);
    const { count, error: countError } = await supabase
        .from(T.payments)
        .select("id", { count: "exact", head: true })
        .eq("orderId", id);

    if (countError) {
        throw dbError(countError, "check order payments");
    }

    if (count > 0) {
        throw badRequest("This order has payments. Delete its payments before deleting the order.");
    }

    const { error } = await supabase.from(T.orders).delete().eq("id", id);

    if (error) {
        throw dbError(error, "delete order");
    }

    await removePhotos(photoRefs(order.items));
    await recordHistory({
        entityType: "order",
        entityId: id,
        orderId: id,
        customerId: order.customerId,
        action: "deleted",
        summary: `Order ${order.orderNumber} (invoice ${order.invoiceNumber}, ${formatNpr(order.grandTotal)}) deleted`,
        changes: { orderDate: order.orderDate, grandTotal: order.grandTotal, items: order.items.length }
    });

    return { id };
}

export async function uploadProductPhoto(file) {
    const upload = await uploadFile(file, "wholesale", "product");
    return { photoUrl: upload.publicUrl, photoPath: upload.path, photoBucket: upload.bucket };
}

// ---------------------------------------------------------------------------
// payments
// ---------------------------------------------------------------------------

export async function listPayments({ search, from, to, method, page, limit }) {
    const offset = (page - 1) * limit;
    let query = supabase
        .from(T.payments)
        .select(`*, order:${T.orders}(id, orderNumber, invoiceNumber, grandTotal, dueAmount), ${CUSTOMER_EMBED}`, { count: "exact" })
        .order("paymentDate", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + limit - 1);

    const term = sanitizeSearch(search);

    if (term) {
        const customerIds = await findCustomerIdsMatching(term);
        const { data: orders, error } = await supabase
            .from(T.orders)
            .select("id")
            .or(`orderNumber.ilike.%${term}%,invoiceNumber.ilike.%${term}%`)
            .limit(200);

        if (error) {
            throw dbError(error, "search orders");
        }

        const filters = [`reference.ilike.%${term}%`];
        if (customerIds.length) filters.push(`customerId.in.(${customerIds.join(",")})`);
        if (orders?.length) filters.push(`orderId.in.(${orders.map((row) => row.id).join(",")})`);
        query = query.or(filters.join(","));
    }

    if (from) query = query.gte("paymentDate", from);
    if (to) query = query.lte("paymentDate", to);
    if (method) query = query.eq("method", method);

    const { data, error, count } = await query;

    if (error) {
        throw dbError(error, "load payments");
    }

    return { data: data || [], pagination: pagination(page, limit, count) };
}

export async function createPayment(body, { today } = {}) {
    const payment = parsePaymentInput(body, { today });
    const order = await getOrderRow(payment.orderId);

    if (order.status === "cancelled") {
        throw badRequest("Payments cannot be recorded on a cancelled order.");
    }

    if (payment.amount > Number(order.dueAmount) + 0.001) {
        throw badRequest(`Amount is more than the ${formatNpr(order.dueAmount)} due on ${order.orderNumber}.`);
    }

    const { data, error } = await supabase
        .from(T.payments)
        .insert({ ...payment, customerId: order.customerId })
        .select("*")
        .single();

    if (error) {
        throw dbError(error, "record payment");
    }

    const updatedOrder = await getOrderRow(order.id);

    await recordHistory({
        entityType: "payment",
        entityId: data.id,
        orderId: order.id,
        customerId: order.customerId,
        action: "created",
        summary: `Payment ${formatNpr(data.amount)} (${data.method}) received for ${order.orderNumber} — due now ${formatNpr(updatedOrder.dueAmount)}`,
        changes: { paymentDate: data.paymentDate, reference: data.reference }
    });

    return { payment: data, order: updatedOrder };
}

export async function deletePayment(id) {
    const { data: payment, error: loadError } = await supabase.from(T.payments).select("*").eq("id", id).maybeSingle();

    if (loadError) {
        throw dbError(loadError, "load payment");
    }

    if (!payment) {
        throw notFound("Payment");
    }

    const { error } = await supabase.from(T.payments).delete().eq("id", id);

    if (error) {
        throw dbError(error, "delete payment");
    }

    const order = await getOrderRow(payment.orderId);

    await recordHistory({
        entityType: "payment",
        entityId: id,
        orderId: payment.orderId,
        customerId: payment.customerId,
        action: "deleted",
        summary: `Payment ${formatNpr(payment.amount)} of ${payment.paymentDate} removed from ${order.orderNumber} — due now ${formatNpr(order.dueAmount)}`,
        changes: { amount: payment.amount, method: payment.method, paymentDate: payment.paymentDate, reference: payment.reference }
    });

    return { id, order };
}

// ---------------------------------------------------------------------------
// dashboard
// ---------------------------------------------------------------------------

export async function getWholesaleStats({ from, to, today }) {
    const [orders, payments, customers] = await Promise.all([
        fetchAll(
            () => supabase.from(T.orders).select("id, customerId, orderDate, status, items, totalQuantity, grandTotal, dueAmount").order("id"),
            "load orders for dashboard"
        ),
        fetchAll(() => supabase.from(T.payments).select("id, paymentDate, amount").order("id"), "load payments for dashboard"),
        fetchAll(() => supabase.from(T.customers).select("id, name, businessName, phone, created_at").order("id"), "load customers for dashboard")
    ]);

    return computeWholesaleStats(
        {
            orders,
            payments,
            customers: customers.map((customer) => ({ ...customer, createdDate: String(customer.created_at || "").slice(0, 10) }))
        },
        { from, to, today }
    );
}

