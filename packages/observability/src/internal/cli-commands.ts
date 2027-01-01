import { writeSync } from "node:fs";
import { join, resolve } from "node:path";
import type { z } from "zod";
import type { AgentId, EventLane, EventType } from "./types.js";
import { validateFormat, exportLocalSnapshot } from "./export.js";
import { getLocalReadPath, readLocalStore } from "./local-store.js";
import { getBufferPath, getConsentPath, getIdentityLockPath, getIdentityPath, getLogPath, getPausePath, getSnoProfileDir } from "./paths.js";
import { unavailableVerify, verifyLocalRows } from "./local-verify.js";
import { agentIdSchema, eventLaneSchema, eventTypeSchema } from "./schemas.js";
import { buildTimeline } from "./timeline.js";

type FlagMap = Record<string, string[]>;

const allowedCommon = new Set(["agent", "lane", "event-type", "since-ms", "until-ms"]);

function parseFlags(args: string[], allowed: ReadonlySet<string>, booleanFlags: ReadonlySet<string> = new Set()): FlagMap {
	const flags: FlagMap = {};
	for (const arg of args) {
		const match = /^--([a-z-]+)=(.*)$/su.exec(arg);
		if (!match?.[1] || match[2] === undefined) {
			if (arg.startsWith("--") && booleanFlags.has(arg.slice(2))) {
				flags[arg.slice(2)] = ["true"];
				continue;
			}
			throw new Error(`invalid option: ${arg}`);
		}
		if (!allowed.has(match[1])) throw new Error(`unknown option: --${match[1]}`);
		const current = flags[match[1]] ?? [];
		current.push(match[2]);
		flags[match[1]] = current;
	}
	return flags;
}

function one(flags: FlagMap, name: string): string | undefined {
	const values = flags[name];
	if (values === undefined) return undefined;
	if (values.length > 1) throw new Error(`--${name} may only be provided once`);
	return values[0];
}

function list(flags: FlagMap, name: string): string[] | undefined {
	const values = flags[name];
	if (values === undefined) return undefined;
	const expanded = values.flatMap((value) => value.split(",")).map((value) => value.trim());
	if (expanded.some((value) => value.length === 0)) throw new Error(`--${name} must not contain an empty value`);
	return expanded;
}

const enumList = <T extends string>(values: string[] | undefined, schema: z.ZodType<T>, label: string): T[] | undefined => {
	if (values === undefined) return undefined;
	return values.map((value) => {
		const parsed = schema.safeParse(value);
		if (!parsed.success) throw new Error(`invalid ${label}: ${value}`);
		return parsed.data;
	});
};

function integerFlag(flags: FlagMap, name: string): number | undefined {
	const raw = one(flags, name);
	if (raw === undefined) return undefined;
	if (!/^[0-9]+$/u.test(raw)) throw new Error(`--${name} must be a non-negative integer`);
	const value = Number(raw);
	if (!Number.isSafeInteger(value)) throw new Error(`--${name} must be a safe integer`);
	return value;
}

function filtersFromFlags(flags: FlagMap): {
	agentIds?: AgentId[];
	lanes?: EventLane[];
	eventTypes?: EventType[];
	sinceMs?: number;
	untilMs?: number;
} {
	const agentIds = enumList(list(flags, "agent"), agentIdSchema, "agent");
	const lanes = enumList(list(flags, "lane"), eventLaneSchema, "lane");
	const eventTypes = enumList(list(flags, "event-type"), eventTypeSchema, "event-type");
	const sinceMs = integerFlag(flags, "since-ms");
	const untilMs = integerFlag(flags, "until-ms");
	if (sinceMs !== undefined && untilMs !== undefined && sinceMs > untilMs) {
		throw new Error("--since-ms must not be greater than --until-ms");
	}
	return {
		...(agentIds === undefined ? {} : { agentIds }),
		...(lanes === undefined ? {} : { lanes }),
		...(eventTypes === undefined ? {} : { eventTypes }),
		...(sinceMs === undefined ? {} : { sinceMs }),
		...(untilMs === undefined ? {} : { untilMs }),
	};
}

function normalizedPath(value: string): string {
	const resolved = resolve(value);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function assertSafeOutputPath(outputPath: string): void {
	const bufferPath = getBufferPath();
	const protectedPaths = new Set([
		bufferPath,
		`${bufferPath}-wal`,
		`${bufferPath}-shm`,
		`${bufferPath}-journal`,
		getIdentityPath(),
		getIdentityLockPath(),
		getConsentPath(),
		getPausePath(),
		getLogPath(),
		join(getSnoProfileDir(), "settings.json"),
		getSnoProfileDir(),
	].map(normalizedPath));
	if (protectedPaths.has(normalizedPath(outputPath))) {
		throw new Error("--path must not target a runtime profile file");
	}
}

function json(value: unknown): string {
	return `${JSON.stringify(value)}\n`;
}

function writeOutput(text: string | Uint8Array): void {
	const data = typeof text === "string" ? Buffer.from(text, "utf8") : Buffer.from(text);
	let offset = 0;
	while (offset < data.byteLength) {
		const written = writeSync(1, data, offset, data.byteLength - offset);
		if (written <= 0) throw new Error("failed to write output");
		offset += written;
	}
}

function errorLine(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).replace(/[\r\n]+/gu, " ");
}

