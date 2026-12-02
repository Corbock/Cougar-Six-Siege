const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");

function section(start, end) {
  const first = html.indexOf(start), last = html.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return html.slice(first, last);
}

function simulation() {
  const context = { Math, Float32Array, Array, Infinity, tNow: 0, barricades: [], colliders: [],
    BAR_TH: .12, CELL: .2, CELL_HP: 50, STEEL_HP: 150, WOODS: ["#8b5e34"], barricadeBuildDuration: 1.35,
    multiplayer: { match: {} }, remoteBarricadeActions: new Map(), spawnDebris() {}, paintSkinById: (id) => id === "circuit" ? { id } : null,
    qb(list, x0, x1, y0, y1, z0, z1, color) { list.push({ x0, x1, y0, y1, z0, z1, color,
      pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] }); } };
  vm.runInNewContext(section("      function barBox(", "      function spawnDebris(") +
    section("      const barById =", "      function aimedBarricade(") +
    section("      function makeBarricade(", "      function resetBarricades()"), context);
  const b = context.makeBarricade({ id: "bar", ax: 2, ta: 0, n: 0, a0: 0, a1: 1, y0: 0, y1: 1 });
  return { context, b };
}

test("new barricades are added row by row instead of appearing all at once", () => {
  const { context: sim, b } = simulation();
  const existingSolids = sim.colliders.length;
  const building = sim.makeBarricade({ id: "building", ax: 2, ta: 0, n: 1, a0: 0, a1: 1, y0: 0, y1: 1, building: true });
  assert.equal(sim.barricadeQuads(building).length, 0);
  assert.equal(sim.colliders.length, existingSolids);
  sim.tNow = .675;
  const partial = sim.barricadeQuads(building);
  assert.ok(partial.length > 0 && partial.length < building.quads.length);
  assert.ok(partial.every((quad) => quad.buildRow < Math.floor(.5 * building.rows)));
  assert.ok(sim.colliders.length > existingSolids && sim.colliders.length < existingSolids + building.solids.length);
  sim.tNow = 1.35;
  assert.equal(sim.barricadeQuads(building).length, building.quads.length);
  assert.equal(sim.colliders.length, existingSolids + building.solids.length);
  assert.equal(building.buildStartedAt, null);
  assert.ok(b.quads.length > 0);
});

test("remote placement animates the barricade and the player who builds it", () => {
  const { context: sim } = simulation();
  sim.remoteBarricade({ op: "place", id: "remote", from: "builder",
    fit: { ax: 2, n: 1, a0: 0, a1: 1, y0: 0, y1: 1 } });
  const barricade = sim.barricades.find((entry) => entry.id === "remote");
  assert.equal(barricade.buildStartedAt, 0);
  assert.equal(sim.remoteBarricadeActions.get("builder"), 0);
  barricade.hp[0] = 0;
  sim.tNow = .2;
  sim.remoteBarricade({ op: "repair", id: "remote", from: "builder" });
  assert.equal(barricade.repairStartedAt, .2);
  assert.equal(sim.remoteBarricadeActions.get("builder"), .2);
});

test("repairs restore damaged rows over the same animation period", () => {
  const { context: sim, b } = simulation(), cap = b.steel ? 150 : 50;
  b.hp[0] = 0;
  b.hp[(b.rows - 1) * b.cols] = 0;
  sim.startBarricadeRepair(b);
  assert.equal(b.hp[0], 0);
  sim.tNow = .675;
  sim.barricadeQuads(b);
  assert.equal(b.hp[0], cap, "Lower rows should be repaired first");
  assert.equal(b.hp[(b.rows - 1) * b.cols], 0, "Upper damage should remain until its row is reached");
  sim.tNow = 1.35;
  sim.barricadeQuads(b);
  assert.equal(b.hp[(b.rows - 1) * b.cols], cap);
  assert.equal(b.repairStartedAt, null);
});

