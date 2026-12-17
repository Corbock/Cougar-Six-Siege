const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("index.html", "utf8");

function section(start, end) {
  const first = html.indexOf(start), last = html.indexOf(end, first);
  assert.ok(first >= 0 && last > first, `Missing ${start}`);
  return html.slice(first, last);
}

function simulation() {
  const testSkin = { id: "test-skin", img: { complete: true, naturalWidth: 512 } };
  const context = { Math, ArrayBuffer, DataView, Uint8Array, TextDecoder, EYE: 1.8, CROUCH_EYE: 1.05, tNow: 0, barricadeBuildDuration: 1.35,
    remoteBarricadeActions: new Map(), paintColors: [{ c: "#f6df35" }],
    finishes: [{ c: "#4b504a" }, { c: "#b49c68" }], customOf: () => ({ finish: 0 }),
    faceSkin: { id: "face", img: { width: 256, height: 256 } },
    skins: [{ id: "circuit", img: { complete: true, naturalWidth: 512 } }, testSkin], materials: {
    body: "#3d413c", dark: "#252825", metal: "#80857a", blade: "#9da8ad", edge: "#e5eaeb", accent: "#d3ef59", glass: "#4fa3b8", red: "#df563c"
  }, keychains: [
    { id: "none", name: "None", color: "#3d413c", shape: "none" },
    { id: "cougar-tag", name: "Cougar Tag", color: "#d3ef59", shape: "tag" }
  ], weaponSkin: (_id, skinId) => skinId === "test-skin" ? testSkin : null, testSkin, operatorRoster: [
    { id: "ms-c", loadout: { primary: "mk18", secondary: "p45", gadget: "shield", equipment: "frag" } },
    { id: "custom", loadout: {} }
  ] };
  vm.runInNewContext(section("    const box = (cx", "    const finishes =") +
    section("    function parseWeaponGlb(", "    const inspector =") +
    section("    function attachmentParts(", "    function buildPolys(") +
    section("    function buildPolys(parts)", "    const inspector =") +
    section("      const qb =", "      function dummyQuads(") +
    section("      const worldItemModels =", "      function droneWorldQuads("), context);
  const { parts, mag, colors } = context.parseMk18Glb(Uint8Array.from(fs.readFileSync("ItemModels/paintball_ar.glb")).buffer);
  context.glbParts = parts;
  context.glbMagazine = mag;
  Object.assign(context.materials, colors);
  const karambit = context.parseKarambitGlb(Uint8Array.from(fs.readFileSync("ItemModels/karambit.glb")).buffer);
  context.karambitParts = karambit.parts;
  Object.assign(context.materials, karambit.colors);
  const drone = context.parseDroneGlb(Uint8Array.from(fs.readFileSync("ItemModels/drone.glb")).buffer);
  context.droneParts = drone.parts;
  Object.assign(context.materials, drone.colors);
  const bombDefuser = context.parseBombDefuserGlb(Uint8Array.from(fs.readFileSync("ItemModels/bomb_and_defuser.glb")).buffer);
  context.bombDefuserParts = bombDefuser.parts;
  Object.assign(context.materials, bombDefuser.colors);
  const medkit = context.parseMedkitGlb(Uint8Array.from(fs.readFileSync("ItemModels/medkit.glb")).buffer);
  context.medkitBodyParts = medkit.bodyParts;
  context.medkitLidParts = medkit.lidParts;
  context.medkitParts = medkit.parts;
  Object.assign(context.materials, medkit.colors);
  vm.runInNewContext("modelDefs.mk18.parts = glbParts; modelDefs.mk18.mag = glbMagazine; modelDefs.medkit.parts = medkitParts; modelDefs.karambit.parts = karambitParts; modelDefs.drone.parts = droneParts", context);
  vm.runInNewContext(section("      function droneModelQuads(", "      function droneLaserQuads(") +
    section("      function droneViewmodelQuads()", "      const skinTex"), context);
  return context;
}

test("MK18 uses the supplied GLB triangles and material colors", () => {
  const sim = simulation(), parts = vm.runInNewContext("modelDefs.mk18.parts", sim);
  assert.equal(parts.every((part) => part.k === "mesh"), true);
  assert.equal(parts.reduce((count, part) => count + part.triangles.length, 0), 440);
  const magazine = vm.runInNewContext("modelDefs.mk18.mag", sim);
  assert.equal(magazine.every((part) => part.k === "mesh"), true);
  assert.equal(magazine.reduce((count, part) => count + part.triangles.length, 0), 24);
  assert.ok(magazine.some((part) => part.m === "paint"), "Magazine body retains paint customization");
  const magazinePoints = magazine.flatMap((part) => part.triangles.flat());
  const magazineMinX = Math.min(...magazinePoints.map((point) => point[0]));
  const magazineMaxY = Math.max(...magazinePoints.map((point) => point[1]));
  assert.ok(magazineMinX > .1 && magazineMinX < .2, "Magazine node translation should be applied");
  assert.ok(magazineMaxY > -.5 && magazineMaxY < -.4, "Magazine should sit below the receiver");
  assert.deepEqual([...new Set(parts.map((part) => part.m))].sort(),
    ["mk18Body", "mk18Dark", "mk18Orange", "mk18Silver"]);
  const points = parts.flatMap((part) => part.triangles.flat());
  const bounds = [0, 1, 2].map((axis) => [
    Math.min(...points.map((point) => point[axis])),
    Math.max(...points.map((point) => point[axis]))
  ]);
  assert.ok(Math.abs(bounds[0][0] + 4.7) < .01 && Math.abs(bounds[0][1] - 6.5) < .01);
  assert.equal(sim.materials.mk18Body, "#121214");
  assert.equal(sim.materials.mk18Orange, "#ff660d");
});

test("Burst 3 has a standalone rifle model and magazine", () => {
  const sim = simulation();
  const model = vm.runInNewContext("modelDefs.burst3", sim);
  assert.ok(model.parts.length > 30, "Burst 3 should have a complete procedural silhouette");
  assert.ok(model.mag.length > 0, "Burst 3 should have its own magazine");
  assert.ok(model.parts.every((part) => part.k !== "mesh"), "Burst 3 should not depend on the MK18 GLB");
  assert.notEqual(model.parts, vm.runInNewContext("modelDefs.mk18.parts", sim));
  assert.deepEqual(Object.keys(model.mounts).sort(), ["grip", "muzzle", "optic"]);
});

test("Mk. 19 has a standalone rifle body, magazine, and attachment mounts", () => {
  const sim = simulation();
  const model = vm.runInNewContext("modelDefs.mk19", sim);
  assert.ok(model.parts.length > 30, "Mk. 19 should have a complete procedural silhouette");
  assert.ok(model.mag.length > 0, "Mk. 19 should have its extended magazine");
  assert.ok(model.parts.every((part) => part.k !== "mesh"), "Mk. 19 should not depend on the MK18 GLB");
  assert.deepEqual(Object.keys(model.mounts).sort(), ["grip", "muzzle", "optic"]);
});

test("Horn Chopper has six rotating barrels and a drum magazine", () => {
  const sim = simulation();
  const model = vm.runInNewContext("modelDefs['horn-chopper-2000']", sim);
  const barrels = model.parts.filter((part) => part.rotor && part.k === "cyl" && part.len === 5.45);
  assert.equal(barrels.length, 6);
  assert.ok(barrels.every((part) => part.r === .13 && Math.abs(Math.hypot(part.c[1], part.c[2]) - .52) < 1e-10));
  assert.ok(model.mag.some((part) => part.k === "cyl" && part.m === "paint"));
  const polys = sim.buildPolys(model.parts);
  assert.ok(polys.some((poly) => poly.rotor));
  assert.ok(polys.some((poly) => !poly.rotor));
});

