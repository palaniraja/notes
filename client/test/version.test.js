import test from "node:test";
import assert from "node:assert/strict";
import { buildVersion } from "../build-version.js";

test("build version includes a tag fallback, revision count and short identity", () => {
  const version = buildVersion(new URL("../../", import.meta.url));
  assert.match(version, /^.+-\d+-[a-z0-9]{4,}(?:-dirty)?$/);
  assert(!version.includes("\n"));
});
