import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../db.js";
import { currentActor, effectiveProjectId, resolveProject } from "../context.js";
import { matchesAnyTag, parseTags, run } from "../result.js";
import { idParam, limitParam, offsetParam, projectIdParam } from "./params.js";

import { APPEND_WITH_SEPARATOR_SET, assertRowChanged, bumpPad, checkRevision, createPad, getActivePadByName, getActivePadMetaByName, getPad, getPadMeta, indexPadSections, listActivePads, overwritePadContent, splitsSurrogatePair, type PadListRow, type PadMeta, type PadRow } from "../pads.js";
export { APPEND_WITH_SEPARATOR_SET, assertRowChanged, bumpPad, checkRevision, createPad, getActivePadByName, getActivePadMetaByName, getPad, getPadMeta, listActivePads, overwritePadContent, splitsSurrogatePair, type PadListRow, type PadMeta, type PadRow } from "../pads.js";

function resolvePad(projectId: number, padId: number | undefined, name: string | undefined): PadRow {
  if (padId != null) return getPad(projectId, padId);
  if (name) {
    const row = getActivePadByName(projectId, name);
    if (!row) throw new Error(`No active pad named "${name}". Call pad_list.`);
    return row;
  }
  throw new Error("Pass pad_id or name.");
}

function resolvePadMeta(projectId: number, padId: number | undefined, name: string | undefined): PadMeta {
  if (padId != null) return getPadMeta(projectId, padId);
  if (name) {
    const row = getActivePadMetaByName(projectId, name);
    if (!row) throw new Error(`No active pad named "${name}". Call pad_list.`);
    return row;
  }
  throw new Error("Pass pad_id or name.");
}

