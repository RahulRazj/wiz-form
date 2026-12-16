import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
    diffFields,
    normalizePhone,
    parseCustomerInput,
    parseOrderInput,
    parsePaymentInput
} from "../src/validators/wholesaleValidators.js";
import { computeWholesaleStats, pickGranularity } from "../src/services/wholesaleStats.js";

const TODAY = "2026-12-11";

function expect400(fn, pattern) {
    assert.throws(fn, (error) => {
        assert.equal(error.statusCode, 400);
        assert.match(error.message, pattern);
        return true;
    });
}

describe("normalizePhone", () => {
    test("keeps digits only and drops Nepal's +977 prefix from mobile numbers", () => {
        assert.equal(normalizePhone("+977 980-123 4567"), "9801234567");
        assert.equal(normalizePhone("977-9801234567"), "9801234567");
        assert.equal(normalizePhone("01-4412345"), "014412345");
    });
});

describe("parseCustomerInput", () => {
    test("normalizes the phone and trims optional fields to null", () => {
        const customer = parseCustomerInput({ name: " Sita ", phone: "+977 9801111111", city: " " });

        assert.deepEqual(customer, {
            name: "Sita",
            businessName: null,
            phone: "9801111111",
            city: null,
            address: null,
            notes: null
        });
    });

    test("requires a name and a 7–15 digit phone", () => {
        expect400(() => parseCustomerInput({ name: "", phone: "9801111111" }), /name is required/);
        expect400(() => parseCustomerInput({ name: "A", phone: "123" }), /phone/);
    });
});

describe("parseOrderInput", () => {
    const ITEMS = [
        { brand: "Nike", size: "M", quantity: "12", rate: "450.5", photoUrl: "https://cdn.example/a.jpg", photoPath: "wholesale/a.jpg", photoBucket: "b" },
        { brand: "Puma", quantity: 3, rate: 1000 }
    ];

    test("computes line totals, quantity and grand total", () => {
        const { customerId, newCustomer, order } = parseOrderInput({ customerId: 4, items: ITEMS, orderDate: "2026-12-01" }, { today: TODAY });

        assert.equal(customerId, 4);
        assert.equal(newCustomer, null);
        assert.equal(order.items[0].lineTotal, 5406);
        assert.equal(order.items[1].lineTotal, 3000);
        assert.equal(order.items[1].photoUrl, null);
        assert.equal(order.totalQuantity, 15);
        assert.equal(order.grandTotal, 8406);
    });

    test("accepts a new customer instead of an existing id", () => {
        const { customerId, newCustomer } = parseOrderInput(
            { newCustomer: { name: "Hari", phone: "9802222222" }, items: ITEMS },
            { today: TODAY }
        );

        assert.equal(customerId, null);
        assert.equal(newCustomer.phone, "9802222222");
    });

    test("defaults the order date to the admin's today", () => {
        assert.equal(parseOrderInput({ customerId: 1, items: ITEMS }, { today: TODAY }).order.orderDate, TODAY);
    });

    const INVALID = [
        ["no customer", { customerId: null }, /customer is required/],
        ["no rows", { items: [] }, /at least one product row/],
        ["missing brand", { items: [{ brand: "", quantity: 1, rate: 1 }] }, /Row 1: brand is required/],
        ["fractional quantity", { items: [{ brand: "A", quantity: 1.5, rate: 1 }] }, /quantity/],
        ["missing rate", { items: [{ brand: "A", quantity: 1 }] }, /rate is required/],
        ["non-uploaded photo", { items: [{ brand: "A", quantity: 1, rate: 1, photoUrl: "javascript:alert(1)" }] }, /photo/],
        ["future date", { orderDate: "2026-12-12" }, /cannot be in the future/]
    ];

    for (const [name, override, pattern] of INVALID) {
        test(`rejects ${name}`, () => {
            expect400(() => parseOrderInput({ customerId: 1, items: ITEMS, ...override }, { today: TODAY }), pattern);
        });
    }
});