test("first-person barricade action swings a visible hammer into repeated strikes", () => {
  const context = { Math, tNow: .08, barricadeActionStart: 0, barricadeBuildDuration: 1.35,
    qb(list, x0, x1, y0, y1, z0, z1, color, transform = (point) => point) {
      const points = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
        [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].map(transform);
      [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]
        .forEach((face) => list.push({ pts: face.map((index) => points[index]), color }));
    } };
  vm.runInNewContext(section("      function barricadeActionQuads()", "      function droneViewmodelQuads("), context);
  const drawAt = (time) => { context.tNow = time; return context.barricadeActionQuads(); };
  const hammerHeadY = (quads) => {
    const points = quads.filter((quad) => quad.color === "#858b8a").flatMap((quad) => quad.pts);
    return points.reduce((sum, point) => sum + point[1], 0) / points.length;
  };
  const braceHandY = (quads) => {
    const points = quads.filter((quad) => quad.color === "#b9a17c").flatMap((quad) => quad.pts);
    return points.reduce((sum, point) => sum + point[1], 0) / points.length;
  };
  const hammerHeadWidth = (quads) => {
    const points = quads.filter((quad) => quad.color === "#858b8a").flatMap((quad) => quad.pts);
    return Math.max(...points.map((point) => point[0])) - Math.min(...points.map((point) => point[0]));
  };
  const raised = drawAt(.08), impact = drawAt(.185), secondHit = drawAt(.605);
  assert.ok(raised.some((quad) => quad.color === "#858b8a"), "Hammer head should be visible");
  assert.ok(hammerHeadWidth(raised) > .2, "Hammer should have a broad crosswise head");
  assert.ok(hammerHeadY(impact) < hammerHeadY(raised) - .04, "Hammer should swing down into the barricade");
  assert.ok(braceHandY(impact) < braceHandY(raised) - .04, "The bracing hand should pull back on impact");
  assert.ok(hammerHeadY(secondHit) < hammerHeadY(raised) - .04, "Hammer should strike more than once");
  const impactScreen = impact.filter((quad) => quad.color === "#858b8a").flatMap((quad) => quad.pts)
    .map((point) => [point[0] * 1.8 * 9 / 16 / point[2], point[1] * 1.8 / point[2]]);
  assert.ok(impactScreen.every(([x, y]) => Math.abs(x) < 1 && y < 0),
    "Hammer strikes should stay visible in the lower half of the view");
});

test("shots stain the struck cell, and breaking it stains surviving neighbors without covering the hole", () => {
  const { context: sim, b } = simulation(), point = [.5, .5, 0], middle = 2 * b.cols + 2;
  sim.hitBarricade(b, point, .01, 20, false, "bullet", "#32a6ef");
  assert.equal(b.paint.filter(Boolean).length, 1);
  assert.equal(b.paint[middle].color, "#32a6ef");
  sim.rebuildBarricade(b);
  assert.ok(b.quads.some((q) => q.color === "#32a6ef" && q.x0 <= .5 && q.x1 >= .5 && q.y0 < .5 && q.y1 > .5));
  sim.tNow = 1;
  sim.hitBarricade(b, point, .01, 40, false, "bullet", "#f04c9b");
  assert.equal(b.hp[middle], 0);
  assert.equal(b.paint[middle], null);
  assert.equal(b.paint.filter(Boolean).length, 8);
  assert.ok(b.paint.filter(Boolean).every((mark) => mark.color === "#f04c9b"));
  sim.rebuildBarricade(b);
  assert.ok(!b.quads.some((q) => q.x0 < .5 && q.x1 > .5 && q.y0 < .5 && q.y1 > .5));
  assert.ok(!sim.colliders.some((q) => q.x0 < .5 && q.x1 > .5 && q.y0 < .5 && q.y1 > .5));
  sim.tNow = 21;
  sim.expireBarricadePaint(b);
  assert.equal(b.paint.filter(Boolean).length, 0);
  assert.equal(b.dirty, true);
});

test("reinforced cells stain without taking bullet damage; repairs clear stains and melee leaves none", () => {
  const { context: sim, b } = simulation(), point = [.5, .5, 0], middle = 2 * b.cols + 2;
  b.steel = true;
  b.hp.fill(150);
  sim.hitBarricade(b, point, .01, 20, false, "bullet", "#32a6ef");
  assert.equal(b.hp[middle], 150);
  assert.equal(b.paint[middle].color, "#32a6ef");
  sim.remoteBarricade({ id: "bar", op: "repair" });
  assert.equal(b.paint.filter(Boolean).length, 0);
  sim.hitBarricade(b, point, .01, 20, false, "hammer", null);
  assert.equal(b.paint.filter(Boolean).length, 0);
});

