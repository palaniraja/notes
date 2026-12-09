import { execFileSync } from "node:child_process";

function command(program, args, cwd) {
  try {
    return execFileSync(program, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

export function buildVersion(cwd) {
  const git = (...args) => command("git", args, cwd);
  const tag = git("describe", "--tags", "--abbrev=0");
  const count =
    git("rev-list", "--count", tag ? `${tag}..HEAD` : "HEAD") || "0";
  const change =
    command(
      "jj",
      [
        "--ignore-working-copy",
        "log",
        "-r",
        "@",
        "--no-graph",
        "-T",
        "change_id.shortest(4)",
      ],
      cwd,
    ) ||
    git("rev-parse", "--short=4", "HEAD") ||
    "dev";
  const dirty = git("status", "--porcelain") ? "-dirty" : "";
  return `${tag || "v0.0"}-${count}-${change}${dirty}`;
}
