"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {framePoint, retryDelay, presets, browserShortcut, wheelNotches} = require("../web/app.js");

const rect = {width: 800, height: 600, left: 12, top: 20};
const point = (x, y, width, height, drag = false) =>
  framePoint(rect, width, height, {clientX: x, clientY: y}, drag);

test("contained 16:9 frame ignores bars and handles exact edges", () => {
  assert.equal(point(412, 94.9, 1280, 720), null);
  assert.deepEqual(point(12, 95, 1280, 720), {x: 0, y: 0});
  assert.deepEqual(point(812, 545, 1280, 720), {x: 1, y: 1});
  assert.equal(point(12, 546, 1280, 720), null);
  assert.deepEqual(point(-2, 600, 1280, 720, true), {x: 0, y: 1});
});

test("portrait content uses the center and ignores side bars", () => {
  assert.equal(point(72, 20, 600, 900), null);
  assert.deepEqual(point(412, 320, 600, 900), {x: .5, y: .5});
  assert.deepEqual(point(312, 470, 600, 900), {x: .25, y: .75});
  assert.deepEqual(point(612, 620, 600, 900), {x: 1, y: 1});
});

test("no coordinates when the image or viewport is empty", () => {
  assert.equal(point(100, 100, 0, 0, true), null);
  assert.equal(point(100, 100, 0, 600, true), null);
  assert.equal(point(100, 100, 800, 0, true), null);
  assert.equal(framePoint({...rect, width: 0}, 800, 600, {}, true), null);
});

test("capped retry schedule", () => {
  assert.deepEqual([0,1,2,3,4,5,1000].map(retryDelay), [500,1000,2000,4000,8000,15000,15000]);
});

test("medium is the contract default and every preset has a bounded query", () => {
  assert.equal(String(new URLSearchParams(presets.medium)), "width=1280&fps=20&quality=75");
  for (const {width, fps, quality} of Object.values(presets)) {
    assert.ok(width > 0 && width % 2 === 0 && fps >= 1 && fps <= 25 && quality >= 40 && quality <= 90);
  }
});

test("wheel normalizes pixel, line and page steps and never exceeds ten", () => {
  assert.deepEqual([[100,0], [-300,0], [3,1], [-1,2], [0,0], [9000,0], [-999,2], [.1,0]]
    .map(args => wheelNotches(...args)), [-1,3,-1,1,0,-10,10,-1]);
});

test("browser shortcuts are local and normal modifier combinations pass through", () => {
  for (const code of ["Tab","F6","F11","F12"]) assert.ok(browserShortcut({code}));
  assert.ok(browserShortcut({code:"KeyW", ctrlKey:true}));
  assert.ok(browserShortcut({code:"KeyL", metaKey:true}));
  assert.ok(browserShortcut({code:"F4", altKey:true}));
  for (const code of ["ControlLeft","AltRight","ShiftRight","ArrowUp","KeyA"]) {
    assert.ok(!browserShortcut({code, ctrlKey:true}));
  }
});
