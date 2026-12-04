import {
    NCM_API_BASE_URL,
    NCM_API_KEY,
    NCM_CREATE_ORDER_PATH,
    NCM_API_TIMEOUT_MS,
    NCM_BRANCH_LIST
} from "../config.js";
import { logCourier, logCourierError } from "../lib/logger.js";

const LOG_PREFIX = "[trackingService]";

// Reads the body as text so non-JSON responses are still logged verbatim.
async function readResponseBody(response) {
    const text = await response.text().catch(() => "");

    try {
        return { text, json: text ? JSON.parse(text) : null };
    } catch {
        return { text, json: null };
    }
}

// Creates a shipment/order with the configured third-party courier API.
export async function createCourierShipment(submission) {
    const orderRef = submission?.orderId || submission?.id || "unknown-order";

    if (!NCM_API_BASE_URL) {
        logCourierError(`${LOG_PREFIX} NCM_API_URL is not configured; cannot create shipment for order ${orderRef}.`);
        throw new Error(
            "NCM API is not configured. Set NCM_API_URL in server/.env."
        );
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), NCM_API_TIMEOUT_MS);
    const apiUrl = `${NCM_API_BASE_URL}/${NCM_CREATE_ORDER_PATH}`;
    const requestBody = {
        name: submission.name,
        phone: submission.phone,
        cod_charge: submission.cod_charge ?? 0,
        phone2: '',
        address: submission.address,
        fbranch: 'BIRGUNJ',
        branch: submission.city,
        package: submission.productDescription ?? ''
    };

    logCourier(`${LOG_PREFIX} create shipment request for order ${orderRef} -> POST ${apiUrl}`, { orderRef, request: requestBody });

    let response;

    try {
        response = await fetch(apiUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Token ${NCM_API_KEY}`,
            },
            body: JSON.stringify(requestBody),
            signal: controller.signal
        });
    } catch (error) {
        if (error.name === "AbortError") {
            logCourierError(`${LOG_PREFIX} request timed out after ${NCM_API_TIMEOUT_MS}ms for order ${orderRef}.`, { orderRef });
            throw new Error("Courier API request timed out.");
        }

        logCourierError(`${LOG_PREFIX} network error creating shipment for order ${orderRef}`, error);
        throw new Error(`Courier API request failed: ${error.message}`);
    } finally {
        clearTimeout(timeoutId);
    }

    const { text: responseText, json: parsedBody } = await readResponseBody(response);
    const responseBody = parsedBody ?? {};

    logCourier(`${LOG_PREFIX} create shipment response for order ${orderRef} (status ${response.status})`, {
        orderRef,
        status: response.status,
        ok: response.ok,
        body: parsedBody ?? responseText
    });

    if (!response.ok) {
        const errorMessage =
            responseBody.error ||
            responseBody.message ||
            `Courier API request failed with status ${response.status}.`;

        logCourierError(`${LOG_PREFIX} request failed for order ${orderRef} (status ${response.status}): ${errorMessage}`, {
            orderRef,
            status: response.status,
            body: parsedBody ?? responseText
        });
        throw new Error(errorMessage);
    }

    console.info(`${LOG_PREFIX} shipment created successfully for order ${orderRef}.`);

    return {
        raw: responseBody
    };
}

// Fetches the branch/city list from the courier API for use as delivery destinations.
export async function getCourierBranches() {
    if (!NCM_API_BASE_URL || !NCM_API_KEY || !NCM_BRANCH_LIST) {
        logCourierError(`${LOG_PREFIX} NCM API is not configured; cannot fetch branch list.`);
        throw new Error(
            "NCM API is not configured. Set NCM_API_URL, NCM_API_KEY and NCM_BRANCH_LIST in server/.env."
        );
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), NCM_API_TIMEOUT_MS);
    const apiUrl = `${NCM_API_BASE_URL}/${NCM_BRANCH_LIST}`;

    let response;

    try {
        response = await fetch(apiUrl, {
            method: "GET",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Token ${NCM_API_KEY}`,
            },
            signal: controller.signal
        });
    } catch (error) {
        if (error.name === "AbortError") {
            logCourierError(`${LOG_PREFIX} branch list request timed out after ${NCM_API_TIMEOUT_MS}ms.`);
            throw new Error("Courier API request timed out.");
        }

        logCourierError(`${LOG_PREFIX} network error fetching branch list`, error);
        throw new Error(`Courier API request failed: ${error.message}`);
    } finally {
        clearTimeout(timeoutId);
    }

    const { text: responseText, json: responseBody } = await readResponseBody(response);

    logCourier(`${LOG_PREFIX} branch list response (status ${response.status})`, {
        status: response.status,
        ok: response.ok,
        body: responseBody ?? responseText
    });

    if (!response.ok) {
        const errorMessage =
            responseBody?.error ||
            responseBody?.message ||
            `Courier API request failed with status ${response.status}.`;

        logCourierError(`${LOG_PREFIX} branch list request failed (status ${response.status}): ${errorMessage}`, {
            status: response.status,
            body: responseBody ?? responseText
        });
        throw new Error(errorMessage);
    }

    const branches = Array.isArray(responseBody) ? responseBody : responseBody?.data || [];

    return branches.map((branch) => ({
        name: branch.name,
        code: branch.code,
        district: branch.district_name || null,
        province: branch.province_name || null
    })).filter((branch) => branch.name);
}
