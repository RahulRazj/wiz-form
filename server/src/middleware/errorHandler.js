import multer from "multer";
import { logError, logWarn } from "../lib/logger.js";

export function errorHandler(error, req, res, next) {
    const requestInfo = { method: req.method, url: req.originalUrl, ip: req.ip, error };

    // NCM's webhook contract expects a 5xx for unparseable JSON bodies.
    if (error.type === "entity.parse.failed" && req.originalUrl.split("?")[0] === "/api/submissions/ncm/webhook") {
        logError(`[ncm/webhook] invalid JSON body: ${error.message}`, requestInfo);
        return res.status(500).json({ error: "processing failed" });
    }

    if (error instanceof multer.MulterError) {
        logWarn(`[errorHandler] upload error on ${req.method} ${req.originalUrl}: ${error.message}`, requestInfo);
        if (error.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({
                error: "Uploaded file is too large. Max file size is 5 MB."
            });
        }

        return res.status(400).json({ error: error.message });
    }

    const statusCode = error.statusCode || 500;

    if (statusCode >= 500) {
        logError(`[errorHandler] ${req.method} ${req.originalUrl} failed (${statusCode}): ${error.message}`, requestInfo);
    } else {
        logWarn(`[errorHandler] ${req.method} ${req.originalUrl} rejected (${statusCode}): ${error.message}`, requestInfo);
    }

    res.status(statusCode).json({
        error: error.message || "Something went wrong on the server.",
        ...(statusCode < 500 && error.details ? { details: error.details } : {})
    });
}
