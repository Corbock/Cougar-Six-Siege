const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("    function interpolateRemoteState(samples, at) {");
const end = html.indexOf("    const rankTiers = [", start);
assert.ok(start >= 0 && end > start);
const context = {};
vm.runInNewContext(`${html.slice(start, end)}; this.interpolateRemoteState = interpolateRemoteState;`, context);

test("remote state interpolation smooths position and follows the shortest yaw arc", () => {
  const from = { x: 0, y: 1, z: 2, yaw: Math.PI - .1, pitch: 0, lean: 0 };
  const to = { x: 10, y: 3, z: 6, yaw: -Math.PI + .1, pitch: 1, lean: 1 };
  const state = context.interpolateRemoteState([{ at: 0, state: from }, { at: 100, state: to }], 50);

  assert.equal(state.x, 5);
  assert.equal(state.y, 2);
  assert.equal(state.z, 4);
  assert.equal(state.pitch, .5);
  assert.equal(state.lean, .5);
  assert.ok(Math.abs(Math.abs(state.yaw) - Math.PI) < 1e-10);
});
