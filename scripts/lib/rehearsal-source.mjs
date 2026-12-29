import { execFileSync } from "node:child_process";
import { copyFile, lstat, mkdir } from "node:fs/promises";
import path from "node:path";

// Use the same working tree for application, fixture, script and test imports.
// The index also lists files already removed from the working tree.
export async function copyRehearsalSource(root, destination) {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8" },
  );
  for (const file of files.split("\0")) {
    if (
      !file ||
      (path.basename(file).startsWith(".env") && !file.endsWith(".example"))
    )
      continue;
    const source = path.join(root, file);
    const stat = await lstat(source).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat?.isFile()) continue;
    const target = path.join(destination, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(source, target);
  }
}