export async function runExport(args: string[]): Promise<number> {
	try {
		const flags = parseFlags(args, new Set(["format", "path", "data", ...allowedCommon]));
		const formatValue = one(flags, "format");
		const path = one(flags, "path");
		if (path !== undefined && path.trim() === "") throw new Error("--path must not be empty");
		const dataValue = one(flags, "data") ?? "true";
		if (dataValue !== "true" && dataValue !== "false") throw new Error("--data must be true or false");
		if (path === undefined && formatValue === undefined) throw new Error("export requires --path=<file> or --format=tarball|jsonl|csv");
		if (path === undefined && dataValue === "false") throw new Error("--data=false requires --path=<file>");
		if (path !== undefined) assertSafeOutputPath(path);
		const format = formatValue === undefined ? undefined : validateFormat(formatValue);
		const filter = filtersFromFlags(flags);
		const snapshot = readLocalStore(getLocalReadPath());
		if (snapshot === null) throw new Error("local buffer does not exist");
		const options = {
			...(format === undefined ? {} : { format }),
			...(path === undefined ? {} : { path }),
			...(dataValue === "false" ? { includeData: false } : {}),
			filter,
		};
		const result = exportLocalSnapshot(snapshot, options);
		if (path === undefined) {
			if (result.data === undefined) throw new Error("export produced no data");
			writeOutput(result.data);
			return 0;
		}
		writeOutput(json({
			command: "export", format: result.format, path: resolve(path), row_count: result.rowCount,
			bytes: result.bytes, ...(result.tarballSha256 === undefined ? {} : { tarball_sha256: result.tarballSha256 }),
		}));
		return 0;
	} catch (error) {
		writeSync(2, `${errorLine(error)}\n`);
		return 2;
	}
}

export async function runVerify(args: string[]): Promise<number> {
	try {
		const flags = parseFlags(args, new Set(), new Set(["json"]));
		const snapshot = readLocalStore(getLocalReadPath());
		const result = snapshot === null ? unavailableVerify("buffer_missing") : verifyLocalRows(snapshot);
		if (flags["json"] !== undefined) {
			writeOutput(json(result));
		} else {
			writeOutput([
				"sno-observe verify",
				`status: ${result.status}`,
				`rows: ${result.row_count}`,
				`chains: ${result.chain_count}`,
				`corrupt_issues: ${result.corrupt_issue_count}`,
				`partial_issues: ${result.partial_issue_count}`,
				...result.issues.map((issue) => `${issue.kind}: ${issue.code}${issue.rowid === undefined ? "" : ` (rowid=${issue.rowid})`}`),
				"",
			].join("\n"));
		}
		if (result.status === "corrupt") return 1;
		if (result.status === "partial" || result.status === "unavailable") return 3;
		return 0;
	} catch (error) {
		writeSync(2, `${errorLine(error)}\n`);
		return 2;
	}
}

export async function runTimeline(args: string[]): Promise<number> {
	try {
		const flags = parseFlags(args, new Set(["limit", "order", "payload", ...allowedCommon]));
		const limitValue = integerFlag(flags, "limit");
		if (limitValue !== undefined && (limitValue < 1 || limitValue > 500)) {
			throw new Error("--limit must be between 1 and 500");
		}
		const order = one(flags, "order") ?? "asc";
		if (order !== "asc" && order !== "desc") throw new Error("--order must be asc or desc");
		const payloadValue = one(flags, "payload") ?? "false";
		if (payloadValue !== "true" && payloadValue !== "false") throw new Error("--payload must be true or false");
		const filter = filtersFromFlags(flags);
		const snapshot = readLocalStore(getLocalReadPath());
		const result = snapshot === null
			? { command: "timeline" as const, schema_version: "timeline.v1" as const, order, limit: limitValue ?? null, total_retained: 0, returned: 0, invalid_row_count: 0, has_more: false, coverage: "retained-local-buffer-only" as const, events: [] }
			: buildTimeline(snapshot, {
				...filter,
				...(limitValue === undefined ? {} : { limit: limitValue }),
				order,
				includePayload: payloadValue === "true",
			});
		writeOutput(json(result));
		return 0;
	} catch (error) {
		writeSync(2, `${errorLine(error)}\n`);
		return 2;
	}
}