test("shotgun variants have distinct bodies and equal twin barrels and attachments", () => {
  const sim = simulation();
  const slug = vm.runInNewContext("modelDefs['slug-v']", sim);
  const double = vm.runInNewContext("modelDefs['double-pump']", sim);
  assert.ok(slug.parts.length > 15 && double.parts.length > 15);
  const slugBarrels = slug.parts.filter((part) => part.k === "cyl" && part.axis === "x" && part.len === 5.7);
  assert.equal(slugBarrels.length, 1);
  const barrels = double.parts.filter((part) => part.k === "cyl" && part.axis === "x" && part.len === 5.6);
  assert.equal(barrels.length, 2);
  assert.equal(barrels[0].r, barrels[1].r);
  assert.equal(barrels[0].c[1], barrels[1].c[1]);
  assert.equal(barrels[0].c[2], -barrels[1].c[2]);
  for (const muzzle of ["long-barrel", "sawed-off"]) {
    const attachments = sim.attachmentParts({ id: "double-pump", family: "Shotgun" }, { muzzle });
    assert.equal(attachments.length, 4);
    assert.equal(attachments[0].len, attachments[2].len);
    assert.equal(attachments[0].r, attachments[2].r);
    assert.equal(attachments[0].c[2], -attachments[2].c[2]);
  }
});

test("Horn Chopper barrels spin only after firing and rotate in both views", () => {
  const sim = simulation();
  Object.assign(sim, { K: .06, tNow: 1, lastT: .98, sprintPose: 0, ads: 0, crouched: false,
    mouseDown: true, pressedAt: 0, drone: { deploying: false }, multiplayer: { playerId: "test" },
    paintCanPouring: false, paintCanActiveSpillId: null,
    cam: { yaw: 0, pitch: 0 }, canFire: () => true, locked: () => true, isSprinting: () => false,
    grenadeThrowActionActive: () => false, medkitActionActive: () => false, barricadeActionActive: () => false,
    trace() {}, skinOf: () => null, colorOf: (_weapon, material) => material });
  vm.runInNewContext(section("      function fire(w) {", "      let mouseDown =") +
    section("      function viewmodelQuads(", "      function droneViewmodelQuads("), sim);
  const model = vm.runInNewContext("modelDefs['horn-chopper-2000']", sim);
  const polys = sim.buildPolys(model.parts);
  const weapon = { item: { id: "horn-chopper-2000" }, kind: { auto: true, rate: 20, mag: 100 },
    stats: { dmg: 2, rng: 3 }, ammo: 100, reserve: 100, reloadEnd: 0, next: 0, swingStart: -1, inspectStart: -1,
    kick: 0, flash: 0, rotorAngle: 0, rotorSpinUntil: 0, polys, magPolys: [], mid: [0, 0, 0], rear: 3,
    tip: 7, muzzle: [0, 0], sight: [0, 0, 0] };
  sim.updateWeapon(weapon, .02);
  assert.ok(weapon.rotorAngle > 0);
  assert.equal(weapon.ammo, 99);
  const angle = weapon.rotorAngle;
  sim.mouseDown = false; sim.pressedAt = -1; sim.tNow = 1.2;
  sim.updateWeapon(weapon, .02);
  assert.equal(weapon.rotorAngle, angle, "Rotor should stop after firing ends");
  weapon.kick = 0; weapon.flash = 0;
  const spinning = sim.viewmodelQuads(weapon, false);
  weapon.rotorAngle = 0;
  const stationary = sim.viewmodelQuads(weapon, false);
  const rotorIndex = polys.findIndex((poly) => poly.rotor);
  const bodyIndex = polys.findIndex((poly) => !poly.rotor);
  assert.notDeepEqual(spinning[rotorIndex].pts, stationary[rotorIndex].pts);
  assert.deepEqual(spinning[bodyIndex].pts, stationary[bodyIndex].pts);
  const state = { x: 0, y: 1.8, z: 0, yaw: 0, activeSlot: "primary" };
  const worldIdle = [], worldSpinning = [];
  sim.worldItemQuads(worldIdle, weapon.item.id, state);
  sim.worldItemQuads(worldSpinning, weapon.item.id, { ...state, rotorAngle: angle });
  assert.notDeepEqual(worldSpinning[rotorIndex].pts, worldIdle[rotorIndex].pts);
  assert.deepEqual(worldSpinning[bodyIndex].pts, worldIdle[bodyIndex].pts);
});

test("Dualies position a pistol in each hand", () => {
  const sim = simulation();
  const pistolCenters = vm.runInNewContext("modelDefs.dualies.parts", sim)
    .filter((part) => part.k === "box" && part.s[0] === 3 && part.s[1] === .7 && part.s[2] === .6)
    .map((part) => part.c[2]).sort((a, b) => a - b);
  assert.equal(pistolCenters.length, 2);
  assert.ok(pistolCenters[1] - pistolCenters[0] >= 3.2, "Pistol centers should span both hands in the viewmodel");
});

test("Dualies viewmodel places one pistol on each side of the screen", () => {
  const context = { Math, K: .06, tNow: 1, sprintPose: 0, ads: 0,
    skinOf: () => null, colorOf: (_weapon, material) => material };
  vm.runInNewContext(section("      function viewmodelQuads(", "      function droneViewmodelQuads("), context);
  const weapon = { item: { id: "dualies" }, kind: {}, kick: 0, rear: 0, mid: [0, 0, -1.7], tip: 0,
    sight: [0, 0, 0], muzzle: [0, 0], polys: [
      { v: [[0, 0, -.05], [0, .1, .05]], m: "body" },
      { v: [[0, 0, -3.45], [0, .1, -3.35]], m: "body" }
    ], magPolys: [], reloadEnd: 0, reloadStart: 0, flash: 0, lastShot: -1 };
  const centers = context.viewmodelQuads(weapon, false).map((poly) =>
    poly.pts.reduce((sum, point) => sum + point[0] / poly.pts.length, 0));
  const sortedCenters = centers.sort((a, b) => a - b);
  assert.ok(sortedCenters[0] < 0 && sortedCenters[1] > 0, "The pistols should straddle the screen center");
  assert.ok(Math.abs(centers[0] + centers[1]) < .01, "The pair should be centered as a whole");
});

test("holding fire uses rapid automatic shots and alternates Dualies", () => {
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const configContext = {};
  vm.runInNewContext(`${slots}\nglobalThis.dualies = loadoutSlots.flatMap((slot) => slot.items).find((item) => item.id === "dualies");`, configContext);
  assert.equal(configContext.dualies.weapon.auto, true);
  assert.equal(configContext.dualies.weapon.rate, 9);

  const firing = section("      function fire(w) {", "      function startReload(w) {");
  const context = { Math, tNow: 0, multiplayer: { playerId: "test" }, projSeq: 0,
    cam: { pitch: 0, yaw: 0 }, trace() {}, startReload() {} };
  vm.runInNewContext(`${firing}\nglobalThis.fireShot = fire;`, context);
  const weapon = { item: { id: "dualies" }, kind: { auto: true, rate: 9, mag: 24 }, ammo: 24,
    stats: { dmg: 4 }, dualiesSide: 0, kick: 0, flash: 0, next: 0 };
  context.fireShot(weapon);
  assert.equal(weapon.dualiesSide, 1);
  assert.equal(weapon.next, 1 / 9);
  context.tNow = weapon.next;
  context.fireShot(weapon);
  assert.equal(weapon.dualiesSide, 0);
  assert.equal(weapon.ammo, 22);
});

