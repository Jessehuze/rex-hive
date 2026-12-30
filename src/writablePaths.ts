import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { z } from "zod";

export const writablePathsSchema = z.array(z.string()).min(1).optional();

export function readOnlyBoundaryPaths(cwd: string): string[] {
  const realCwd = realpathSync.native(cwd);
  const paths = [realCwd];
  try {
    const commonDir = execFileSync(
      "git",
      ["-C", realCwd, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    if (commonDir) {
      const realCommonDir = realpathSync.native(commonDir);
      if (!paths.includes(realCommonDir)) paths.push(realCommonDir);
    }
  } catch {
    // A missing or incomplete git repository leaves the cwd as the only boundary.
  }
  return paths;
}

export function normalizeWritablePaths(
  cwd: string,
  readOnly: boolean,
  paths: string[] | undefined,
): string[] | undefined {
  if (paths === undefined) return undefined;
  if (!readOnly) throw new Error("writable_paths requires read_only: true");
  if (!Array.isArray(paths) || paths.length === 0) throw new Error("writable_paths must be a nonempty array");

  const boundaries = readOnlyBoundaryPaths(cwd);
  const normalized: string[] = [];
  for (const path of paths) {
    if (typeof path !== "string" || !isAbsolute(path)) {
      throw new Error("writable_paths entries must be absolute directories");
    }
    let canonical: string;
    try {
      canonical = realpathSync.native(path);
      if (!statSync(canonical).isDirectory()) throw new Error("not a directory");
    } catch {
      throw new Error(`writable_paths entry is not an existing directory: ${path}`);
    }
    const unsupported = canonical.match(/["\\]/)?.[0];
    if (unsupported !== undefined) {
      throw new Error(`writable_paths entry contains a character the sandbox profile cannot hold (${unsupported}): ${canonical}`);
    }
    if (canonical === sep) throw new Error("writable_paths cannot include the filesystem root");
    if (boundaries.some((boundary) => overlaps(canonical, boundary))) {
      throw new Error(`writable_paths entry overlaps a read-only boundary: ${path}`);
    }
    if (!normalized.includes(canonical)) normalized.push(canonical);
  }
  return normalized;
}

export function validateStoredWritablePaths(cwd: string, paths: string[] | undefined): string[] | undefined {
  if (paths === undefined) return undefined;
  const normalized = normalizeWritablePaths(cwd, true, paths);
  if (normalized === undefined) throw new Error("Stored writable_paths could not be validated");
  if (normalized.length !== paths.length || normalized.some((path, index) => path !== paths[index])) {
    throw new Error("Stored writable_paths changed canonical identity");
  }
  return normalized;
}

function overlaps(left: string, right: string): boolean {
  return contains(left, right) || contains(right, left);
}

function contains(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