export function registerPads(server: McpServer): void {
  server.registerTool(
    "pad_write",
    {
      description:
        "Create a pad, or fully overwrite one by passing pad_id plus expected_revision. Pad names are unique per project. Prefer pad_append/pad_edit for targeted changes.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        name: z.string(),
        content: z.string(),
        tags: z.array(z.string()).optional(),
        pad_id: idParam.optional().describe("Pass with expected_revision to overwrite."),
        expected_revision: idParam.optional(),
        project_id: projectIdParam,
      },
      outputSchema: { pad_id: idParam, revision: idParam },
    },
    (args) =>
      run(() => {
        const projectId = effectiveProjectId(args.project_id);
        if (args.pad_id != null) {
          const pad = getPadMeta(projectId, args.pad_id);
          checkRevision(pad, args.expected_revision, true);
          const revision = bumpPad(
            pad.id,
            pad.revision,
            "name = ?, content = ?, tags = COALESCE(?, tags)",
            args.name,
            args.content,
            args.tags ? JSON.stringify(args.tags) : null,
          );
          return { pad_id: pad.id, revision };
        }
        const padId = createPad(projectId, args.name, args.content, args.tags ?? []);
        if (padId == null) {
          throw new Error(
            `A pad named "${args.name}" already exists in this project. Read it with pad_read(name="${args.name}"), then overwrite with pad_id + expected_revision, or pick another name.`,
          );
        }
        return { pad_id: padId, revision: 1 };
      }),
  );

  server.registerTool(
    "pad_read",
    {
      description:
        "Read a pad's content, revision, and metadata by pad_id or name. Optional offset and limit use UTF-16 code units and are nonnegative safe integers. There is no default cap; a cut inside a surrogate pair moves back one code unit, or forward if moving back would return nothing, and the result reports the effective offset. Opt in to headings=true for a section index without content, or section for an exact trimmed heading match (duplicates error). Detects markdown headings, unindented ALL-CAPS headings and >>> block titles outside fenced code. These modes cannot combine with offset/limit or each other.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        pad_id: idParam.optional(),
        name: z.string().optional(),
        offset: z.number().int().nonnegative().optional().describe("Start index in UTF-16 code units; an index inside a surrogate pair moves back one code unit."),
        limit: z.number().int().nonnegative().optional().describe("Requested UTF-16 code units to read; no default cap. An end cut inside a surrogate pair moves back one code unit, or forward if moving back would return nothing."),
        headings: z.boolean().optional().describe("Return metadata and a heading index with UTF-16 offset/end_offset, without content. Default false."),
        section: z.string().optional().describe("Read one exact trimmed heading, including its descendants. Zero or duplicate matches error; use headings=true and offset/limit to disambiguate."),
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        if (args.headings && args.section != null) throw new Error("headings=true and section are mutually exclusive.");
        if ((args.headings || args.section != null) && (args.offset != null || args.limit != null)) {
          throw new Error("headings=true and section cannot combine with offset/limit.");
        }
        const projectId = effectiveProjectId(args.project_id);
        const pad = resolvePad(projectId, args.pad_id, args.name);
        const result = {
          pad_id: pad.id,
          name: pad.name,
          revision: pad.revision,
          tags: parseTags(pad.tags),
          updated_by: pad.updated_by,
          updated_at: pad.updated_at,
          content: pad.content,
        };
        if (args.headings || args.section != null) {
          const sections = indexPadSections(pad.content);
          if (args.headings) {
            const { content, ...metadata } = result;
            return { ...metadata, total_length: content.length, sections };
          }
          const heading = args.section!.trim();
          const matches = sections.filter((entry) => entry.heading === heading);
          if (!matches.length) throw new Error(`No section matches "${heading}". Call pad_read with headings=true.`);
          if (matches.length > 1) throw new Error(`Section "${heading}" matches ${matches.length} headings. Call pad_read with headings=true, then use offset/limit to select one occurrence.`);
          const entry = matches[0];
          return { ...result, content: pad.content.slice(entry.offset, entry.end_offset), section: entry.heading,
            offset: entry.offset, end_offset: entry.end_offset, total_length: pad.content.length };
        }
        if (args.offset == null && args.limit == null) return result;

        const totalLength = pad.content.length;
        const requestedOffset = args.offset ?? 0;
        const offset = splitsSurrogatePair(pad.content, requestedOffset) ? requestedOffset - 1 : requestedOffset;

        let end = args.limit == null ? totalLength : Math.min(totalLength, requestedOffset + args.limit);
        if (splitsSurrogatePair(pad.content, end)) {
          const backedUpEnd = end - 1;
          end = args.limit != null && args.limit > 0 && backedUpEnd <= offset ? end + 1 : backedUpEnd;
        }

        return {
          ...result,
          content: pad.content.slice(offset, end),
          total_length: totalLength,
          offset,
          next_offset: end < totalLength ? end : null,
        };
      }),
  );

  server.registerTool(
    "pad_append",
    {
      description:
        "Append content to the end of a pad by pad_id or name. Optional expected_revision guards against concurrent writes.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        pad_id: idParam.optional(),
        name: z.string().optional(),
        content: z.string(),
        expected_revision: idParam.optional(),
        project_id: projectIdParam,
      },
      outputSchema: { pad_id: idParam, revision: idParam },
    },
    (args) =>
      run(() => {
        const projectId = effectiveProjectId(args.project_id);

        const pad = resolvePadMeta(projectId, args.pad_id, args.name);
        checkRevision(pad, args.expected_revision, false);

        const revision = bumpPad(pad.id, args.expected_revision, APPEND_WITH_SEPARATOR_SET, args.content);
        return { pad_id: pad.id, revision };
      }),
  );

  server.registerTool(
    "pad_edit",
    {
      description:
        "Replace one literal occurrence of old_text with new_text in a pad addressed by pad_id or name. old_text must match exactly once; include surrounding context to disambiguate.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        pad_id: idParam.optional(),
        name: z.string().optional(),
        old_text: z.string(),
        new_text: z.string(),
        expected_revision: idParam.optional(),
        project_id: projectIdParam,
      },
      outputSchema: { pad_id: idParam, revision: idParam },
    },
    (args) =>
      run(() => {
        const projectId = effectiveProjectId(args.project_id);
        const pad = resolvePad(projectId, args.pad_id, args.name);
        checkRevision(pad, args.expected_revision, false);
        const parts = pad.content.split(args.old_text);
        const occurrences = parts.length - 1;
        if (occurrences === 0) {
          const loose = findWhitespaceMatch(pad.content, args.old_text);
          if (loose !== null) {
            const line = pad.content.slice(0, loose).split("\n").length;
            throw new Error(
              `old_text not found in pad ${pad.id} (revision ${pad.revision}). Re-read with pad_read. It matches once if whitespace is ignored, starting at line ${line}; copy that text exactly.`,
            );
          }
          throw new Error(`old_text not found in pad ${pad.id} (revision ${pad.revision}). Re-read with pad_read.`);
        }
        if (occurrences > 1) {
          throw new Error(
            `old_text matches ${occurrences} places in pad ${pad.id}. Include more surrounding context so it matches exactly once.`,
          );
        }

        const revision = bumpPad(pad.id, pad.revision, "content = ?", parts.join(args.new_text));
        return { pad_id: pad.id, revision };
      }),
  );

  server.registerTool(
    "pad_archive",
    {
      description:
        "Archive a pad (or unarchive with archived=false). Archiving frees the name for a new active pad; the old content stays readable by pad_id.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        pad_id: idParam,
        archived: z.boolean().optional().describe("Default true. Pass false to unarchive."),
        project_id: projectIdParam,
      },
      outputSchema: { pad_id: idParam, archived: z.boolean(), revision: idParam },
    },
    (args) =>
      run(() => {
        const projectId = effectiveProjectId(args.project_id);
        const pad = getPadMeta(projectId, args.pad_id);
        const archived = args.archived ?? true;
        if ((pad.archived === 1) === archived) {
          return { pad_id: pad.id, archived, revision: pad.revision };
        }
        let revision: number;
        try {

          revision = bumpPad(pad.id, undefined, "archived = ?", archived ? 1 : 0);
        } catch (e) {
          if (e instanceof Error && e.message.includes("UNIQUE")) {
            throw new Error(
              `Cannot unarchive pad ${pad.id}: an active pad named "${pad.name}" already exists. Rename or archive that pad first.`,
            );
          }
          throw e;
        }
        return { pad_id: pad.id, archived, revision };
      }),
  );

  server.registerTool(
    "pad_delete",
    {
      description:
        "Permanently delete a pad. Irreversible; prefer pad_archive. Optional expected_revision guards against deleting a pad someone just updated.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        pad_id: idParam,
        expected_revision: idParam.optional(),
        project_id: projectIdParam,
      },
      outputSchema: { pad_id: idParam, deleted: z.boolean() },
    },
    (args) =>
      run(() => {
        const projectId = effectiveProjectId(args.project_id);
        const pad = getPadMeta(projectId, args.pad_id);
        checkRevision(pad, args.expected_revision, false);

        const info = db.prepare("DELETE FROM pads WHERE id = ? AND revision = ?").run(pad.id, pad.revision);
        assertRowChanged(pad.id, pad.revision, info.changes > 0);
        return { pad_id: pad.id, deleted: true };
      }),
  );

  server.registerTool(
    "pad_list",
    {
      description:
        "List pads without full content. query matches names and content (returns a snippet); tags matches any listed tag.",
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        query: z.string().optional(),
        tags: z.array(z.string()).optional(),
        include_archived: z.boolean().optional(),
        limit: limitParam,
        offset: offsetParam,
        project_id: projectIdParam,
      },
    },
    (args) =>
      run(() => {
        const project = resolveProject(args.project_id);
        const limit = Math.min(args.limit ?? 50, 200);
        const offset = args.offset ?? 0;

        const columns = `id, name, revision, tags, archived, updated_by, updated_at,
          length(content) AS content_length${args.query ? ", content" : ""}`;
        let sql = `SELECT ${columns} FROM pads WHERE project_id = ?`;
        const params: unknown[] = [project.id];
        if (!args.include_archived) sql += " AND archived = 0";
        if (args.query) {
          sql += " AND (name LIKE ? OR content LIKE ?)";
          params.push(`%${args.query}%`, `%${args.query}%`);
        }
        sql += " ORDER BY updated_at DESC";
        const rows = (
          db.prepare(sql).all(...params) as (Omit<PadRow, "content"> & {
            content_length: number;
            content?: string;
          })[]
        ).filter((r) => matchesAnyTag(r.tags, args.tags));
        const page = rows.slice(offset, offset + limit);
        return {
          project_id: project.id,
          project_name: project.name,
          total_count: rows.length,
          offset,
          limit,
          pads: page.map((r) => {
            let snippet: string | undefined;
            if (args.query && r.content != null) {
              const idx = r.content.toLowerCase().indexOf(args.query.toLowerCase());
              if (idx >= 0) {
                snippet = r.content.slice(Math.max(0, idx - 40), idx + args.query.length + 80);
              }
            }
            return {
              pad_id: r.id,
              name: r.name,
              revision: r.revision,
              tags: parseTags(r.tags),
              archived: r.archived === 1,
              content_length: r.content_length,
              updated_by: r.updated_by,
              updated_at: r.updated_at,
              ...(snippet ? { snippet } : {}),
            };
          }),
        };
      }),
  );
}

function findWhitespaceMatch(content: string, oldText: string): number | null {
  let normalized = "";
  const originalOffsets: number[] = [];
  for (let i = 0; i < content.length;) {
    if (/\s/u.test(content[i])) {
      const start = i;
      while (i < content.length && /\s/u.test(content[i])) i++;
      normalized += " ";
      originalOffsets.push(start);
    } else {
      normalized += content[i];
      originalOffsets.push(i++);
    }
  }

  const needle = oldText.replace(/\s+/gu, " ");
  let match = normalized.indexOf(needle);
  if (match < 0) return null;
  const originalStart = originalOffsets[match];
  match = normalized.indexOf(needle, match + 1);
  return match < 0 ? originalStart : null;
}