test("Crowbar and Blade of the Cougar retain their detailed silhouettes", () => {
  const sim = simulation();
  const crowbar = vm.runInNewContext("modelDefs.crowbar.parts", sim);
  assert.ok(crowbar.some((part) => part.k === "cyl" && part.len === 6.8), "Crowbar should retain its long steel shaft");
  assert.ok(crowbar.filter((part) => part.k === "box").length >= 6, "Crowbar should have a formed hook and split chisel");

  const blade = vm.runInNewContext("modelDefs['cougar-blade'].parts", sim);
  assert.ok(blade.length >= 20, "Blade of the Cougar should have curved blade and grip details");
  assert.ok(blade.some((part) => part.m === "glass"));
  assert.ok(blade.some((part) => part.m === "edge"));
});

test("reverted weapon models use the original procedural meshes", () => {
  const sim = simulation();
  for (const id of ["longwatch", "vector", "magnum", "hammer", "sledgehammer"]) {
    const parts = vm.runInNewContext(`modelDefs[${JSON.stringify(id)}].parts`, sim);
    assert.ok(parts.length > 0, `${id} should have fallback geometry`);
    assert.ok(parts.every((part) => part.k !== "mesh"), `${id} should not use an imported GLB mesh`);
  }
});

test("P45 and Dualies use the lower normal weapon position", () => {
  const sim = simulation();
  Object.assign(sim, { K: .06, tNow: 0, sprintPose: 0, ads: 0, skinOf: () => null,
    colorOf: (_weapon, material) => material });
  vm.runInNewContext(section("      function viewmodelQuads(", "      function droneViewmodelQuads("), sim);
  const parts = vm.runInNewContext("modelDefs.magnum.parts", sim);
  const polys = sim.buildPolys(parts);
  const points = polys.flatMap((poly) => poly.v);
  const mid = [0, 1, 2].map((axis) =>
    (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
  const weapon = { item: { id: "magnum" }, kind: {}, kick: 0, rear: 2.4, reloadEnd: 0, magPolys: [],
    mid, polys, flash: 0 };
  const averageY = (item) => {
    const points = sim.viewmodelQuads({ ...weapon, item }, false).flatMap((quad) => quad.pts);
    return points.reduce((sum, point) => sum + point[1] / points.length, 0);
  };
  assert.ok(averageY({ id: "magnum", type: "REVOLVER" }) < averageY({ id: "rattler", type: "MACHINE PISTOL" }));
  for (const id of ["p45", "dualies"]) {
    assert.ok(Math.abs(averageY({ id, type: "PISTOL" }) - averageY({ id: "magnum", type: "REVOLVER" })) < 1e-10,
      `${id} should use the lower normal weapon position`);
  }
});

test("the bomb and defuser GLB preserves its transformed mesh and material regions", () => {
  const sim = simulation(), parts = sim.bombDefuserParts;
  assert.ok(parts.length > 0);
  assert.ok(parts.every((part) => part.k === "mesh"));
  assert.ok(parts.flatMap((part) => part.triangles.flat()).every((point) => point.every(Number.isFinite)));
  assert.equal(new Set(parts.map((part) => part.m)).size, 10);
  assert.ok(parts.reduce((count, part) => count + part.triangles.length, 0) > 1000);
});

test("planting and defusing draws the C4 with one tapping index finger", () => {
  const sim = simulation();
  const context = { Math, tNow: 1, bombDefuserParts: sim.bombDefuserParts, materials: sim.materials,
    qb(list, x0, x1, y0, y1, z0, z1, color, tf) {
      const points = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
        [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].map((point) => tf ? tf(point) : point);
      [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]
        .forEach((face) => list.push({ pts: face.map((index) => points[index]), color }));
    } };
  vm.runInNewContext(section("      function bombDefuserActionQuads(", "      function beginRound("), context);
  const atRest = context.bombDefuserActionQuads({ progress: .2 });
  const pressing = context.bombDefuserActionQuads({ progress: .23 });
  const fingertip = (quads) => quads.filter((quad) => quad.color === "#d9a07c");
  assert.equal(fingertip(pressing).length, 6, "Only the index fingertip should be animated on the keypad");
  assert.ok(fingertip(pressing).some((quad, index) =>
    quad.pts.some((point, vertex) => point[2] < fingertip(atRest)[index].pts[vertex][2])));
  const screen = pressing.filter((quad) => quad.color === sim.materials.c4Screen);
  assert.ok(screen.length > 0, "The keypad should face the player");
  assert.ok(screen.every((quad) => {
    const [a, b, c] = quad.pts;
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0;
  }), "The keypad face should be rotated toward the player");
  assert.ok(screen.every((quad) => quad.pts.every((point) => point[1] > -.25)),
    "The keypad should be upright and above the center of the held device");
  const leftHand = pressing.filter((quad) => quad.color === "#c89170")
    .map((quad) => quad.pts.reduce((sum, point) => sum + point[1] / quad.pts.length, 0));
  assert.ok(Math.min(...leftHand) < 0, "The support hand should hold the device beneath the keypad");
  const bomb = pressing.filter((quad) => quad.color === sim.materials.c4Body);
  assert.ok(bomb.every((quad) => quad.pts.every((point) => {
    const depth = point[2];
    return Math.abs(point[1] * 1.8 / depth) < 1;
  }), "The complete held device should remain inside the vertical view"));
  const tapPoints = [.23, .33, .43, .53, .63, .73].map((progress) =>
    fingertip(context.bombDefuserActionQuads({ progress }))[0].pts
      .reduce((sum, point) => sum + point[0] / 4, 0));
  assert.ok(new Set(tapPoints.map((point) => point.toFixed(3))).size > 3,
    "The index finger should tap different keypad positions");
  const fingertipCenter = fingertip(pressing)[0].pts.reduce((sum, point) => sum.map((value, axis) => value + point[axis] / 4), [0, 0, 0]);
  const screenCenter = screen.flatMap((quad) => quad.pts)
    .reduce((sum, point, index, points) => sum.map((value, axis) => value + point[axis] / points.length), [0, 0, 0]);
  assert.ok(Math.abs(fingertipCenter[0] - screenCenter[0]) < .12 &&
    Math.abs(fingertipCenter[1] - screenCenter[1]) < .08 &&
    fingertipCenter[2] > screenCenter[2] - .02 && fingertipCenter[2] < screenCenter[2] + .04,
  `The index fingertip should contact the keypad rather than the indicator above it: ${JSON.stringify({ fingertipCenter, screenCenter })}`);
  assert.ok(pressing.length > sim.bombDefuserParts.reduce((count, part) => count + part.triangles.length, 0));
});

test("training bomb defusal lets one player plant and then disarm locally", () => {
  const objective = { id: "training-bomb", kind: "bomb", armed: false, actor: null, progress: 0 };
  const keys = new Set(), context = { trainingDefuseMode: true, zombieMode: false, trainingPlayerId: "training-player",
    currentKeybinds: { interact: "e" }, keys, multiplayer: { objectives: [objective] }, interactState: { id: null },
    practiceInteractStartedAt: 0, practiceInteractBlocked: false, tNow: 10,
    nearbyObjective: () => objective, sendMatch() {}, say() {} };
  vm.runInNewContext(section("      function updateInteract()", "      function objectiveQuads("), context);
  keys.add("e");
  context.updateInteract();
  context.tNow = 12.5; context.updateInteract();
  assert.equal(objective.progress, .5);
  context.tNow = 15; context.updateInteract();
  assert.equal(objective.armed, true);
  assert.equal(objective.actor, null);
  assert.equal(objective.progress, 0);
  context.tNow = 16; context.updateInteract();
  assert.equal(objective.armed, true, "Holding interact should not immediately start another action");
  keys.delete("e"); context.updateInteract();
  keys.add("e"); context.tNow = 20; context.updateInteract();
  context.tNow = 25; context.updateInteract();
  assert.equal(objective.armed, false);
});

test("zombies use the player model with distinct walking and striking poses", () => {
  const sim = simulation();
  const draw = (state) => {
    const quads = [];
    sim.operatorMeshQuads(quads, { operatorId: "zombie", state: { x: 0, y: 1.8, z: 0, yaw: 0, zombie: true, ...state } }, "#536b44");
    return quads;
  };
  const idle = draw({ walkPhase: 0, strikeAt: -Infinity });
  const walking = draw({ walkPhase: Math.PI / 2, strikeAt: -Infinity });
  const striking = draw({ walkPhase: 0, strikeAt: 0 });
  assert.ok(idle.some((quad) => quad.color === "#526744"));
  assert.ok(idle.some((quad) => quad.color === "#9baa7e"));
  assert.ok(!idle.some((quad) => quad.skin === sim.faceSkin), "zombies should not use the normal player face");
  assert.notDeepEqual(walking.filter((quad) => quad.color === "#292b2e"), idle.filter((quad) => quad.color === "#292b2e"));
  assert.notDeepEqual(striking.filter((quad) => quad.color === "#9baa7e"), idle.filter((quad) => quad.color === "#9baa7e"));
});

test("crawler and shield zombies render their distinctive silhouettes and equipment", () => {
  const sim = simulation();
  const render = (state) => {
    const quads = [];
    sim.operatorMeshQuads(quads, { operatorId: "zombie", state: { x: 0, y: 1.8, z: 0, yaw: 0, zombie: true, ...state } }, "#536b44");
    return quads;
  };
  const normal = render({}), crawler = render({ zombieType: "crawler" });
  assert.ok(Math.max(...crawler.flatMap((q) => q.pts.map((p) => p[1]))) < 1);
  assert.ok(Math.max(...normal.flatMap((q) => q.pts.map((p) => p[1]))) > 2);
  const shield = render({ shieldActive: true });
  assert.ok(shield.length > normal.length);
  assert.ok(shield.some((q) => q.color === "#414a3d"));
  const model = vm.runInNewContext('worldItemModels.get("sledgehammer")', sim);
  assert.ok(model, "shield zombie should render a sledgehammer");
});

test("the drone uses the supplied GLB mesh for world and first-person models", () => {
  const sim = simulation(), parts = vm.runInNewContext("modelDefs.drone.parts", sim);
  assert.equal(parts.every((part) => part.k === "mesh"), true);
  assert.equal(parts.reduce((count, part) => count + part.triangles.length, 0), 1764);
  assert.deepEqual([...new Set(parts.map((part) => part.nodeName))].sort(),
    ["DroneBody", "Prop_BL", "Prop_BR", "Prop_FL", "Prop_FR"]);
  assert.deepEqual([...new Set(parts.map((part) => part.m))].sort(),
    ["droneAccentTeal", "droneArmBlack", "droneBodyGray", "droneBodyLight", "droneLedGreen",
      "droneLedRed", "droneLens", "droneMotor", "dronePropBlack", "droneRubber"]);
  assert.ok(parts.some((part) => part.m === "droneLens"));

  const world = [];
  sim.droneWorldQuads(world, { x: 10, y: 1, z: 3, yaw: 0 });
  assert.equal(world.length, 1764);
  const worldPoints = world.flatMap((quad) => quad.pts);
  assert.ok(worldPoints.every((point) => point.every(Number.isFinite)));
  assert.ok(Math.max(...worldPoints.map(([x]) => x)) - Math.min(...worldPoints.map(([x]) => x)) > .9);
  assert.ok(worldPoints.every(([x, y, z]) => Math.hypot(x - 10, z - 3) < .7 && y > 1 && y < 1.5));

  sim.tNow = .5;
  const spinning = [];
  sim.droneWorldQuads(spinning, { x: 10, y: 1, z: 3, yaw: 0 });
  assert.ok(world.some((quad, index) => quad.pts.some((point, pointIndex) =>
    point.some((value, axis) => value !== spinning[index].pts[pointIndex][axis]))),
  "GLB propeller meshes should rotate");
  const viewmodel = sim.droneViewmodelQuads();
  assert.equal(viewmodel.length, 1764);
  assert.ok(viewmodel.flatMap((quad) => quad.pts).every((point) => point.every(Number.isFinite)));
});

test("MK18's GLB magazine separates and returns during the existing reload animation", () => {
  const context = { Math, ArrayBuffer, DataView, Uint8Array, TextDecoder, K: .06, tNow: 0,
    meleeWrapMaterials: {}, sprintPose: 0, ads: 0, skinOf: () => null, colorOf: (_weapon, material) => material };
  vm.runInNewContext(section("    function buildPolys(parts)", "    const inspector =") +
    section("    function parseMk18Glb(buffer)", "    const inspector =") +
    section("      function viewmodelQuads(", "      function droneViewmodelQuads("), context);
  const { parts, mag } = context.parseMk18Glb(Uint8Array.from(fs.readFileSync("ItemModels/paintball_ar.glb")).buffer);
  const polys = context.buildPolys(parts), magPolys = context.buildPolys(mag);
  const points = [...polys, ...magPolys].flatMap((poly) => poly.v);
  const mid = [0, 1, 2].map((axis) =>
    (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
  const weapon = { item: { id: "mk18" }, kind: { reload: 2 }, kick: 0, rear: 0, reloadEnd: 0,
    reloadStart: 0, flash: 0, mid, polys, magPolys };
  const magazineQuads = () => context.viewmodelQuads(weapon, false).filter((quad) => quad.color === "paint");
  const seated = magazineQuads();
  assert.ok(seated.length > 0, "The GLB magazine should render as separate geometry");
  weapon.reloadEnd = 2;
  context.tNow = .8;
  assert.equal(magazineQuads().length, 0, "Reload should leave the magazine well empty");
  context.tNow = 1.2;
  assert.ok(magazineQuads().length > 0, "Reload should animate the detached magazine back into the weapon");
  context.tNow = 1.98;
  assert.equal(magazineQuads().length, seated.length, "Reload should finish with the GLB magazine seated");
});

test("Longwatch reload reaches to the right-side bolt and returns to the trigger", () => {
  const context = { Math, ArrayBuffer, DataView, Uint8Array, TextDecoder, K: .06, tNow: 0,
    meleeWrapMaterials: {}, sprintPose: 0, ads: 0, skinOf: () => null, colorOf: (_weapon, material) => material };
  vm.runInNewContext(section("    const box = (cx", "    const finishes =") +
    section("    function buildPolys(parts)", "    const inspector =") +
    section("      function viewmodelQuads(", "      function droneViewmodelQuads("), context);
  const parts = vm.runInNewContext("modelDefs.longwatch.parts", context);
  const polys = context.buildPolys(parts);
  const points = polys.flatMap((poly) => poly.v);
  const mid = [0, 1, 2].map((axis) =>
    (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
  const weapon = { item: { id: "longwatch" }, kind: { reload: 2 }, cfg: { optic: "none" },
    kick: 0, rear: 0, reloadEnd: 0, reloadStart: 0, flash: 0, mid, tip: 5.6,
    sight: vm.runInNewContext("modelDefs.longwatch.sight", context), muzzle: [0, 0], polys, magPolys: [], lastShot: -1 };
  const render = () => context.viewmodelQuads(weapon, false);
  weapon.lastShot = 1;
  context.tNow = 1.24;
  const afterShot = render();
  assert.ok(afterShot.some((quad) => quad.color === "#c89170"), "A right hand should appear after firing");
  assert.ok(!afterShot.some((quad) => quad.color === "#80857a"), "The animation should not add a floating gray bolt box");
  assert.ok(afterShot.flatMap((quad) => quad.pts).every((point) => point.every(Number.isFinite)));
  context.tNow = 0;
  weapon.lastShot = -1;
  weapon.reloadEnd = 2;
  context.tNow = 1;
  const cocking = render();
  assert.ok(cocking.some((quad) => quad.color === "#c89170"));
  assert.ok(!cocking.some((quad) => quad.color === "#80857a"));
  assert.ok(cocking.flatMap((quad) => quad.pts).every((point) => point.every(Number.isFinite)));
});

test("Longwatch uses farther ADS zoom than other weapons", () => {
  const assignment = html.match(/^\s*viewScale = 1\.8 \* \(1 \+ \(drone\.deploying \? 0 : ads\) \* \(equippedWeapon\?\.item\.id === "longwatch" \? \.65 : \.2\)\);$/m);
  assert.ok(assignment, "Longwatch should zoom farther while aiming");
  const context = { viewScale: 1.8, drone: { deploying: false }, ads: 1,
    equippedWeapon: { item: { id: "longwatch" } } };
  vm.runInNewContext(assignment[0], context);
  assert.equal(context.viewScale, 1.8 * 1.65);
  context.equippedWeapon.item.id = "mk18";
  vm.runInNewContext(assignment[0], context);
  assert.equal(context.viewScale, 1.8 * 1.2);
  context.drone.deploying = true;
  vm.runInNewContext(assignment[0], context);
  assert.equal(context.viewScale, 1.8);
});

test("Longwatch defaults to the 4x scope while other weapons default to iron sights", () => {
  const context = {};
  vm.runInNewContext(section("    function defaultOpticFor(", "    const customOf ="), context);
  assert.equal(context.defaultOpticFor({ id: "longwatch" }), "scope");
  assert.equal(context.defaultOpticFor({ id: "mk18" }), "none");
});

test("loadout menus group unlocked variants by weapon family and retain the selected variant", () => {
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const helpers = section("    const weaponUnlocked =", "    const paintSkinUnlocked =");
  const context = { selectedOperatorId: "custom", karambitRewardKey: "weapon:karambit",
    weaponRewardKey: (id) => `weapon:${id}`, ownedWraps: new Set(["weapon:mk19"]),
    karambitUnlocked: () => context.ownedWraps.has("weapon:karambit"),
    loadout: { primary: "mk19", secondary: "p45", gadget: "drone", equipment: "frag", breaching: "sledgehammer" },
    customLoadout: { primary: "mk19", secondary: "p45", gadget: "drone", equipment: "frag", breaching: "sledgehammer" } };
  vm.runInNewContext(`${slots}\nconst itemFamily = (item) => item.family || item.name;\n${helpers}
    globalThis.slots = loadoutSlots; globalThis.menuItems = loadoutMenuItemsFor;
    globalThis.selectable = weaponSelectable;`, context);
  const primary = context.slots.find((slot) => slot.id === "primary");
  const menuItems = context.menuItems(primary);
  const families = menuItems.map((item) => item.family);
  assert.equal(new Set(families).size, families.length);
  assert.equal(menuItems.find((item) => item.family === "Assault Rifle").id, "mk19");
  assert.equal(context.selectable(primary.items.find((item) => item.id === "loudwatch")), false);
  context.ownedWraps.add("weapon:loudwatch");
  assert.equal(context.selectable(primary.items.find((item) => item.id === "loudwatch")), true);
});

test("shotgun muzzle options set their distinct square crosshair sizes", () => {
  assert.match(html, /#field\[data-shotgun-muzzle="bare"\] #field-shotgun-cross \{ display: block; width: 16px; height: 16px; \}/);
  assert.match(html, /#field\[data-shotgun-muzzle="sawed-off"\] #field-shotgun-cross \{ display: block; width: 32px; height: 32px; \}/);
  assert.match(html, /#field\[data-shotgun-muzzle="long-barrel"\] #field-shotgun-cross \{ display: block; width: 8px; height: 8px; \}/);
  assert.match(html, /cw\.item\.family === "Shotgun" \? cw\.cfg\.muzzle : null/);
});

test("equipping the Cougar Blade fills all loadout slots and replacing it restores the prior kit", () => {
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const helpers = section("    const itemFamily =", "    const persistLoadout =");
  const original = { primary: "mk18", secondary: "p45", gadget: "drone", equipment: "frag", breaching: "sledgehammer" };
  const context = { selectedOperatorId: "custom", loadout: { ...original }, customLoadout: { ...original },
    cougarReturnLoadout: null, operatorInfo: () => ({ loadout: original }) };
  vm.runInNewContext(`${slots}\n${helpers}
    globalThis.selectItem = setLoadoutItem; globalThis.slots = loadoutSlots;
    globalThis.maxHealth = loadoutMaxHealth;`, context);
  const blade = context.slots[0].items.find((item) => item.id === "cougar-blade");
  assert.equal(blade.weapon.damage, 100);
  context.selectItem(context.slots[0], blade);
  assert.ok(Object.values(context.loadout).every((id) => id === "cougar-blade"));
  assert.equal(context.maxHealth(), 300);
  const pistol = context.slots.find((slot) => slot.id === "secondary").items.find((item) => item.id === "p45");
  context.selectItem(context.slots.find((slot) => slot.id === "secondary"), pistol);
  assert.deepEqual({ ...context.loadout }, original);
  assert.deepEqual({ ...context.customLoadout }, original);
  assert.equal(context.maxHealth(), 100);
});

test("reloading keeps the weapon in its normal aim pose instead of tipping it down", () => {
  const context = { Math, K: .06, tNow: 1, sprintPose: 0, ads: 0,
    skinOf: () => null, colorOf: (_weapon, material) => material };
  vm.runInNewContext(section("      function viewmodelQuads(", "      function droneViewmodelQuads("), context);
  const points = [[-1, -.4, -.2], [1, -.4, -.2], [0, .5, .2]];
  const polys = [{ v: points, c: [0, 0, 0], m: "body" }];
  for (const id of ["mk18", "vector", "longwatch", "p45", "rattler"]) {
    const weapon = { item: { id }, kind: { reload: 2 }, cfg: { optic: "none" },
      kick: 0, rear: 0, mid: [0, 0, 0], tip: 1, sight: [0, 0, 0], muzzle: [0, 0],
      polys, magPolys: [], reloadEnd: 0, reloadStart: 0, flash: 0, lastShot: -1 };
    const idle = context.viewmodelQuads(weapon, false);
    weapon.reloadEnd = 2;
    const reloading = context.viewmodelQuads(weapon, false);
    assert.deepEqual(reloading[0].pts, idle[0].pts, `${id} should not tilt down while reloading`);
  }
});

test("all equipped item types produce world geometry at the player", () => {
  const sim = simulation();
  for (const [slot, ids] of Object.entries({
    primary: ["mk18", "mk19", "burst3", "vector", "horn-chopper-2000", "hammer", "slug-v", "double-pump", "longwatch", "cmr", "loudwatch", "cougar-blade"],
    secondary: ["p45", "dualies", "rattler", "magnum", "blunder-b", "cougar-blade"],
    gadget: ["drone", "camera-drone", "steel-bars", "medkit", "cougar-blade"],
    equipment: ["frag", "blast", "flash", "smoke", "toxic", "claymore", "cougar-blade"],
    breaching: ["sledgehammer", "crowbar", "lunchbox", "karambit", "pencil-2", "cougar-blade"]
  })) {
    for (const id of ids) {
      const quads = [], state = { x: 10, y: 1.8, z: 3, yaw: Math.PI / 2, pitch: .2, activeSlot: slot };
      sim.worldItemQuads(quads, id, state);
      assert.ok(quads.length > 0, id);
      assert.ok(quads.every((q) => /^#[0-9a-f]{6}$/i.test(q.color)), id);
      assert.ok(quads.flatMap((q) => q.pts).every((p) => Math.hypot(p[0] - 10, p[1] - 1.3, p[2] - 3) < 1.5), id);
    }
  }
});

test("Breaching is the fifth loadout slot and defaults to key 5", () => {
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const context = {};
  vm.runInNewContext(`${slots}\nglobalThis.slots = loadoutSlots;`, context);
  assert.equal(context.slots[4].id, "breaching");
  assert.deepEqual([...context.slots[4].items.map((item) => item.id)],
    ["sledgehammer", "crowbar", "lunchbox", "karambit", "pencil-2", "cougar-blade"]);
  const binds = section("    const defaultKeybinds = {", "    const keybindLabels =");
  vm.runInNewContext(`${binds}\nglobalThis.binds = defaultKeybinds;`, context);
  assert.equal(context.binds.switchWeapon5, "5");
});

test("saved melee secondary selections migrate to the Breaching slot", () => {
  const migration = section(
    'if (["sledgehammer", "karambit"].includes(customLoadout.secondary)) {',
    "loadoutSlots.forEach((slot) => { if (!slot.items.some((item) => item.id === customLoadout[slot.id]");
  for (const melee of ["sledgehammer", "karambit"]) {
    const context = { customLoadout: { secondary: melee, breaching: "sledgehammer" } };
    vm.runInNewContext(migration, context);
    assert.equal(context.customLoadout.secondary, "p45");
    assert.equal(context.customLoadout.breaching, melee);
  }
});

test("Karambit GLB supplies its full detailed mesh and a reverse-grip orientation", () => {
  const sim = simulation(), parts = vm.runInNewContext("modelDefs.karambit.parts", sim);
  assert.ok(parts.length > 0);
  assert.equal(parts.every((part) => part.k === "mesh"), true);
  assert.equal(parts.reduce((count, part) => count + part.triangles.length, 0), 494);
  assert.deepEqual([...new Set(parts.map((part) => part.m))].sort(),
    ["karambitBlade", "karambitBrass", "karambitDark", "karambitEdge", "karambitGrip"]);
  const centerX = (role) => {
    const points = parts.filter((part) => part.m === role).flatMap((part) => part.triangles.flat());
    return points.reduce((sum, point) => sum + point[0] / points.length, 0);
  };
  assert.ok(centerX("karambitBlade") < 0, "Blade should point away from the hand in reverse grip");
  assert.ok(centerX("karambitGrip") > 0, "Grip and ring should remain on the hand side");
  assert.equal(sim.materials.karambitBrass, "#bd8f38");
});

test("karambit is held in reverse grip and swings up through the hit", () => {
  const context = { Math };
  vm.runInNewContext(section("      function meleeViewmodelPose(", "      function viewmodelQuads("), context);
  const pose = (start, now) => vm.runInNewContext(
    `meleeViewmodelPose({ item: { id: "karambit" }, swingStart: ${start} }, ${now})`, context);
  const idle = pose(-1, 0), impact = pose(0, .3);
  assert.ok(idle.ang > .9, "Karambit should rest in a steeper reverse-grip pose");
  assert.ok(impact.ang < 0, "Blade should rotate upward at the strike");
  assert.ok(impact.offY > idle.offY && impact.offZ > idle.offZ, "Strike should lift and extend the blade");
});

test("I starts a timed Karambit inspection flourish only while the knife is idle", () => {
  const poseSection = section("      function meleeViewmodelPose(", "      function viewmodelQuads(");
  const inspectSection = section("      function beginKarambitInspect(", "      function viewmodelQuads(");
  const context = { Math };
  vm.runInNewContext(`${poseSection}${inspectSection}`, context);
  const knife = { item: { id: "karambit" }, swingStart: -1, inspectStart: -1 };
  assert.equal(context.beginKarambitInspect(knife, 2), true);
  assert.equal(knife.inspectStart, 2);
  const idle = context.meleeViewmodelPose({ ...knife, inspectStart: -1 }, 2);
  const flourish = context.meleeViewmodelPose(knife, 2.85);
  assert.ok(flourish.ang > idle.ang + Math.PI, "Inspection should visibly spin the knife");
  assert.ok(flourish.offY > idle.offY, "Inspection should bring the knife up to view");
  assert.equal(context.beginKarambitInspect({ item: { id: "karambit" }, swingStart: 2 }, 3), false);
  assert.equal(context.beginKarambitInspect({ item: { id: "mk18" }, swingStart: -1 }, 3), false);
});

test("medkit uses its GLB mesh with separate animated lid geometry", () => {
  const sim = simulation(), parts = vm.runInNewContext("modelDefs.medkit.parts", sim);
  assert.ok(parts.length > 0);
  assert.ok(parts.every((part) => part.k === "mesh"));
  assert.ok(sim.medkitBodyParts.length > 0);
  assert.ok(sim.medkitLidParts.length > 0);
  assert.ok(parts.some((part) => part.m === "medkitRed"));
  assert.ok(parts.some((part) => part.m === "medkitWhite"));
  const frontDetails = parts.find((part) => part.m === "medkitDetail").triangles.flat();
  assert.ok(frontDetails.every((point) => point[2] < 0), "GLB's marked face should face the player");
  const quads = [];
  sim.worldItemQuads(quads, "medkit", { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "gadget" });
  assert.ok(quads.some((quad) => quad.color === sim.materials.medkitRed), "Medical cross should render in red");
});

test("equipped weapon keychains and skins appear on third-person weapon models", () => {
  const sim = simulation(), state = { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "primary" };
  sim.weaponSkin = () => null;
  const plain = [], customized = [];
  sim.worldItemQuads(plain, "mk18", state);
  sim.worldItemQuads(customized, "mk18", state, .28, "#f6df35", { keychain: "cougar-tag", skin: "test-skin", paintSkin: "circuit" });
  assert.ok(customized.length > plain.length, "Equipped keychain should add model geometry");
  assert.ok(customized.some((quad) => quad.color === "#d3ef59"), "Keychain color should render");
  assert.ok(customized.some((quad) => quad.skin === sim.testSkin), "Equipped weapon skin should render");
  assert.ok(customized.some((quad) => quad.skin?.id === "circuit" && quad.color === "#f6df35"), "Magazine uses the paint skin");
});

test("every weapon variant supports keychains in its model", () => {
  const sim = simulation();
  vm.runInNewContext(section("    const loadoutSlots = [", "    const operatorRoster =") +
    "\nglobalThis.weaponItems = [...new Map(loadoutSlots.flatMap((slot) => slot.items).filter((item) => item.dmg).map((item) => [item.id, item])).values()];", sim);
  for (const item of sim.weaponItems) {
    const parts = sim.weaponKeychainParts(item, { keychain: "cougar-tag" });
    assert.ok(parts.some((part) => part.m === "keychain"), `${item.id} is missing a keychain`);
    assert.equal(sim.weaponKeychainParts(item, { keychain: "none" }).length, 0);
    const quads = [];
    sim.worldItemQuads(quads, item.id, { x: 0, y: 1.8, z: 0, yaw: 0, activeSlot: "breaching" },
      .28, undefined, { keychain: "cougar-tag" });
    assert.ok(quads.some((quad) => quad.color === "#d3ef59"), `${item.id} keychain is not rendered`);
  }
  assert.equal(sim.weaponKeychainParts({ id: "dualies", dmg: 4 }, { keychain: "cougar-tag" })
    .filter((part) => part.m === "keychain").length, 2);
});

test("finish colors affect every item model without changing special factory materials", () => {
  const sim = simulation(), state = { x: 0, y: 1.8, z: 0, yaw: 0, activeSlot: "gadget" };
  vm.runInNewContext(section("    const loadoutSlots = [", "    const operatorRoster =") +
    "\nglobalThis.itemIds = [...new Set(loadoutSlots.flatMap((slot) => slot.items).map((item) => item.id))];", sim);
  for (const id of sim.itemIds) {
    const plain = [], colored = [];
    sim.worldItemQuads(plain, id, state, .28, undefined, { finish: 0 });
    sim.worldItemQuads(colored, id, state, .28, undefined, { finish: 1 });
    assert.ok(colored.some((quad, i) => quad.color === "#b49c68" && plain[i].color !== quad.color),
      `${id} must visibly change color`);
  }
  const drone = [];
  sim.droneWorldQuads(drone, { x: 0, y: 0, z: 0, yaw: 0 }, 1);
  assert.ok(drone.some((quad) => quad.color === "#b49c68"), "Deployed drone should retain its color");
  assert.equal(sim.finishMaterialColor("karambit", "karambitBlade", 0), sim.materials.karambitBlade);
  assert.equal(sim.finishMaterialColor("karambit", "karambitBlade", 1, true), sim.materials.karambitBlade);
  assert.equal(sim.finishMaterialColor("karambit", "karambitBrass", 1, true), "#b49c68");
});

test("rank finishes use the same accents as ordinary finishes when a weapon camo is equipped", () => {
  const sim = simulation();
  sim.finishes.push({ id: "rank-gold", c: "#efc94e", rankNeed: 600 });
  const rankFinishSurface = vm.runInNewContext("rankFinishSurface", sim);
  for (const [id, body, accent] of [["vector", "body", "metal"], ["karambit", "karambitBlade", "karambitBrass"],
    ["crowbar", "metal", "edge"], ["lunchbox", "metal", "accent"], ["pencil-2", "red", "metal"],
    ["cougar-blade", "glass", "edge"]]) {
    assert.equal(rankFinishSurface(id, body, 2, true), false, id);
    assert.equal(rankFinishSurface(id, accent, 2, true), true, id);
    assert.equal(sim.finishMaterialColor(id, accent, 2, true), "#efc94e", id);
  }
});

test("weapon wraps and shiny rank accents render together in both weapon views", () => {
  const sim = simulation();
  sim.finishes.push({ id: "rank-gold", c: "#efc94e", rankNeed: 600 });
  Object.assign(sim, { skinOf: () => sim.testSkin, selectedPaintSkin: () => null, paintColor: () => "#f6df35",
    K: .06, sprintPose: 0, ads: 0 });
  vm.runInNewContext(section("      const colorOf = ", "      function buildWeapon(") +
    "\nglobalThis.colorOf = colorOf;\n" +
    section("      function viewmodelQuads(", "      function droneViewmodelQuads("), sim);
  const state = { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "breaching" };
  for (const id of ["vector", "sledgehammer", "karambit", "crowbar", "lunchbox", "pencil-2", "cougar-blade"]) {
    const world = [];
    sim.worldItemQuads(world, id, state, .28, "#f6df35", { finish: 2, skin: "test-skin" });
    assert.ok(world.some((quad) => quad.skin === sim.testSkin && quad.uv), `${id} world wrap`);
    assert.ok(world.some((quad) => quad.color === "#efc94e" && quad.shiny && !quad.skin), `${id} world accent`);
    const parts = vm.runInNewContext(`modelDefs[${JSON.stringify(id)}].parts`, sim);
    const polys = sim.buildPolys(parts), points = polys.flatMap((poly) => poly.v);
    const mid = [0, 1, 2].map((axis) => (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
    const weapon = { item: { id, dmg: 1 }, kind: {}, cfg: { finish: 2, skin: "test-skin", keychain: "none" },
      mid, polys, magPolys: [], kick: 0, rear: 0, reloadEnd: 0, flash: 0 };
    const view = sim.viewmodelQuads(weapon, false);
    assert.ok(view.some((quad) => quad.skin === sim.testSkin && quad.uv), `${id} first-person wrap`);
    assert.ok(view.some((quad) => quad.color === "#efc94e" && quad.shiny && !quad.skin), `${id} first-person accent`);
  }
});

test("rank cosmetics render glass, helmets, and current-division emblems", () => {
  const sim = simulation();
  sim.finishes.push({ id: "rank-diamond", c: "#83e3f2", rankNeed: 900, glass: true });
  sim.keychains.push({ id: "rank-emblem", shape: "rank", color: "#b8733e" });
  sim.rankTiers = [["Bronze", "#b8733e"], ["Silver", "#aab8c3"], ["Gold", "#e2b63f"], ["Diamond", "#43c4dc"], ["Real", "#13c100"]];
  sim.rankPoints = 605;
  sim.paintColors.push({ id: "rank-gold", c: "#efc94e", rankNeed: 600 });
  const state = { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "primary", rankDivision: 10 };
  const weapon = [];
  sim.worldItemQuads(weapon, "mk18", state, .28, undefined, { finish: 2, keychain: "rank-emblem" });
  assert.ok(weapon.some((quad) => quad.color === "#83e3f2" && quad.glass && quad.shiny));
  assert.ok(weapon.some((quad) => quad.color === "#43c4dc"), "Emblem uses the remote player's current rank");
  const helmet = [];
  sim.operatorMeshQuads(helmet, { operatorId: "custom", state: { ...state, hat: "rank-diamond" } }, "#ffffff");
  assert.ok(helmet.some((quad) => quad.color === "#83e3f2" && quad.glass && quad.shiny));
  const emblem = sim.weaponKeychainParts({ id: "mk18", dmg: 1 }, { keychain: "rank-emblem", rankDivision: 10 });
  assert.equal(emblem.filter((part) => part.m === "edge").length, 2);
  vm.runInNewContext(section("    const loadoutSlots = [", "    const operatorRoster =") +
    "\nglobalThis.itemIds = [...new Set(loadoutSlots.flatMap((slot) => slot.items).map((item) => item.id))];", sim);
  for (const id of sim.itemIds) {
    const quads = [];
    sim.worldItemQuads(quads, id, state, .28, "#efc94e", { finish: 0 });
    assert.ok(quads.some((quad) => quad.color === "#efc94e" && quad.shiny), `${id} must display its rank paint`);
  }
});

test("first-person model colors use the selected finish and preserve keychain color", () => {
  const sim = simulation();
  Object.assign(sim, { skinOf: () => null, selectedPaintSkin: () => null, paintColor: () => "#f6df35",
    K: .06, sprintPose: 0, ads: 0 });
  vm.runInNewContext(section("      const colorOf = ", "      function buildWeapon(") +
    "\nglobalThis.colorOf = colorOf;\n" +
    section("      function viewmodelQuads(", "      function droneViewmodelQuads("), sim);
  for (const id of ["karambit", "drone", "medkit"]) {
    const parts = vm.runInNewContext(`modelDefs[${JSON.stringify(id)}].parts`, sim);
    const polys = sim.buildPolys([...parts, ...sim.weaponKeychainParts({ id, dmg: id === "karambit" }, { keychain: "cougar-tag" })]);
    const points = polys.flatMap((poly) => poly.v);
    const mid = [0, 1, 2].map((axis) => (Math.min(...points.map((p) => p[axis])) + Math.max(...points.map((p) => p[axis]))) / 2);
    const weapon = { item: { id }, kind: {}, cfg: { finish: 1, keychain: "cougar-tag" }, mid, polys,
      magPolys: [], kick: 0, rear: 0, reloadEnd: 0, flash: 0 };
    const quads = sim.viewmodelQuads(weapon, false);
    assert.ok(quads.some((quad) => quad.color === "#b49c68"), id);
    if (id === "karambit") assert.ok(quads.some((quad) => quad.color === "#d3ef59"));
  }
});

test("sniper variants have no floating tank rings behind the receiver", () => {
  const sim = simulation();
  for (const id of ["longwatch", "cmr", "loudwatch"]) {
    const parts = vm.runInNewContext(`modelDefs[${JSON.stringify(id)}].parts`, sim);
    assert.equal(parts.some((part) => part.k === "cyl" && part.axis === "y" &&
      part.c[0] === -2.35 && part.r >= .3), false, id);
    assert.equal(parts.some((part) => part.c[0] === -2.35 && part.c[2] >= .8), false, id);
  }
});

test("operator faces use the texture and hats are cosmetic geometry", () => {
  const sim = simulation(), state = { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, droneState: true };
  const plain = [], cap = [], ballistic = [];
  sim.operatorMeshQuads(plain, { operatorId: "custom", state }, "#ffffff");
  sim.operatorMeshQuads(cap, { operatorId: "custom", state: { ...state, hat: "cap" } }, "#ffffff");
  sim.operatorMeshQuads(ballistic, { operatorId: "custom", state: { ...state, hat: "ballistic" } }, "#ffffff");
  assert.ok(plain.some((quad) => quad.skin === sim.faceSkin && quad.uv.length === 4));
  assert.ok(cap.length > plain.length);
  assert.ok(ballistic.length > plain.length);
  assert.ok(ballistic.some((quad) => quad.shiny && ["#6f7378", "#8a8f94", "#4f5358"].includes(quad.color)));
  assert.equal(plain.some((quad) => quad.color === "#302722" || quad.color === "#754f45"), false);
});

test("operator portrait is resized to a power-of-two texture before WebGL upload", () => {
  const drawn = [], canvas = { width: 0, height: 0,
    getContext: () => ({ drawImage: (...args) => drawn.push(args) }) };
  const context = {
    faceSkin: { id: "operator-face", img: null }, faceSkinPhoto: {},
    document: { createElement: () => canvas }, console, activeSection: "PLAY", inspectTarget: null
  };
  const loader = section("    faceSkinPhoto.onload = () => {", "    const usage = {};");
  vm.runInNewContext(`${loader}\nglobalThis.loadFace = faceSkinPhoto.onload;`, context);
  context.loadFace();
  assert.equal(canvas.width, 256);
  assert.equal(canvas.height, 256);
  assert.equal(context.faceSkin.img, canvas);
  assert.deepEqual(drawn[0].slice(1), [0, 0, 256, 256]);
  assert.equal(context.faceSkinPhoto.src, "assets/operator-face.png");
});

test("world textures use the camera transform while viewmodel textures remain camera-relative", () => {
  const uniforms = [], shaders = [], uploads = [], drawn = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...args) => drawn.push(args) }) };
  const gl = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, TEXTURE_2D: 3, RGBA: 4, UNSIGNED_BYTE: 5,
    TEXTURE_MIN_FILTER: 6, TEXTURE_MAG_FILTER: 7, LINEAR_MIPMAP_LINEAR: 8, LINEAR: 9,
    TEXTURE_WRAP_S: 10, TEXTURE_WRAP_T: 11, REPEAT: 12, ARRAY_BUFFER: 13, DYNAMIC_DRAW: 14, FLOAT: 15, TRIANGLES: 16,
    drawingBufferWidth: 800, drawingBufferHeight: 600, createProgram: () => ({}), createShader: () => ({}),
    shaderSource: (_shader, source) => shaders.push(source), compileShader() {}, attachShader() {}, linkProgram() {},
    createBuffer: () => ({}), createTexture: () => ({}), bindTexture() {}, texImage2D: (...args) => uploads.push(args), generateMipmap() {},
    texParameteri() {}, useProgram() {}, getUniformLocation: (_program, name) => name,
    uniform2f() {}, uniform3f: (name, ...values) => uniforms.push([name, ...values]),
    uniform4f: (name, ...values) => uniforms.push([name, ...values]), uniform1i() {},
    getAttribLocation: () => 0, bindBuffer() {}, bufferData() {}, enableVertexAttribArray() {},
    vertexAttribPointer() {}, drawArrays() {}, disableVertexAttribArray() {} };
  const context = { gl, Math, Float32Array, Map, document: { createElement: () => canvas }, viewScale: 1.8, renderCam: { x: 8, y: 2, z: 4 },
    cam: { yaw: Math.PI / 2, pitch: 0 }, LIGHT: [.35, .8, .5], prog: {} };
  vm.runInNewContext(section("      const skinTex = {}", "      // Translucent red wall"), context);
  const quad = { pts: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    uv: [[0, 0], [512, 0], [512, 512], [0, 512]], skin: { id: "test", img: {} } };
  context.drawSkinned([quad], true);
  assert.equal(canvas.width, 512);
  assert.equal(canvas.height, 512);
  assert.deepEqual(drawn[0], [quad.skin.img, 0, 0, 512, 512]);
  assert.equal(uploads[0].at(-1), canvas);
  assert.ok(shaders.some((source) => source.includes("vec3 d=p-cam") && source.includes("d.x*rot.x")));
  assert.deepEqual(uniforms.find((entry) => entry[0] === "cam"), ["cam", 8, 2, 4]);
  assert.ok(Math.abs(uniforms.find((entry) => entry[0] === "rot")[2] - 1) < 1e-10);
  uniforms.length = 0;
  context.drawSkinned([quad]);
  assert.deepEqual(uniforms.find((entry) => entry[0] === "cam"), ["cam", 0, 0, 0]);
  assert.deepEqual(uniforms.find((entry) => entry[0] === "rot"), ["rot", 1, 0, 1, 0]);
});

test("casual third-person models retain equipped shields and Ms C's pistol", () => {
  const sim = simulation();
  const state = { x: 0, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "gadget", equippedItem: "shield", shieldActive: true };
  const custom = [], msC = [];
  sim.operatorMeshQuads(custom, { operatorId: "custom", state }, "#ffffff");
  sim.operatorMeshQuads(msC, { operatorId: "ms-c", state }, "#ffffff");
  assert.ok(custom.some((q) => q.pts.every((p) => Math.abs(p[2] - .58) < 1e-8)));
  assert.ok(msC.length > custom.length);
  const coloredShield = [];
  sim.operatorMeshQuads(coloredShield, { operatorId: "ms-c", state: { ...state, equippedFinish: 1, sidearmFinish: 1 } }, "#ffffff");
  assert.ok(coloredShield.filter((quad) => quad.color === "#b49c68").length > 24,
    "Both the shield panels and sidearm should use their selected colors");
  const other = [];
  sim.operatorMeshQuads(other, { operatorId: "ms-c", state: { ...state, activeSlot: "primary", equippedItem: "mk18", shieldActive: false } }, "#ffffff");
  assert.ok(other.length > 100, "Rifle model should be rendered");
  assert.ok(msC.some((quad) => quad.color === "#d7ad8e"), "Ms C should have a visible face");
  const customBody = [];
  sim.operatorMeshQuads(customBody, { operatorId: "custom", state: { ...state, activeSlot: "primary", equippedItem: null, shieldActive: false } }, "#ffffff");
  assert.ok(customBody.some((quad) => quad.color === "#c99778"), "Custom should have a visible face");
  assert.ok(customBody.some((quad) => quad.color === "#58656a"), "Custom should wear casual clothes");
  assert.equal(customBody.some((quad) => quad.color === "#414a3d" || quad.color === "#303831"), false, "The body should not have tactical armor");
  assert.notDeepEqual(customBody.map((quad) => quad.color), msC.map((quad) => quad.color));
});

test("equipped item uses synchronized Custom state and preset fallback", () => {
  const sim = simulation();
  assert.equal(sim.remoteEquippedItem({ operatorId: "custom", state: { activeSlot: "secondary", equippedItem: "magnum" } }), "magnum");
  assert.equal(sim.remoteEquippedItem({ operatorId: "ms-c", state: { activeSlot: "gadget" } }), "shield");
  assert.equal(sim.remoteEquippedItem({ operatorId: "custom", state: { shieldActive: true } }), "shield");
  assert.equal(sim.remoteEquippedItem({ operatorId: "custom", state: { activeSlot: "primary" } }), null);
});
