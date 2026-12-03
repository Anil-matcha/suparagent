import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  maxSidebarWidth,
  readSidebarWidth,
  saveSidebarWidth,
} from "./sidebar-resize.ts";

test("sidebar width clamps between minimum and viewport/panel maximum", () => {
  assert.equal(clampSidebarWidth(100, 1440, false), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(600, 1440, false), SIDEBAR_MAX_WIDTH);
  assert.equal(clampSidebarWidth(340, 1440, false), 340);
  // Narrower viewport reserves room for main chat and optional right panel.
  assert.equal(maxSidebarWidth(1000, true), 320);
  assert.equal(clampSidebarWidth(450, 1000, true), 320);
});

test("sidebar width reads and writes storage safely", () => {
  const store = {};
  const mockStorage = {
    getItem: (k) => store[k] ?? null,
    setItem: (k, v) => {
      store[k] = String(v);
    },
  };

  assert.equal(readSidebarWidth(mockStorage), SIDEBAR_DEFAULT_WIDTH);
  saveSidebarWidth(312.6, mockStorage);
  assert.equal(readSidebarWidth(mockStorage), 313);

  store["od-sidebar-width"] = "50";
  assert.equal(readSidebarWidth(mockStorage), SIDEBAR_DEFAULT_WIDTH);

  assert.equal(readSidebarWidth(null), SIDEBAR_DEFAULT_WIDTH);
});