test("a relayed hit reproduces the same stained cells and holes for another player", () => {
  const sender = simulation(), receiver = simulation();
  const message = { id: "bar", op: "hit", p: [.5, .5, 0], radius: .01, power: 55, chip: false, src: "bullet", paint: "#32a6ef" };
  sender.context.hitBarricade(sender.b, message.p, message.radius, message.power, message.chip, message.src, message.paint);
  receiver.context.remoteBarricade(message);
  assert.deepEqual(Array.from(receiver.b.hp), Array.from(sender.b.hp));
  assert.deepEqual(Array.from(receiver.b.paint, (mark) => mark?.color || null), Array.from(sender.b.paint, (mark) => mark?.color || null));
  receiver.context.rebuildBarricade(receiver.b);
  assert.ok(receiver.b.quads.some((quad) => quad.color === message.paint));
});

test("paint skins are retained for relayed stains and mapped to surviving cells", () => {
  const { context: sim, b } = simulation();
  sim.remoteBarricade({ id: "bar", op: "hit", p: [.5, .5, 0], radius: .01, power: 20,
    chip: false, src: "bullet", paint: "#32a6ef", paintSkin: "circuit" });
  sim.rebuildBarricade(b);
  assert.equal(b.paint[2 * b.cols + 2].skin, "circuit");
  assert.ok(b.quads.some((quad) => quad.skin?.id === "circuit" && quad.uv.length === quad.pts.length));
});

test("breakable walls retain holes and stains, and repairs cover 13 by 18 cells", () => {
  const { context: sim } = simulation();
  const wall = sim.makeBarricade({ id: "wall", ax: 2, ta: 0, n: 2, a0: 0, a1: 4, y0: 0, y1: 4, material: "wall", thickness: .42 });
  const point = [2.1, 2.1, 2];
  sim.hitBarricade(wall, point, .01, 100, false, "bullet", "#32a6ef", "circuit");
  const center = 10 * wall.cols + 10;
  assert.equal(wall.hp[center], 0);
  sim.rebuildBarricade(wall);
  assert.ok(!sim.colliders.some((s) => s.bar === wall && s.x0 < point[0] && s.x1 > point[0] && s.y0 < point[1] && s.y1 > point[1]));
  assert.ok(wall.quads.some((q) => q.skin?.id === "circuit"));
  sim.remoteBarricade({ op: "repair", id: wall.id, p: point });
  assert.equal(wall.cells.filter((cell) => cell === 1).length, 234);
  assert.ok(wall.cells.slice(1 * wall.cols + 4, 1 * wall.cols + 17).every((cell) => cell === 1));
  assert.equal(wall.cells[1 * wall.cols + 3], 0);
  assert.equal(wall.cells[19 * wall.cols + 10], 0);
  assert.equal(wall.hp[center], 50);
  sim.rebuildBarricade(wall);
  assert.ok(wall.quads.some((q) => q.color === "@barricade-board" || q.color === "@barricade-dark"));
  assert.ok(wall.quads.some((q) => q.color === "@damaged-wood"));
  sim.remoteBarricade({ op: "steel", id: wall.id, p: point, color: "#f04c9b" });
  assert.ok(wall.cells.every((cell) => cell === 2), "reinforcement covers the whole breakable section");
  assert.ok(wall.hp.every((health) => health === 150));
  assert.ok(wall.steelColors.every((color) => color === "#f04c9b"));
  sim.remoteBarricade({ op: "unsteel", id: wall.id, p: point });
  assert.ok(wall.cells.every((cell) => cell === 1));
});

