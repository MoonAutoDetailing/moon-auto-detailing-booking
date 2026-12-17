import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseSeasonFile, isSeasonClosed } from "../api/_seasonStatus.js";

test("server reads the same value the pages get from season.js", () => {
  const text = fs.readFileSync(new URL("../season.js", import.meta.url), "utf-8");
  const fromFile = parseSeasonFile(text);
  assert.equal(typeof fromFile, "boolean");
  const window = {};
  new Function("window", text)(window);
  assert.equal(window.MAD_SEASON_CLOSED, fromFile);
  assert.equal(isSeasonClosed(), fromFile);
});

test("parses true/false and ignores the example lines in comments", () => {
  assert.equal(parseSeasonFile("// = false;\n// window.MAD_SEASON_CLOSED = false;\nwindow.MAD_SEASON_CLOSED = true;\n"), true);
  assert.equal(parseSeasonFile("// window.MAD_SEASON_CLOSED = true;\nwindow.MAD_SEASON_CLOSED = false;"), false);
  assert.equal(parseSeasonFile("window.MAD_SEASON_CLOSED = maybe;"), null);
  assert.equal(parseSeasonFile(""), null);
});
