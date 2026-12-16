import { Router } from "express";
import multer from "multer";
import { MAX_FILE_SIZE, MAX_LIMIT } from "../config.js";
import { requireAdminToken } from "../middleware/adminAuth.js";
import { normalizeText, clampNumber } from "../utils/text.js";
import { validateFileCollection } from "../validators/submissionValidators.js";
import { ORDER_PAYMENT_FILTERS, PAYMENT_METHODS, parseOptionalDate } from "../validators/wholesaleValidators.js";
import {
    listCustomers,
    lookupCustomers,
    getCustomer,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    listOrders,
    getOrder,
    createOrder,
    updateOrder,
    cancelOrder,
    deleteOrder,
    uploadProductPhoto,
    listPayments,
    createPayment,
    deletePayment,
    getWholesaleStats
} from "../services/wholesaleService.js";

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 2 }
});

const router = Router();

// Every wholesale endpoint is admin-only.
router.use(requireAdminToken);

// Wraps an async handler so errors reach the shared error middleware.
const handle = (fn) => async (req, res, next) => {
    try {
        await fn(req, res);
    } catch (error) {
        next(error);
    }
};

// The admin's local date, so "today" follows their calendar, not the server's.
const clientToday = (req) => parseOptionalDate(req.query.today) || undefined;

function paging(req) {
    return {
        page: clampNumber(req.query.page, 1, Number.MAX_SAFE_INTEGER, 1),
        limit: clampNumber(req.query.limit, 1, MAX_LIMIT, 20)
    };
}

function idParam(req) {
    const id = Number.parseInt(req.params.id, 10);

    if (!Number.isFinite(id) || id <= 0) {
        const error = new Error("A valid id is required.");
        error.statusCode = 400;
        throw error;
    }

    return id;
}

// --- dashboard ---------------------------------------------------------------
router.get("/stats", handle(async (req, res) => {
    res.json({
        data: await getWholesaleStats({
            from: parseOptionalDate(req.query.from),
            to: parseOptionalDate(req.query.to),
            today: clientToday(req)
        })
    });
}));

// --- customers ---------------------------------------------------------------
router.get("/customers", handle(async (req, res) => {
    res.json(await listCustomers({
        ...paging(req),
        search: normalizeText(req.query.search),
        sort: normalizeText(req.query.sort),
        withDues: req.query.withDues === "true"
    }));
}));

router.get("/customers/lookup", handle(async (req, res) => {
    res.json({ data: await lookupCustomers(normalizeText(req.query.q)) });
}));

router.get("/customers/:id", handle(async (req, res) => {
    res.json({ data: await getCustomer(idParam(req)) });
}));

router.post("/customers", handle(async (req, res) => {
    res.status(201).json({ message: "Customer added.", data: await createCustomer(req.body) });
}));

router.put("/customers/:id", handle(async (req, res) => {
    res.json({ message: "Customer updated.", data: await updateCustomer(idParam(req), req.body) });
}));

router.delete("/customers/:id", handle(async (req, res) => {
    res.json({ message: "Customer deleted.", data: await deleteCustomer(idParam(req)) });
}));

// --- orders ------------------------------------------------------------------
router.get("/orders", handle(async (req, res) => {
    const payment = normalizeText(req.query.payment).toLowerCase();
    const customerId = Number.parseInt(req.query.customerId, 10);

    res.json(await listOrders({
        ...paging(req),
        search: normalizeText(req.query.search),
        status: normalizeText(req.query.status).toLowerCase(),
        payment: ORDER_PAYMENT_FILTERS.includes(payment) ? payment : "",
        from: parseOptionalDate(req.query.from),
        to: parseOptionalDate(req.query.to),
        customerId: Number.isFinite(customerId) && customerId > 0 ? customerId : null
    }));
}));

router.get("/orders/:id", handle(async (req, res) => {
    res.json({ data: await getOrder(idParam(req)) });
}));

router.post("/orders", handle(async (req, res) => {
    res.status(201).json({ message: "Order saved and invoice generated.", data: await createOrder(req.body, { today: clientToday(req) }) });
}));

router.put("/orders/:id", handle(async (req, res) => {
    res.json({ message: "Order updated.", data: await updateOrder(idParam(req), req.body, { today: clientToday(req) }) });
}));

router.post("/orders/:id/cancel", handle(async (req, res) => {
    res.json({ message: "Order cancelled.", data: await cancelOrder(idParam(req), req.body) });
}));

router.delete("/orders/:id", handle(async (req, res) => {
    res.json({ message: "Order deleted.", data: await deleteOrder(idParam(req)) });
}));

router.post("/photos", upload.single("photo"), handle(async (req, res) => {
    validateFileCollection(req.file ? [req.file] : [], ["image/jpeg", "image/png", "image/webp", "image/avif"], "photo");
    res.status(201).json({ data: await uploadProductPhoto(req.file) });
}));

// --- payments ----------------------------------------------------------------
router.get("/payments", handle(async (req, res) => {
    const method = normalizeText(req.query.method).toLowerCase();

    res.json(await listPayments({
        ...paging(req),
        search: normalizeText(req.query.search),
        from: parseOptionalDate(req.query.from),
        to: parseOptionalDate(req.query.to),
        method: PAYMENT_METHODS.includes(method) ? method : ""
    }));
}));

router.post("/payments", handle(async (req, res) => {
    res.status(201).json({ message: "Payment recorded.", data: await createPayment(req.body, { today: clientToday(req) }) });
}));

router.delete("/payments/:id", handle(async (req, res) => {
    res.json({ message: "Payment deleted.", data: await deletePayment(idParam(req)) });
}));

export default router;
