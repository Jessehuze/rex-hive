import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, after } from "node:test";

import { McpClient, isolateTmux, runCli, scratchDirs } from "./helpers.mjs";

const { cleanup: cleanupTmux } = isolateTmux("the todo CLI tests");
after(() => cleanupTmux());

async function seed(dirs) {
  const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
  await mcp.start();
  try {
    const open = await mcp.call("todo_create", {
      title: "Open dispatchable todo",
      body: "the open todo's body",
      tags: ["issue-16"],
    });
    const blocker = await mcp.call("todo_create", { title: "Blocker todo" });
    const blocked = await mcp.call("todo_create", {
      title: "Blocked todo",
      tags: ["issue-5"],
    });
    await mcp.call("todo_block", { todo_id: blocked.todo_id, blocker_id: blocker.todo_id });
    const done = await mcp.call("todo_create", { title: "Completed todo" });
    await mcp.call("todo_update", { todo_id: done.todo_id, status: "completed" });

    await mcp.call("todo_comment", { todo_id: open.todo_id, body: "a short handoff note" });
    return { open, blocker, blocked, done };
  } finally {
    await mcp.close();
  }
}

async function readTodo(dirs, todoId) {
  const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
  await mcp.start();
  try {
    return await mcp.call("todo_get", { todo_id: todoId, include_comments: true });
  } finally {
    await mcp.close();
  }
}

async function seedMany(dirs, count) {
  const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
  await mcp.start();
  try {
    for (let i = 0; i < count; i++) {
      await mcp.call("todo_create", { title: `many-${String(i).padStart(3, "0")}` });
    }
  } finally {
    await mcp.close();
  }
}

async function seedLongComment(dirs, todoId) {
  const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir, env: { HIVE_AGENT_ID: "agent:7" } });
  await mcp.start();
  try {
    await mcp.call("todo_comment", { todo_id: todoId, body: "z".repeat(300) });
  } finally {
    await mcp.close();
  }
}

