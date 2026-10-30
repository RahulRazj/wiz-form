import fs from "fs";
import path from "path";
import { projectRoot } from "../config.js";

const LOG_DIR = process.env.LOG_DIR
    ? path.resolve(process.env.LOG_DIR)
    : path.join(projectRoot, "logs");

fs.mkdirSync(LOG_DIR, { recursive: true });

function serializeError(error) {
    if (!(error instanceof Error)) {
        return error;
    }

    return { name: error.name, message: error.message, stack: error.stack };
}

// Appends one JSON line to logs/<file>-YYYY-MM-DD.log; never throws.
function writeLine(file, level, message, details) {
    const timestamp = new Date().toISOString();
    const entry = { timestamp, level, message };

    if (details !== undefined) {
        entry.details = details instanceof Error ? serializeError(details) : details;
    }

    let line;

    try {
        line = JSON.stringify(entry, (key, value) => (value instanceof Error ? serializeError(value) : value));
    } catch {
        line = JSON.stringify({ timestamp, level, message, details: "[unserializable]" });
    }

    const filePath = path.join(LOG_DIR, `${file}-${timestamp.slice(0, 10)}.log`);

    fs.appendFile(filePath, `${line}\n`, (writeError) => {
        if (writeError) {
            console.error(`[logger] failed to write ${filePath}: ${writeError.message}`);
        }
    });
}

export function logError(message, details) {
    console.error(message, details instanceof Error ? details.message : details ?? "");
    writeLine("error", "error", message, details);
}

export function logWarn(message, details) {
    console.warn(message, details ?? "");
    writeLine("error", "warn", message, details);
}

export function logCourier(message, details) {
    console.info(message);
    writeLine("courier", "info", message, details);
}

export function logCourierError(message, details) {
    console.error(message, details instanceof Error ? details.message : "");
    writeLine("courier", "error", message, details);
    writeLine("error", "error", message, details);
}