describe("parsePaymentInput", () => {
    test("normalizes method and defaults the date", () => {
        const payment = parsePaymentInput({ orderId: "7", amount: "1500.255", method: "eSewa" }, { today: TODAY });

        assert.deepEqual(payment, {
            orderId: 7,
            amount: 1500.26,
            paymentDate: TODAY,
            method: "esewa",
            reference: null,
            note: null
        });
    });

    test("rejects zero amounts and unknown methods", () => {
        expect400(() => parsePaymentInput({ orderId: 1, amount: 0 }, { today: TODAY }), /amount/);
        expect400(() => parsePaymentInput({ orderId: 1, amount: 10, method: "crypto" }, { today: TODAY }), /method/);
    });
});

describe("diffFields", () => {
    test("reports only changed fields", () => {
        assert.deepEqual(
            diffFields({ name: "A", phone: "1", city: null }, { name: "A", phone: "2", city: undefined }, ["name", "phone", "city"]),
            { phone: { from: "1", to: "2" } }
        );
    });
});

describe("computeWholesaleStats", () => {
    const customers = [
        { id: 1, name: "Sita", businessName: "Sita Traders", phone: "9801", createdDate: "2026-01-05" },
        { id: 2, name: "Hari", businessName: null, phone: "9802", createdDate: "2026-12-02" }
    ];
    const orders = [
        { customerId: 1, orderDate: "2026-12-01", status: "active", totalQuantity: 10, grandTotal: 10000, dueAmount: 4000, items: [{ brand: "Nike", quantity: 10, lineTotal: 10000 }] },
        { customerId: 2, orderDate: "2026-12-05", status: "active", totalQuantity: 5, grandTotal: 2500, dueAmount: 2500, items: [{ brand: "nike", quantity: 5, lineTotal: 2500 }] },
        { customerId: 2, orderDate: "2026-12-06", status: "cancelled", totalQuantity: 1, grandTotal: 999, dueAmount: 0, items: [] },
        { customerId: 1, orderDate: "2026-10-01", status: "active", totalQuantity: 2, grandTotal: 3000, dueAmount: 1000, items: [{ brand: "Puma", quantity: 2, lineTotal: 3000 }] }
    ];
    const payments = [
        { paymentDate: "2026-12-03", amount: 6000 },
        { paymentDate: "2026-10-02", amount: 2000 }
    ];

    test("range totals use order/payment dates; dues are the current all-time balance", () => {
        const stats = computeWholesaleStats({ orders, payments, customers }, { from: "2026-12-01", to: "2026-12-11", today: TODAY });

        assert.deepEqual(stats.totals, {
            customers: 2,
            newCustomers: 1,
            orders: 2,
            cancelledOrders: 1,
            units: 15,
            sales: 12500,
            paymentsReceived: 6000,
            paymentsCount: 1,
            outstanding: 7500,
            customersWithDues: 2
        });
        assert.equal(stats.granularity, "day");
        assert.equal(stats.trend.length, 11);
        assert.equal(stats.trend[0].sales, 10000);
        assert.equal(stats.trend[2].received, 6000);
    });

    test("top dues name the business and rank by outstanding; brands merge case-insensitively", () => {
        const stats = computeWholesaleStats({ orders, payments, customers }, { from: "2026-12-01", to: TODAY, today: TODAY });

        assert.equal(stats.topDues[0].name, "Sita Traders");
        assert.equal(stats.topDues[0].outstanding, 5000);
        assert.equal(stats.topDues[0].openOrders, 2);
        assert.equal(stats.topBrands[0].brand, "Nike");
        assert.equal(stats.topBrands[0].quantity, 15);
    });

    test("without a from date the window starts at the first record", () => {
        const stats = computeWholesaleStats({ orders, payments, customers }, { today: TODAY });

        assert.equal(stats.from, "2026-10-01");
        assert.equal(stats.to, TODAY);
        assert.equal(stats.totals.sales, 15500);
        assert.equal(stats.granularity, "week");
    });

    test("granularity scales with the range", () => {
        assert.equal(pickGranularity("2026-12-01", "2026-12-31"), "day");
        assert.equal(pickGranularity("2026-06-01", "2026-12-31"), "month");
        assert.equal(pickGranularity("2026-09-01", "2026-12-31"), "week");
        assert.equal(pickGranularity("2020-01-01", "2026-12-31"), "year");
    });
});