describe("hive todos", () => {
  it("todo comment in an unregistered directory exits 1 and registers no project", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { open } = await seed(dirs);
    const unregistered = mkdtempSync(join(dirs.tmp, "unregistered-"));
    const file = join(dirs.tmp, "comment.txt");
    writeFileSync(file, "must not land\n");
    const store = new Database(join(dirs.dataDir, "hive.db"), { readonly: true });
    const projectsBefore = store.prepare("SELECT count(*) AS count FROM projects").get().count;

    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
      cwd: unregistered,
      dataDir: dirs.dataDir,
    });

    assert.equal(store.prepare("SELECT count(*) AS count FROM projects").get().count, projectsBefore);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /^hive todo comment: this directory is not a registered hive project/);
    store.close();
  });

  it("todo comment in an unregistered directory registers nothing when the file is missing or empty", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { open } = await seed(dirs);
    const unregistered = mkdtempSync(join(dirs.tmp, "unregistered-"));
    const empty = join(dirs.tmp, "empty.txt");
    writeFileSync(empty, "");
    const store = new Database(join(dirs.dataDir, "hive.db"), { readonly: true });
    const projectsBefore = store.prepare("SELECT count(*) AS count FROM projects").get().count;

    for (const file of [join(dirs.tmp, "missing.txt"), empty]) {
      const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
        cwd: unregistered,
        dataDir: dirs.dataDir,
      });
      assert.equal(store.prepare("SELECT count(*) AS count FROM projects").get().count, projectsBefore);
      assert.equal(result.code, 1);
      assert.match(result.stderr, /^hive todo comment: this directory is not a registered hive project/);
    }
    store.close();
  });

  it("todo comment from a pinned worker writes to the pinned project", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { open } = await seed(dirs);
    const unregistered = mkdtempSync(join(dirs.tmp, "unregistered-"));
    const store = new Database(join(dirs.dataDir, "hive.db"));
    store.prepare(
      "INSERT INTO agents (project_id, actor_id, name, command, cwd) VALUES (?, ?, ?, ?, ?)",
    ).run(
      store.prepare("SELECT id FROM projects WHERE path = ?").get(dirs.projectDir).id,
      "agent:todo-comment-pin-test",
      "todo comment pin test",
      "claude",
      dirs.projectDir,
    );
    store.close();
    const file = join(dirs.tmp, "pinned-comment.txt");
    writeFileSync(file, "pinned worker comment\n");

    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
      cwd: unregistered,
      dataDir: dirs.dataDir,
      env: {
        HIVE_AGENT_ID: "agent:todo-comment-pin-test",
        HIVE_PROJECT_LOCK: "1",
        HIVE_PROJECT_PATH: dirs.projectDir,
      },
    });

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^Added comment \d+ to todo \d+\./);
    assert.equal((await readTodo(dirs, open.todo_id)).comments.at(-1).body, "pinned worker comment\n");
  });

  it("posts a comment from the named file and prints its comment id", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const file = join(dirs.tmp, "review.txt");
    writeFileSync(file, "review report\nsecond line\n");
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 0, result.stderr);
    const receipt = result.stdout.match(/^Added comment (\d+) to todo (\d+)\./);
    assert.ok(receipt, result.stdout);
    assert.equal(Number(receipt[2]), open.todo_id);
    const detail = await readTodo(dirs, open.todo_id);
    assert.equal(detail.comments.at(-1).body, "review report\nsecond line\n");
    assert.equal(Number(receipt[1]), detail.comments.at(-1).id);
  });

  it("posts the target body when the named file is a symlink to a regular file", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const target = join(dirs.tmp, "review-target.txt");
    const link = join(dirs.tmp, "review-link.txt");
    writeFileSync(target, "symlink target body\n");
    symlinkSync(target, link);
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", link], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 0, result.stderr);
    const detail = await readTodo(dirs, open.todo_id);
    assert.equal(detail.comments.at(-1).body, "symlink target body\n");
  });

  it("reads a comment from stdin when --file is -", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", "-"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
      stdin: "stdin comment\n",
    });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Added comment/);
    const detail = await readTodo(dirs, open.todo_id);
    assert.equal(detail.comments.at(-1).body, "stdin comment\n");
  });

  it("refuses a missing comment file", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const before = (await readTodo(dirs, open.todo_id)).comments.length;
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", join(dirs.tmp, "missing")], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Cannot read comment file/);
    assert.equal((await readTodo(dirs, open.todo_id)).comments.length, before);
  });

  it("refuses an empty comment file", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const file = join(dirs.tmp, "empty.txt");
    writeFileSync(file, "");
    const before = (await readTodo(dirs, open.todo_id)).comments.length;
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /file is empty/);
    assert.equal((await readTodo(dirs, open.todo_id)).comments.length, before);
  });

  it("refuses a directory as the comment source", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const before = (await readTodo(dirs, open.todo_id)).comments.length;
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", dirs.tmp], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /not a regular file/);
    assert.equal((await readTodo(dirs, open.todo_id)).comments.length, before);
  });

  it("refuses a todo owned by another project", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const otherProject = mkdtempSync(join(dirs.tmp, "other-project-"));
    await runCli(["init", "--no-profile"], { cwd: otherProject, dataDir: dirs.dataDir });
    const mcp = new McpClient({ cwd: otherProject, dataDir: dirs.dataDir });
    await mcp.start();
    let todoId;
    try {
      ({ todo_id: todoId } = await mcp.call("todo_create", { title: "Foreign todo" }));
    } finally {
      await mcp.close();
    }
    const file = join(dirs.tmp, "comment.txt");
    writeFileSync(file, "must not land\n");
    const result = await runCli(["todo", String(todoId), "comment", "--file", file], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /No todo with id/);
    const foreign = await readTodo({ ...dirs, projectDir: otherProject }, todoId);
    assert.equal(foreign.comments.length, 0);
  });

  it("records the invoking actor on a file comment", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const file = join(dirs.tmp, "comment.txt");
    writeFileSync(file, "actor check\n");
    const result = await runCli(["todo", String(open.todo_id), "comment", "--file", file], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
      env: { HIVE_AGENT_ID: "agent:cli-comment-test" },
    });
    assert.equal(result.code, 0, result.stderr);

    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    try {
      const detail = await mcp.call("todo_get", { todo_id: open.todo_id, include_comments: true });
      assert.equal(detail.comments.at(-1).author, "agent:cli-comment-test");
    } finally {
      await mcp.close();
    }
  });

  it("defaults to open work, marks the blocked one, and leaves completed work out", async () => {
    const dirs = scratchDirs();
    await seed(dirs);

    const { code, stdout } = await runCli(["todos"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 0);
    assert.match(stdout, /Open dispatchable todo/);
    assert.match(stdout, /Blocked todo/);

    assert.doesNotMatch(stdout, /Completed todo/);

    const blockedLine = stdout.split("\n").find((l) => l.includes("Blocked todo"));
    const openLine = stdout.split("\n").find((l) => l.includes("Open dispatchable todo"));
    assert.match(blockedLine, /blocked/);
    assert.doesNotMatch(openLine, /blocked/);
  });

  it("--all includes completed work", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { stdout } = await runCli(["todos", "--all"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.match(stdout, /Completed todo/);
    assert.match(stdout, /Open dispatchable todo/);
  });

  it("--all still excludes an archived todo, matching hive pads' own precedent", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    try {
      await mcp.call("todo_archive", { todo_id: open.todo_id });
    } finally {
      await mcp.close();
    }

    const { stdout } = await runCli(["todos", "--all"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.doesNotMatch(stdout, /Open dispatchable todo/);

    assert.match(stdout, /Blocker todo/);
    assert.match(stdout, /Blocked todo/);
    assert.match(stdout, /Completed todo/);
  });

  it("--status filters to exactly that status", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { stdout } = await runCli(["todos", "--status", "completed"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(stdout, /Completed todo/);
    assert.doesNotMatch(stdout, /Open dispatchable todo/);
    assert.doesNotMatch(stdout, /Blocked todo/);
  });

  it("--tag filters to one lane and excludes the rest", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { stdout } = await runCli(["todos", "--tag", "issue-5"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(stdout, /Blocked todo/);
    assert.doesNotMatch(stdout, /Open dispatchable todo/);
  });

  it("--all wins over --status when both are passed, rather than depending on argv order", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const first = await runCli(["todos", "--all", "--status", "completed"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    const second = await runCli(["todos", "--status", "completed", "--all"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    for (const { stdout } of [first, second]) {
      assert.match(stdout, /Open dispatchable todo/);
      assert.match(stdout, /Completed todo/);
      assert.match(stdout, /Blocked todo/);
    }
  });

  it("renders a stored slug bracketed beside the id, and no bracket at all when unset (todo 586)", async () => {
    const dirs = scratchDirs();
    const { open } = await seed(dirs);
    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    try {
      await mcp.call("todo_update", { todo_id: open.todo_id, slug: "the open lane" });
    } finally {
      await mcp.close();
    }

    const { stdout } = await runCli(["todos"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.match(stdout, new RegExp(`#${open.todo_id}\\s+open\\s+\\S*\\s*\\[the open lane\\] Open dispatchable todo`));

    const blockerLine = stdout.split("\n").find((l) => l.includes("Blocker todo"));
    assert.doesNotMatch(blockerLine, /\[/, "a todo with no stored slug must not print a bracketed label");
  });

  it("refuses on stderr and exits 1 in a directory with no hive project (D5)", async () => {
    const dirs = scratchDirs();

    const { code, stdout, stderr } = await runCli(["todos"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /^hive todos: this directory is not a registered hive project/);
  });

  it("names what it did not show rather than truncating silently past the default limit", async () => {
    const dirs = scratchDirs();
    await seedMany(dirs, 55);
    const { code, stdout } = await runCli(["todos", "--all"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 0);
    const shown = stdout.split("\n").filter((l) => l.includes("many-")).length;

    assert.equal(shown, 50, `expected exactly 50 rows shown, got:\n${stdout}`);
    assert.match(stdout, /\.\.\.and 5 more not shown/);
  });

  it("rejects an unknown --status by name rather than reading as an empty result", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { code, stdout } = await runCli(["todos", "--status", "bogus"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(code, 1);
    assert.match(stdout, /Unknown status "bogus"/);

    assert.doesNotMatch(stdout, /No todos in project/);
  });

  it("rejects --status with no value rather than silently falling back to the default view", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { code, stdout } = await runCli(["todos", "--status"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.match(stdout, /Usage: hive todos --status/);
    assert.doesNotMatch(stdout, /Open dispatchable todo/);
  });

  it("rejects --tag with no value rather than silently falling back to the default view", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { code, stdout } = await runCli(["todos", "--tag"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.match(stdout, /Usage: hive todos --tag/);
    assert.doesNotMatch(stdout, /Open dispatchable todo/);
  });

  it("rejects flag-shaped --status and --tag values as missing values", async () => {
    const dirs = scratchDirs();
    const status = await runCli(["todos", "--status", "--tag", "issue"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(status.code, 1);
    assert.match(status.stdout, /Usage: hive todos --status/);

    const tag = await runCli(["todos", "--tag", "--status", "open"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(tag.code, 1);
    assert.match(tag.stdout, /Usage: hive todos --tag/);
  });

  it("rejects equals-form --status arguments as unknown flags", async () => {
    const dirs = scratchDirs();
    const { code, stdout, stderr } = await runCli(["todos", "--status=open"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.match(stderr, /unknown argument "--status=open"/);
    assert.equal(stdout, "");
  });

  it("says so, cleanly, in a project with no todos", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { code, stdout } = await runCli(["todos"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 0);
    assert.match(stdout, /No open todos in project/);
    assert.match(stdout, /Try --all/);
  });

  it("names the filter in the empty case rather than flatly claiming the project has none", async () => {
    const dirs = scratchDirs();
    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    let done;
    try {
      done = await mcp.call("todo_create", { title: "finished lane work", tags: ["issue-16"] });
      await mcp.call("todo_update", { todo_id: done.todo_id, status: "completed" });
    } finally {
      await mcp.close();
    }

    const defaultView = await runCli(["todos", "--tag", "issue-16"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(defaultView.code, 0);
    assert.match(defaultView.stdout, /No open todos in project ".*" with tag "issue-16"\. Try --all\./);

    const allView = await runCli(["todos", "--all", "--tag", "issue-16"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(allView.stdout, /finished lane work/);

    const wrongStatus = await runCli(["todos", "--status", "open", "--tag", "issue-16"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(wrongStatus.stdout, /No open todos in project ".*" with tag "issue-16"\./);
  });

  it("describes --all correctly in the empty message even when --status is also passed", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { code, stdout } = await runCli(["todos", "--status", "completed", "--all"], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(code, 0);

    assert.doesNotMatch(stdout, /No completed todos/);
    assert.match(stdout, /No todos in project/);
  });
});

describe("hive todo <id>", () => {
  it("prints the full detail: body, blockers, blocking, and every comment untruncated with actor attribution", async () => {
    const dirs = scratchDirs();
    const { open, blocker, blocked } = await seed(dirs);
    await seedLongComment(dirs, open.todo_id);

    const { code, stdout } = await runCli(["todo", String(open.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(code, 0);
    assert.match(stdout, /Open dispatchable todo/);
    assert.match(stdout, /the open todo's body/);

    assert.match(stdout, /agent:7/);
    assert.match(stdout, /user:/);

    assert.match(stdout, new RegExp("z".repeat(300)));

    const blockingLine = await runCli(["todo", String(blocker.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(blockingLine.stdout, /blocks:/);
    assert.match(blockingLine.stdout, new RegExp(`#${blocked.todo_id}\\b`));
  });

  it("renders a stored slug bracketed beside the id, and no bracket at all when unset (todo 586)", async () => {
    const dirs = scratchDirs();
    const { open, blocker } = await seed(dirs);
    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    try {
      await mcp.call("todo_update", { todo_id: open.todo_id, slug: "the open lane" });
    } finally {
      await mcp.close();
    }

    const labeled = await runCli(["todo", String(open.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(labeled.stdout, new RegExp(`^#${open.todo_id} \\[the open lane\\] Open dispatchable todo`, "m"));

    const bare = await runCli(["todo", String(blocker.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.match(bare.stdout, new RegExp(`^#${blocker.todo_id} Blocker todo`, "m"));
    assert.doesNotMatch(
      bare.stdout.split("\n")[0],
      /\[/,
      "a todo with no stored slug must not print a bracketed label on its header line",
    );
  });

  it("still reaches an archived todo by id, hidden from hive todos as it is, and says so", async () => {
    const dirs = scratchDirs();
    const { open, blocker } = await seed(dirs);
    const mcp = new McpClient({ cwd: dirs.projectDir, dataDir: dirs.dataDir });
    await mcp.start();
    try {
      await mcp.call("todo_archive", { todo_id: open.todo_id });
    } finally {
      await mcp.close();
    }

    const { code, stdout } = await runCli(["todo", String(open.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.equal(code, 0);
    assert.match(stdout, /Open dispatchable todo/);
    assert.match(stdout, /the open todo's body/);

    assert.match(stdout, /status open.*archived/);

    const active = await runCli(["todo", String(blocker.todo_id)], {
      cwd: dirs.projectDir,
      dataDir: dirs.dataDir,
    });
    assert.doesNotMatch(active.stdout, /archived/);
  });

  it("exits 1 with a usage line for an unknown id", async () => {
    const dirs = scratchDirs();
    await seed(dirs);
    const { code, stdout } = await runCli(["todo", "99999"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.match(stdout, /No todo with id 99999/);
  });

  it("exits 1 with a usage line when no id is given", async () => {
    const dirs = scratchDirs();
    await runCli(["init", "--no-profile"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    const { code, stdout } = await runCli(["todo"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.match(stdout, /Usage: hive todo/);
  });

  it("refuses on stderr and exits 1 in a directory with no hive project (D5)", async () => {
    const dirs = scratchDirs();
    const { code, stdout, stderr } = await runCli(["todo", "1"], { cwd: dirs.projectDir, dataDir: dirs.dataDir });
    assert.equal(code, 1);
    assert.equal(stdout, "");
    assert.match(stderr, /^hive todo: this directory is not a registered hive project/);
  });
});
