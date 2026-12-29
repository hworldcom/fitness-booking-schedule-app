import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { copyRehearsalSource } from "../scripts/lib/rehearsal-source.mjs";

test("isolated builds include current callers and moved files without local configuration or removed modules", async (t) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "mov445-source-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const root = path.join(scratch, "source"),
    copy = path.join(scratch, "copy");
  await mkdir(root);
  const write = (file: string, content: string) =>
    writeFile(path.join(root, file), content);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  await write("old.ts", "old module");
  await write("caller.ts", "old import");
  execFileSync("git", ["add", "old.ts", "caller.ts"], { cwd: root });
  await unlink(path.join(root, "old.ts"));
  await write("caller.ts", "new import");
  await write("new.ts", "moved module");
  await write(".gitignore", "work/\n");
  await mkdir(path.join(root, "work"));
  await write("work/snapshot.ts", "bad copy");
  await write(".env.local", "excluded");
  await write(".env.example", "example");
  await symlink(".env.local", path.join(root, "linked"));
  await copyRehearsalSource(root, copy);
  assert.deepEqual((await readdir(copy)).sort(), [
    ".env.example",
    ".gitignore",
    "caller.ts",
    "new.ts",
  ]);
  assert.equal(
    await readFile(path.join(copy, "caller.ts"), "utf8"),
    "new import",
  );
});
