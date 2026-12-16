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

function buildLine(level, message, details) {
    const timestamp = new Date().toISOString();
    const entry = { timestamp, level, message };

    if (details !== undefined) {
        entry.details = details instanceof Error ? serializeError(details) : details;
    }

    try {
        return {
            timestamp,
            line: JSON.stringify(entry, (key, value) => (value instanceof Error ? serializeError(value) : value))
        };
    } catch {
        return { timestamp, line: JSON.stringify({ timestamp, level, message, details: "[unserializable]" }) };
    }
}

// Mirrors the entry to the console (error/warn -> stderr, info -> stdout) and
// appends it as one JSON line to logs/<file>-YYYY-MM-DD.log for each file; never throws.
function log(files, level, message, details) {
    const { timestamp, line } = buildLine(level, message, details);
    const stream = level === "info" ? process.stdout : process.stderr;

    stream.write(`${line}
`);

    for (const file of files) {
        const filePath = path.join(LOG_DIR, `${file}-${timestamp.slice(0, 10)}.log`);

        fs.appendFile(filePath, `${line}
`, (writeError) => {
            if (writeError) {
                process.stderr.write(`[logger] failed to write ${filePath}: ${writeError.message}
`);
            }
        });
    }
}

export function logError(message, details) {
    log(["error"], "error", message, details);
}

export function logWarn(message, details) {
    log(["error"], "warn", message, details);
}

export function logCourier(message, details) {
    log(["courier"], "info", message, details);
}

export function logCourierError(message, details) {
    log(["courier", "error"], "error", message, details);
}