test("glass reinforcement only targets an existing wood patch and synchronizes its exact cells", () => {
  const sender = simulation(), receiver = simulation();
  const fit = { id: "glass", ax: 0, ta: 2, n: 0, a0: 0, a1: 8, y0: 0, y1: 8, material: "glass" };
  const a = sender.context.makeBarricade({ ...fit }), b = receiver.context.makeBarricade({ ...fit });
  assert.ok(a.quads.some((q) => q.glass));
  const point = [0, 4.1, 4.1], message = { op: "steel", id: "glass", p: point, color: "#f04c9b" };
  sender.context.remoteBarricade(message);
  assert.ok(a.cells.every((cell) => cell === 0), "bare glass cannot be reinforced");
  const repair = { op: "repair", id: "glass", p: point };
  sender.context.remoteBarricade(repair);
  receiver.context.remoteBarricade(repair);
  sender.context.remoteBarricade(message);
  receiver.context.remoteBarricade(message);
  assert.equal(a.cells.filter((cell) => cell === 2).length, 234);
  assert.deepEqual(Array.from(a.cells), Array.from(b.cells));
  sender.context.rebuildBarricade(a);
  assert.ok(a.quads.some((q) => q.color === "@light-grey-metal"));
  assert.ok(a.quads.some((q) => q.color === "#f04c9b"));
  const protectedIndex = 20 * a.cols + 20;
  sender.context.hitBarricade(a, point, .01, 100, false, "bullet", "#32a6ef");
  assert.equal(a.hp[protectedIndex], 150);
  sender.context.hitBarricade(a, [0, .1, .1], .01, 100, false, "bullet", null);
  assert.equal(a.hp[0], 0);
  sender.context.remoteBarricade({ op: "repair", id: "glass", p: [0, .1, .1] });
  sender.context.remoteBarricade({ op: "steel", id: "glass", p: [0, .1, .1], color: "#f04c9b" });
  sender.context.remoteBarricade({ op: "unsteel", id: "glass", p: [0, .1, .1] });
  assert.equal(a.cells[0], 1);
  assert.equal(a.cells[protectedIndex], 2, "removing one patch must leave an adjacent patch reinforced");
  a.hp.fill(0);
  sender.context.rebuildBarricade(a);
  assert.ok(sender.context.barricades.includes(a));
  sender.context.remoteBarricade({ op: "repair", id: "glass", p: point });
  assert.equal(a.hp.filter((health) => health > 0).length, 234);
});

test("steel bars on bare glass do not consume a charge or send a reinforcement", () => {
  const { context: sim } = simulation(), sent = [], notices = [];
  const glass = sim.makeBarricade({ id: "glass", ax: 0, ta: 2, n: 0, a0: 0, a1: 4, y0: 0, y1: 4, material: "glass" });
  Object.assign(sim, { renderCam: { x: 1, y: 2, z: 2 }, aimDir: () => [-1, 0, 0],
    aimedBarricade: () => glass, charges: {}, paintColor: () => "#f04c9b", sendMatch: (m) => sent.push(m),
    say: (m) => notices.push(m), barricadeActionStart: -1 });
  vm.runInNewContext(section("      function useHeld(", "      function throwGrenade("), sim);
  const weapon = { item: { id: "steel-bars" }, kind: { uses: 4 } };
  sim.useHeld(weapon);
  assert.equal(notices.pop(), "AIM AT A WOOD BARRICADE");
  assert.equal(sim.charges["steel-bars"], undefined);
  assert.equal(sent.length, 0);
  sim.patchWall(glass, [0, 2, 2], false, null);
  sim.useHeld(weapon);
  assert.equal(sim.charges["steel-bars"], 3);
  assert.equal(sent[0].op, "steel");
  assert.equal(sent[0].color, "#f04c9b");
});

test("both concession stands have breakable interior partitions but retain solid exterior walls", () => {
  const boxes = [], context = { Math, GrandCanyon: require("../grand-canyon"), flat: [], quad() {}, BRICK: "#brick", CONC: "#concrete", RED: "#red", REDD: "#darkred", RUST: "#rust", SNACK: "#snack",
    box(x0, x1, y0, y1, z0, z1, color, side, noCollide) {
      if (!noCollide) boxes.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0, y1, z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
    } };
  vm.runInNewContext(section("      const fieldPartitions = [];", "      const fieldScene =") + "\nthis.parts = fieldPartitions;", context);
  assert.equal(context.parts.length, 4);
  for (const [cx, cz, fx, fz] of [[-90, -38, 1, -1], [90, 38, -1, 1]]) {
    const shared = context.parts.find((p) => p.ax === 2 && Math.abs(p.n - (cz + fz * 4.9)) < 1e-8);
    const divider = context.parts.find((p) => p.ax === 0 && p.n === cx + fx * 6);
    assert.ok(shared && divider);
    assert.ok(boxes.some((b) => b.x0 <= cx && b.x1 >= cx && b.z0 < cz && b.z1 > cz && b.y1 === 3.2));
    const x = (shared.a0 + shared.a1) / 2, z = cz + fz * 4.9;
    assert.ok(!boxes.some((b) => b.x0 < x && b.x1 > x && b.z0 < z && b.z1 > z && b.y0 < 1.8 && b.y1 > 1.8));
  }
});
