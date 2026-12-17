const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const nav = require("../zombies");
const GrandCanyon = require("../grand-canyon");
const FieldObjectiveSites = require("../objective-sites");
const html = fs.readFileSync("index.html", "utf8");

function section(start, end) {
  const first = html.indexOf(start), last = html.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return html.slice(first, last);
}

function game() {
  const context = {
    Math: Object.assign(Object.create(Math), { random: () => .75 }), ZombieNavigation: nav, GrandCanyon, FieldObjectiveSites,
    isCanyon: () => false, safeMatch: () => false, loadoutMaxHealth: () => 100,
    HL: 60, ZB: 55, TOP: 7.2, BX: 35.5, Z0: 37.65, SX1: 11.4, EYE: 1.8, CROUCH_EYE: 1.05, BARRIER_LIMIT: .75, eyeHeight: 1.8,
    colliders: [], cam: { x: 0, y: 1.8, z: 0 }, drone: { active: false },
    multiplayer: { objectives: [], match: null }, safeMatch: () => false, keys: new Set(), currentKeybinds: { interact: "e" },
    trainingPlayerId: "training-player", interactState: { id: null }, tNow: 0,
    zombieMode: true, zombieRound: null, dummies: [], practiceSpawn: null, paintMarks: [],
    practiceInteractStartedAt: 0, practiceInteractBlocked: false, mouseDown: false,
    say() {}, beginRound() {}, awardZombiePack() { return true; }, probe(_x, _z, y) { return y || 0; },
    hitBarricade() {}, rebuildBarricade() {}, spawnDebris() {}, isDead() { return context.zombieRound.health <= 0; }
  };
  vm.runInNewContext(section("      // Breaks the intact", "      // ---- Barricades:") +
    section("      function nearbyObjective()", "      function objectiveQuads("), context);
  return context;
}

function goLive(g) {
  g.tNow = g.zombieRound.endsAt;
  g.updateZombies(.05);
}

test("zombies navigate around solid walls and cannot path through a sealed wall", () => {
  const bounds = { x0: 0, x1: 10, z0: 0, z1: 10 };
  const wall = { x0: 5, x1: 5.2, z0: 0, z1: 7, y0: 0, y1: 3 };
  const start = { x: 2, z: 2 }, goal = { x: 8, z: 2 };
  const route = nav.path(nav.createGrid(bounds, [wall]), start, goal);
  assert.ok(route.length);
  assert.ok(route.some((point) => point.z > 7));
  assert.ok(route.every((point) => !nav.obstruction(point.x, point.z, [wall])));
  assert.deepEqual(nav.path(nav.createGrid(bounds, [{ ...wall, z1: 10 }]), start, goal), []);
});

test("barricades remain collidable but can be included in a route", () => {
  const bounds = { x0: 0, x1: 10, z0: 0, z1: 10 };
  const barricade = { x0: 5, x1: 5.2, z0: 0, z1: 10, y0: 0, y1: 2, bar: {} };
  assert.equal(nav.obstruction(5, 5, [barricade]), barricade);
  const route = nav.path(nav.createGrid(bounds, [barricade]), { x: 2, z: 5 }, { x: 8, z: 5 });
  assert.ok(route.some((point) => nav.obstruction(point.x, point.z, [barricade])));
  barricade.bar.material = "wall";
  assert.deepEqual(nav.path(nav.createGrid(bounds, [barricade]), { x: 2, z: 5 }, { x: 8, z: 5 }), []);
});

test("online sites are used exactly and the defending player spawns near the objective", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) {
    const sites = map === "field" ? FieldObjectiveSites : GrandCanyon.sites;
    for (const [index, [name, site]] of Object.entries(sites).entries()) {
      for (const number of [1, 2]) {
        const g = game();
        g.Math.random = () => (index + .1) / Object.keys(sites).length;
        g.ZB = 52.05; g.colliders = maps[map]; g.isCanyon = () => map === "canyon";
        Object.assign(g, { R: .35, STEP: .7 });
        vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
        g.startZombieRound(number);
        const objective = g.multiplayer.objectives[0];
        assert.deepEqual({ x: objective.x, y: objective.y, z: objective.z, site: objective.site }, { ...site, site: name });
        if (number === 2) {
          assert.ok(Math.hypot(g.cam.x - site.x, g.cam.z - site.z) <= 10);
          assert.ok(Math.abs(g.cam.y - 1.8 - site.y) < .8);
          assert.ok(map === "canyon" ? g.cam.x >= .75 : g.cam.z <= -.75);
        }
        assert.ok(g.dummies.every((zombie) => map === "canyon"
          ? (number === 1 ? zombie.x >= .75 : zombie.x <= -.75)
          : (number === 1 ? zombie.z <= -.75 : zombie.z >= .75)));
      }
    }
  }
});

test("15-second preparation keeps zombies inactive and confines the player to their side", () => {
  const g = game();
  vm.runInNewContext(section("      const barrierOn =", "      const angleStep =") +
    "\nthis.barrierOn = barrierOn; this.clampBarrier = clampBarrier;", g);
  for (const number of [1, 2]) {
    g.startZombieRound(number);
    const positions = g.dummies.map((d) => [d.x, d.y, d.z]);
    assert.equal(g.zombieRound.phase, "prep");
    const p = { x: 0, z: number === 1 ? -5 : 5 };
    g.clampBarrier(p, .75);
    assert.equal(p.z, number === 1 ? .75 : -.75);
    g.tNow = g.zombieRound.endsAt - .01; g.updateZombies(.05);
    assert.equal(g.barrierOn(), true);
    assert.deepEqual(g.dummies.map((d) => [d.x, d.y, d.z]), positions);
    assert.equal(g.zombieRound.health, 100);
    goLive(g);
    assert.equal(g.barrierOn(), false);
    assert.equal(g.zombieRound.endsAt - g.tNow, 180);
  }
});

test("squad growth and cumulative special zombies follow round milestones", () => {
  const g = game();
  for (const [round, normal, shield, crawler, tank] of [
    [1, 6, 0, 0, 0], [2, 7, 0, 1, 0], [5, 10, 0, 2, 1],
    [6, 9, 2, 3, 1], [10, 13, 2, 5, 2], [11, 12, 4, 5, 2]
  ]) {
    const types = g.zombieTypes(round);
    for (const [type, expected] of [["normal", normal], ["shield", shield], ["crawler", crawler], ["tank", tank]])
      assert.equal(types.filter((entry) => entry === type).length, expected, `round ${round} ${type}`);
  }
});

test("guard hordes split at fifteen and cap at thirty while variants replace normal zombies", () => {
  const g = game();
  for (const [round, total, groups] of [[5, 13, [13]], [7, 16, [15, 1]], [15, 30, [15, 15]], [17, 30, [15, 15]], [51, 30, [15, 15]]]) {
    g.startZombieRound(round);
    assert.equal(g.dummies.length, total);
    assert.deepEqual(Array.from(g.multiplayer.objectives, (_, i) => g.dummies.filter((d) => d.group === i).length), groups);
    assert.equal(new Set(g.multiplayer.objectives.map((o) => o.site)).size, groups.length);
  }
  const before = Array.from(g.zombieTypes(15, 30));
  const after = Array.from(g.zombieTypes(17, 30));
  assert.ok(after.filter((type) => type === "normal").length < before.filter((type) => type === "normal").length);
  assert.ok(after.filter((type) => type === "crawler").length > before.filter((type) => type === "crawler").length);
  assert.ok(after.filter((type) => type === "shield").length > before.filter((type) => type === "shield").length);
});

test("only three guards per horde pursue a retreating player; others return home", () => {
  const g = game();
  g.startZombieRound(15);
  const guards = g.dummies.filter((d) => d.group === 0);
  const home = guards[0].home;
  Object.assign(g.cam, { x: home.x, y: home.y + 1.8, z: home.z });
  goLive(g);
  assert.equal(guards.filter((d) => d.chasing).length, 3);
  const returning = guards.find((d) => !d.chasing);
  Object.assign(returning, { x: returning.home.x + 3, z: returning.home.z });
  const before = Math.hypot(returning.x - returning.home.x, returning.z - returning.home.z);
  Object.assign(g.cam, { x: home.x + 20, z: home.z });
  g.tNow += .1; g.updateZombies(.1);
  assert.equal(guards.filter((d) => d.chasing).length, 3);
  assert.ok(Math.hypot(returning.x - returning.home.x, returning.z - returning.home.z) < before);
  assert.equal(g.multiplayer.objectives[0].health, 100);
});

test("both hostages must be rescued, and each can be damaged independently", () => {
  const g = game();
  g.startZombieRound(7); goLive(g);
  const [first, second] = g.multiplayer.objectives;
  const free = (hostage) => {
    Object.assign(g.cam, { x: hostage.x, y: hostage.y + 1.8, z: hostage.z });
    g.keys.add("e"); g.updateInteract();
    g.tNow += 3; g.updateInteract();
    assert.equal(hostage.followerId, "training-player");
    g.keys.clear(); g.updateInteract();
    Object.assign(g.cam, g.practiceSpawn, { y: g.practiceSpawn.y + 1.8 });
    g.tNow += .1; g.updateZombies(.05);
    g.tNow += 1.3; g.updateZombies(.05);
  };
  free(first);
  assert.equal(first.rescued, true);
  assert.equal(g.zombieRound.phase, "live");
  g.hurtZombieHostage(25, second);
  assert.equal(first.health, 100);
  assert.equal(second.health, 75);
  free(second);
  assert.equal(g.zombieRound.won, true);
});

test("defense waves refill only after deaths and count waiting zombies before winning", () => {
  const g = game();
  g.startZombieRound(12);
  const total = g.zombieTypes(12).length;
  assert.equal(g.dummies.length, 0);
  assert.equal(g.zombieRound.pending.length, total);
  goLive(g);
  assert.equal(g.dummies.length, 5);
  assert.equal(g.zombieRound.pending.length, total - 5);
  const dead = g.dummies[0];
  dead.hp = 0;
  g.paintMarks = [{ targetId: "dummy-0" }, { targetId: "dummy-1" }];
  g.tNow += .05; g.updateZombies(.05);
  assert.equal(g.dummies.length, 5);
  assert.notEqual(g.dummies[0], dead);
  assert.equal(g.zombieRound.pending.length, total - 6);
  assert.deepEqual(Array.from(g.paintMarks, (mark) => mark.targetId), ["dummy-1"]);
  while (g.zombieRound.pending.length) {
    g.dummies.forEach((d) => { d.hp = 0; });
    g.tNow += .05; g.updateZombies(.05);
    assert.equal(g.zombieRound.phase, "live");
  }
  g.dummies.forEach((d) => { d.hp = 0; });
  g.tNow += .05; g.updateZombies(.05);
  assert.equal(g.zombieRound.reason, "All zombies eliminated");
});

test("defense HUD displays living and waiting counts", () => {
  const g = game(), element = () => ({ style: {}, textContent: "", innerHTML: "" });
  Object.assign(g, {
    healthEl: element(), healthText: element(), healthBar: element(), damageEl: element(),
    spectateEl: element(), roundEl: element(), objectiveEl: element(), hudHealth: 100,
    clock: () => "3:00", siteName: (o) => o.site, bindLabel: (key) => key
  });
  vm.runInNewContext(section("      function updateRoundHud()", "      function frame("), g);
  g.startZombieRound(2);
  g.updateRoundHud();
  assert.match(g.roundEl.textContent, /0 ALIVE · 8 WAITING/);
  goLive(g); g.updateRoundHud();
  assert.match(g.roundEl.textContent, /5 ALIVE · 3 WAITING/);
  g.dummies[0].hp = 0;
  g.updateRoundHud();
  assert.match(g.roundEl.textContent, /4 ALIVE · 3 WAITING/);
  g.updateZombies(.05); g.updateRoundHud();
  assert.match(g.roundEl.textContent, /5 ALIVE · 2 WAITING/);
});

test("guard hordes spawn near their hostages and bomb attackers spawn near the objective", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) for (const siteIndex of Object.keys(map === "field" ? FieldObjectiveSites : GrandCanyon.sites).keys()) for (const round of [1, 2, 15]) {
    const g = game();
    g.Math.random = () => (siteIndex + .1) / Object.keys(map === "field" ? FieldObjectiveSites : GrandCanyon.sites).length;
    g.ZB = 52.05; g.colliders = maps[map]; g.isCanyon = () => map === "canyon";
    Object.assign(g, { R: .35, STEP: .7 });
    vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
    g.startZombieRound(round);
    if (round === 2) goLive(g);
    assert.equal(g.dummies.length, round === 1 ? 6 : round === 2 ? 5 : 30);
    for (const [i, zombie] of g.dummies.entries()) {
      const objective = g.multiplayer.objectives[zombie.group ?? 0];
      assert.equal(nav.obstruction(zombie.x, zombie.z, g.colliders, zombie.y), null);
      assert.ok(Math.hypot(zombie.x - objective.x, zombie.z - objective.z) <= 20,
        `${map} round ${round} zombie is too far from the objective`);
      for (const other of g.dummies.slice(0, i)) {
        const distance = Math.hypot(zombie.x - other.x, zombie.z - other.z);
        assert.ok(distance >= 1.19);
      }
    }
  }
});

test("crawler and tank movement and tank damage differ from normal zombies", () => {
  const g = game();
  g.startZombieRound(6); goLive(g);
  const normal = g.dummies.find((d) => d.type === "normal");
  const crawler = g.dummies.find((d) => d.type === "crawler");
  const tank = g.dummies.find((d) => d.type === "tank");
  g.dummies = [normal, crawler, tank];
  g.zombieRound.gridAt = Infinity;
  for (const [i, zombie] of g.dummies.entries()) {
    Object.assign(zombie, { x: 0, y: 0, z: i * 3, path: [{ x: 10, z: i * 3 }], pathAt: Infinity });
  }
  Object.assign(g.cam, { x: 1000, y: 1.8, z: 3 });
  g.updateZombies(.1);
  const moved = (z, z0) => Math.hypot(z.x, z.z - z0);
  assert.ok(moved(crawler, 3) > moved(normal, 0) && moved(normal, 0) > moved(tank, 6));
  g.dummies = [tank];
  Object.assign(g.cam, { x: 0, y: 1.8, z: 0 });
  Object.assign(tank, { x: 1, z: 0, nextAttack: 0 });
  g.updateZombies(.1);
  assert.equal(g.zombieRound.health, 70);
});

test("eliminating all zombies wins an attacking round without rescuing the hostage", () => {
  const g = game();
  g.startZombieRound(1);
  goLive(g);
  g.dummies.forEach((zombie) => { zombie.hp = 0; });
  g.updateZombies(.05);
  assert.equal(g.zombieRound.phase, "roundEnd");
  assert.equal(g.zombieRound.won, true);
  assert.equal(g.zombieRound.reason, "All zombies eliminated");
});

test("hostage rescue completes attack and the next round switches to bomb defense", () => {
  const g = game();
  g.startZombieRound(1);
  assert.equal(g.zombieRound.role, "attack");
  assert.equal(g.dummies.length, 6);
  goLive(g);
  const hostage = g.multiplayer.objectives[0], spawn = { ...g.practiceSpawn };
  Object.assign(g.cam, { x: hostage.x, z: hostage.z });
  g.keys.add("e"); g.updateInteract();
  g.tNow = 17.9; g.updateInteract();
  assert.equal(hostage.followerId, null);
  g.tNow = 18; g.updateInteract();
  assert.equal(hostage.followerId, "training-player");
  g.keys.clear(); Object.assign(g.cam, spawn);
  g.tNow = 19; g.updateZombies(.05);
  g.tNow = 20.3; g.updateZombies(.05);
  assert.equal(g.zombieRound.phase, "roundEnd");
  assert.equal(g.zombieRound.won, true);
  g.tNow = 25.3; g.updateZombies(.05);
  assert.equal(g.zombieRound.number, 2);
  assert.equal(g.zombieRound.role, "defend");
  assert.equal(g.zombieRound.wins, 1);
  assert.equal(g.multiplayer.objectives[0].kind, "bomb");
  assert.equal(g.zombieRound.health, 100);
});

test("zombies damage the bomb and defending wins when the squad is eliminated", () => {
  const g = game();
  g.startZombieRound(2);
  goLive(g);
  const bomb = g.multiplayer.objectives[0];
  Object.assign(g.cam, { x: bomb.x + 30, z: bomb.z });
  const zombie = g.dummies[0];
  Object.assign(zombie, { x: bomb.x + 1, z: bomb.z });
  g.dummies = [zombie];
  for (let second = 0; second < 7; second++) { g.tNow = 15 + second; g.updateZombies(.05); }
  assert.equal(bomb.health, 0);
  assert.equal(g.zombieRound.won, false);
  assert.equal(g.zombieRound.reason, "Bomb destroyed");

  g.startZombieRound(4);
  goLive(g);
  g.zombieRound.pending = [];
  g.dummies.forEach((d) => { d.hp = 0; });
  g.updateZombies(.05);
  assert.equal(g.zombieRound.won, true);
  assert.equal(g.zombieRound.reason, "All zombies eliminated");
});

test("timeouts and elimination end rounds once, then alternate indefinitely", () => {
  const g = game();
  g.startZombieRound(1);
  goLive(g);
  g.tNow = 195; g.updateZombies(.05);
  assert.equal(g.zombieRound.won, false);
  assert.equal(g.zombieRound.losses, 1);
  g.endZombieRound(true, "duplicate");
  assert.equal(g.zombieRound.wins, 0);
  g.tNow = 200; g.updateZombies(.05);
  assert.equal(g.zombieRound.role, "defend");
  goLive(g);
  g.tNow = 395; g.updateZombies(.05);
  assert.equal(g.zombieRound.won, true);
  g.tNow = 400; g.updateZombies(.05);
  assert.equal(g.zombieRound.number, 3);
  assert.equal(g.zombieRound.role, "attack");
  assert.equal(g.zombieRound.wins, 1);
  assert.equal(g.zombieRound.losses, 1);
  goLive(g);
  g.zombieRound.health = 15;
  const zombie = g.dummies[0];
  Object.assign(zombie, { x: g.cam.x + 1, z: g.cam.z, nextAttack: 0 });
  g.dummies = [zombie];
  g.updateZombies(.05);
  assert.equal(g.zombieRound.health, 0);
  assert.equal(g.zombieRound.reason, "You were eliminated");
});

test("every fifth completed round saves one pack for wins and losses, once per round", () => {
  const g = game(), stored = {}, notices = [];
  Object.assign(g, {
    packs: 0, ownedWraps: new Set(["mk18:ember"]), armoryTestUnlock: false, rewardedMatches: new Set(["match-1"]),
    packStatusText: "", localStorage: { setItem: (key, value) => { stored[key] = value; }, getItem: (key) => stored[key] || null },
    renderArmory() {}, showToast: (message) => notices.push(message), console
  });
  vm.runInNewContext(section("    function saveArmory() {", "    if (armoryJustRevoked)") +
    section("    function awardArmoryPack(status, notice) {", "    packOpenButton.addEventListener"), g);
  for (const [round, won, expected] of [[4, true, 0], [5, false, 1], [6, true, 1], [10, true, 2]]) {
    g.startZombieRound(round); goLive(g);
    g.endZombieRound(won, "test");
    g.endZombieRound(won, "duplicate");
    assert.equal(g.packs, expected);
    if (round % 5 === 0) assert.equal(g.zombieRound.packSaved, true);
  }
  assert.equal(notices.length, 2);
  assert.deepEqual(JSON.parse(stored["c6-armory"]).wraps, ["mk18:ember"]);
  const refreshed = { localStorage: g.localStorage, packPairs: ["mk18:ember"], console };
  vm.runInNewContext(section("    let armorySave =", "    const karambitUnlocked") +
    "\nglobalThis.reloadedPacks = packs;", refreshed);
  assert.equal(refreshed.reloadedPacks, 2);
  g.zombieRound = null;
  g.startZombieRound(5); goLive(g); g.endZombieRound(true, "new run");
  assert.equal(g.packs, 3);
});

test("a failed pack save reports the failure instead of announcing a saved reward", () => {
  const g = game(), notices = [];
  Object.assign(g, {
    packs: 0, ownedWraps: new Set(), rewardedMatches: new Set(), packStatusText: "",
    localStorage: { setItem() { throw new Error("storage unavailable"); } },
    renderArmory() {}, showToast: (message) => notices.push(message), console: { warn() {} }
  });
  vm.runInNewContext(section("    function saveArmory() {", "    if (armoryJustRevoked)") +
    section("    function awardArmoryPack(status, notice) {", "    packOpenButton.addEventListener"), g);
  g.startZombieRound(5); goLive(g); g.endZombieRound(true, "test");
  assert.equal(g.zombieRound.packSaved, false);
  assert.deepEqual(notices, ["Could not save Armory progress in this browser."]);
});

test("a player explosion can kill the hostage and lose the attack round", () => {
  const g = game();
  g.startZombieRound(1);
  goLive(g);
  g.dummies = []; g.barricades = []; g.multiplayer.remotePlayers = new Map();
  g.rayBox = () => Infinity; g.addPaint = () => {}; g.spawnDebris = () => {};
  vm.runInNewContext(section("      function explode(", "      function stepProjectiles("), g);
  const hostage = g.multiplayer.objectives[0];
  g.explode({ own: true, x: hostage.x, y: .7, z: hostage.z, type: "frag" }, 5, 260);
  assert.equal(hostage.alive, false);
  assert.equal(g.zombieRound.won, false);
  assert.equal(g.zombieRound.reason, "Hostage eliminated");
});

test("an explosion damages the second hostage rather than the first", () => {
  const g = game();
  g.startZombieRound(7); goLive(g);
  g.dummies = []; g.barricades = []; g.multiplayer.remotePlayers = new Map();
  g.rayBox = () => Infinity; g.addPaint = () => {}; g.spawnDebris = () => {};
  vm.runInNewContext(section("      function explode(", "      function stepProjectiles("), g);
  const [first, second] = g.multiplayer.objectives;
  g.explode({ own: true, x: second.x, y: second.y + .7, z: second.z, type: "frag" }, 5, 260);
  assert.equal(first.health, 100);
  assert.equal(second.alive, false);
  assert.equal(g.zombieRound.won, false);
});

test("zombies break a reinforced barricade over time instead of passing through it", () => {
  const g = game();
  g.startZombieRound(2);
  goLive(g);
  Object.assign(g, {
    BAR_TH: .12, CELL: .2, CELL_HP: 50, STEEL_HP: 150, WOODS: ["#8b5e34"], barricadeBuildDuration: 1.35,
    barricades: [], spawnDebris() {}, paintSkinById: () => null,
    qb(list, x0, x1, y0, y1, z0, z1, color) {
      list.push({ pts: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z1], [x0, y1, z1]], color });
    }
  });
  vm.runInNewContext(section("      function barBox(", "      function spawnDebris(") +
    section("      const barById =", "      function aimedBarricade(") +
    section("      function makeBarricade(", "      function resetBarricades()"), g);
  g.colliders = [
    { x0: -.1, x1: .1, z0: -100, z1: -3, y0: 0, y1: 3 },
    { x0: -.1, x1: .1, z0: 3, z1: 100, y0: 0, y1: 3 }
  ];
  const bar = g.makeBarricade({ ax: 0, ta: 2, n: 0, a0: -3, a1: 3, y0: 0, y1: 2.2 });
  bar.steel = true; bar.hp.fill(150); g.rebuildBarricade(bar);
  g.multiplayer.objectives[0].x = 4; g.multiplayer.objectives[0].z = 0;
  Object.assign(g.cam, { x: 30, z: 0 });
  const zombie = g.dummies[0];
  Object.assign(zombie, { x: -1, z: 0, pathAt: 0, nextAttack: 0, type: "tank" });
  g.dummies = [zombie];
  g.zombieRound.pending = [];
  let hits = 0;
  const hit = g.hitBarricade;
  g.hitBarricade = (...args) => { hits++; hit(...args); };
  for (let i = 0; i < 800 && zombie.x <= 0; i++) {
    g.tNow = 15 + i * .1; g.updateZombies(.1);
    if (hits < 3) assert.ok(zombie.x < 0, "zombie crossed an intact reinforced barricade");
  }
  assert.ok(hits >= 3);
  assert.ok(zombie.x > 0, `zombie did not cross the broken barricade: x=${zombie.x}, z=${zombie.z}, hits=${hits}, phase=${g.zombieRound.phase}`);
});

function mapColliders() {
  const context = { GrandCanyon, Math };
  vm.runInNewContext(section("      const L = 100,", "      let activeMap =") +
    "\nglobalThis.scenes = { fieldScene, canyonScene, fieldPartitions, canyonPartitions };", context);
  const { fieldScene, canyonScene, fieldPartitions, canyonPartitions } = context.scenes;
  function withPartitions(scene, parts) {
    return scene.colliders.concat(parts.map((part) => {
      const h = .06;
      return part.ax === 0
        ? { x0: part.n - h, x1: part.n + h, z0: part.a0, z1: part.a1, y0: part.y0, y1: part.y1, bar: part }
        : { x0: part.a0, x1: part.a1, z0: part.n - h, z1: part.n + h, y0: part.y0, y1: part.y1, bar: part };
    }));
  }
  return {
    field: withPartitions(fieldScene, fieldPartitions),
    canyon: withPartitions(canyonScene, canyonPartitions.concat(GrandCanyon.cover))
  };
}

test("both real map layouts have routes between the zombies objectives and spawns", () => {
  const maps = mapColliders();
  const field = nav.createGrid({ x0: -100, x1: 100, z0: -64, z1: 58 }, maps.field);
  assert.ok(nav.path(field, { x: -27, z: 15 }, { x: 8, z: -5 }).length);
  const canyon = nav.createGrid(GrandCanyon.bounds, maps.canyon);
  assert.ok(nav.path(canyon, GrandCanyon.point(245, 153), GrandCanyon.point(180, 153)).length);
});

test("elevated navigation connects the field to the press box", () => {
  const grid = nav.createElevatedGrid({ x0: -100, x1: 100, z0: -61.05, z1: 55.05 }, mapColliders().field);
  const route = nav.elevatedPath(grid, { x: 0, y: 0, z: 3 }, { x: 0, y: 7.25, z: -55.5 });
  assert.ok(route.length, "no path to the elevated press box");
  assert.ok(route.some((point) => point.y > 6));
});

test("a zombie can navigate the field stairs and attack an elevated bomb", () => {
  const g = game();
  g.Math.random = () => 0;
  g.ZB = 52.05; g.colliders = mapColliders().field;
  Object.assign(g, { R: .35, STEP: .7 });
  vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
  g.startZombieRound(2);
  const bomb = g.multiplayer.objectives[0];
  assert.equal(bomb.site, "press");
  assert.ok(Math.hypot(g.cam.x - bomb.x, g.cam.z - bomb.z) < 8);
  goLive(g);
  Object.assign(g.cam, { x: 90, y: 1.8, z: 0 });
  g.dummies = [g.dummies[0]];
  for (let i = 0; i < 2500 && bomb.health === 100; i++) {
    g.tNow = 15 + i * .05;
    g.updateZombies(.05);
  }
  const zombie = g.dummies[0];
  assert.ok(bomb.health < 100, `zombie did not reach press bomb: ${zombie.x}, ${zombie.y}, ${zombie.z}; path ${JSON.stringify(zombie.path.slice(0, 3))}`);
});

test("bomb attackers spawned near every real site can reach the bomb", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) {
    const sites = map === "field" ? FieldObjectiveSites : GrandCanyon.sites;
    for (const [index, site] of Object.keys(sites).entries()) {
      const g = game();
      g.Math.random = () => (index + .1) / Object.keys(sites).length;
      g.ZB = 52.05; g.colliders = maps[map]; g.isCanyon = () => map === "canyon";
      Object.assign(g, { R: .35, STEP: .7 });
      vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
      g.breakBarricadeCells = () => {};
      g.startZombieRound(2);
      Object.assign(g.cam, { x: -40, y: 1.8, z: 0 });
      goLive(g);
      const bomb = g.multiplayer.objectives[0];
      for (let i = 0; i < 600 && bomb.health === 100; i++) {
        g.tNow = 15 + i * .1; g.updateZombies(.1);
      }
      assert.ok(bomb.health < 100, `${map} ${site} attackers did not reach the bomb`);
    }
  }
});

test("guard spawn positions remain connected to their hostage on real maps", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) {
    const g = game();
    g.ZB = 52.05; g.colliders = maps[map]; g.isCanyon = () => map === "canyon";
    Object.assign(g, { R: .35, STEP: .7 });
    vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
    g.startZombieRound(15);
    const bounds = map === "field" ? { x0: -100, x1: 100, z0: -61.05, z1: 55.05 } : GrandCanyon.bounds;
    const groundGrid = nav.createGrid(bounds, g.colliders);
    const elevatedGrid = map === "field" ? nav.createElevatedGrid(bounds, g.colliders) : null;
    for (const zombie of g.dummies) {
      const hostage = g.multiplayer.objectives[zombie.group];
      const route = zombie.y > 1 || hostage.y > 1
        ? nav.elevatedPath(elevatedGrid, zombie, hostage) : nav.path(groundGrid, zombie, hostage);
      assert.ok(route.length || g.zombieLineClear(zombie, hostage),
        `${map} ${hostage.site} guard at ${zombie.x},${zombie.y},${zombie.z} is disconnected; target ${JSON.stringify(hostage)} blocked ${JSON.stringify(nav.obstruction(hostage.x, hostage.z, g.colliders, hostage.y))}`);
    }
  }
});

test("every bomb attacker has a route to the objective on real maps", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) {
    const sites = map === "field" ? FieldObjectiveSites : GrandCanyon.sites;
    for (const [index, site] of Object.keys(sites).entries()) {
      const g = game();
      g.Math.random = () => (index + .1) / Object.keys(sites).length;
      g.ZB = 52.05; g.colliders = maps[map]; g.isCanyon = () => map === "canyon";
      Object.assign(g, { R: .35, STEP: .7 });
      vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
      g.startZombieRound(2); goLive(g);
      const bomb = g.multiplayer.objectives[0];
      const bounds = map === "field" ? { x0: -100, x1: 100, z0: -61.05, z1: 55.05 } : GrandCanyon.bounds;
      const elevated = bomb.y > 1, grid = elevated ? nav.createElevatedGrid(bounds, g.colliders) : nav.createGrid(bounds, g.colliders);
      for (const zombie of g.dummies) {
        const route = elevated ? nav.elevatedPath(grid, zombie, bomb) : nav.path(grid, zombie, bomb);
        assert.ok(route.length || g.zombieLineClear(zombie, bomb), `${map} ${site} attacker is disconnected`);
      }
    }
  }
});

test("a zombie defending the press box can descend to attack", () => {
  const g = game();
  g.Math.random = () => 0;
  g.ZB = 52.05; g.colliders = mapColliders().field;
  Object.assign(g, { R: .35, STEP: .7 });
  vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
  g.startZombieRound(1);
  g.dummies = [g.dummies[0]];
  Object.assign(g.dummies[0], { x: 0, y: 7.25, z: -55.5, chasing: true });
  Object.assign(g.cam, { x: 0, y: 1.8, z: -45 });
  goLive(g);
  for (let i = 0; i < 3000 && g.zombieRound.health === 100; i++) {
    g.tNow = 15 + i * .05;
    g.updateZombies(.05);
  }
  const zombie = g.dummies[0];
  assert.ok(g.zombieRound.health < 100, `zombie did not descend from press box: ${zombie.x}, ${zombie.y}, ${zombie.z}`);
});

test("guards detect and attack a nearby stationary player on both maps", () => {
  const maps = mapColliders();
  for (const map of ["field", "canyon"]) {
    const g = game();
    g.colliders = maps[map];
    g.isCanyon = () => map === "canyon";
    g.startZombieRound(1);
    const zombie = g.dummies[0];
    Object.assign(g.cam, { x: zombie.x, y: zombie.y + 1.8, z: zombie.z });
    for (let i = 0; i < 2400 && g.zombieRound.health === 100; i++) {
      g.tNow = i * .05;
      g.updateZombies(.05);
    }
    assert.ok(g.zombieRound.health < 100, `${map} zombies never reached the player`);
  }
});

test("zombies never overlap while chasing the player", () => {
  const g = game();
  g.startZombieRound(1);
  goLive(g);
  g.colliders = [];
  Object.assign(g.cam, { x: 0, z: 0 });
  g.dummies.forEach((z, i) => Object.assign(z, { x: 10 + (i % 2) * .1, z: 10 + i * .05, y: 0, path: [], pathAt: 0 }));
  let closest = Infinity;
  for (let i = 0; i < 40; i++) {
    g.tNow = 15 + i * .1; g.updateZombies(.1);
    const live = g.dummies.filter((z) => z.hp > 0);
    if (i >= 5) for (let a = 0; a < live.length; a++) for (let b = a + 1; b < live.length; b++)
      closest = Math.min(closest, Math.hypot(live[a].x - live[b].x, live[a].z - live[b].z));
  }
  assert.ok(closest > .7, `zombies overlapped: ${closest}`);
});

test("light zombies break 4 cells per hit on wood and every 3rd hit on reinforced walls; heavy zombies hit every 5th on reinforced", () => {
  const g = game();
  g.startZombieRound(1);
  goLive(g);
  g.spawnDebris = () => {};
  const mk = (steel) => ({ ax: 0, ta: 2, n: 0, a0: -3, a1: 3, y0: 0, y1: 2.2, cols: 30, rows: 11, cw: .2, ch: .2,
    hp: new Float32Array(330).fill(50), paint: new Array(330).fill(null), steel });
  const broken = (b) => b.hp.filter((v) => v <= 0).length;
  g.rebuildBarricade = () => {};
  Object.assign(g.cam, { x: 5, z: 0 });
  const zombie = g.dummies[0];
  g.dummies = [zombie];
  const run = (type, shield, steel, attacks) => {
    const bar = mk(steel), calls = [];
    g.hitBarricade = (b, p, n, power) => calls.push(power);
    g.colliders = [{ x0: -.1, x1: .1, z0: -3, z1: 3, y0: 0, y1: 2.2, bar }];
    Object.assign(zombie, { type, shield, x: -.2, z: 0, y: 0, path: [{ x: .5, y: 0, z: 0 }], pathAt: 1e9, nextAttack: 0, hp: 100, wallHits: 0 });
    for (let i = 0; i < attacks; i++) { zombie.nextAttack = 0; g.tNow += 1; g.updateZombies(.1); }
    return { broken: broken(bar), calls };
  };
  assert.equal(run("normal", false, false, 1).broken, 4);
  assert.equal(run("crawler", false, false, 2).broken, 8);
  assert.equal(run("normal", false, true, 2).broken, 0);
  assert.equal(run("normal", false, true, 3).broken, 4);
  assert.equal(run("tank", false, false, 1).calls[0], 55);
  assert.equal(run("normal", true, false, 1).calls[0], 1000);
  assert.equal(run("tank", false, true, 4).calls.length, 0);
  assert.equal(run("tank", false, true, 5).calls.length, 1);
  assert.equal(run("normal", true, true, 5).calls.length, 1);
});

test("press box defenders spawn outside the box at the bleacher base or under the stands, with a route to the bomb", () => {
  const maps = mapColliders();
  const g = game();
  Object.assign(g, { BX: 35.5, Z0: 37.65, SX1: 11.4, ZB: 55.05, R: .35, STEP: .7, colliders: maps.field });
  vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
  g.startZombieRound(2);
  Object.assign(g.multiplayer.objectives[0], { site: "press", ...FieldObjectiveSites.press });
  g.zombieRound.pending = g.zombieTypes(10).slice(0, 5);
  g.spawnZombieWave();
  assert.equal(g.dummies.length, 5);
  for (const zombie of g.dummies) {
    assert.ok(zombie.y < .8, "zombie spawned inside the press box");
    assert.ok(zombie.z > -37.65 || (zombie.x > 11.4 && zombie.z < -55.05), `unexpected spawn ${zombie.x}, ${zombie.z}`);
  }
});

test("zombies spawned at the base of the bleachers climb them and vault the press box window to reach the bomb", () => {
  const g = game();
  Object.assign(g, { BX: 35.5, Z0: 37.65, SX1: 11.4, ZB: 52.05, R: .35, STEP: .7, colliders: mapColliders().field });
  vm.runInNewContext(section("      const probe =", "      function moveWithCollision(") + "\nthis.probe = probe;", g);
  g.startZombieRound(2);
  Object.assign(g.multiplayer.objectives[0], { site: "press", ...FieldObjectiveSites.press });
  Object.assign(g.cam, { x: 30, y: 1.8, z: 20 });
  goLive(g);
  const zombie = g.dummies[0];
  Object.assign(zombie, { x: 0, y: 0, z: -36.5, type: "normal", path: [], pathAt: 0 });
  g.dummies = [zombie];
  g.zombieRound.pending = [];
  const bomb = g.multiplayer.objectives[0];
  let peak = 0, maxX = 0;
  for (let i = 0; i < 1500 && bomb.health === 100; i++) {
    g.tNow = 15 + i * .1; g.updateZombies(.1);
    peak = Math.max(peak, zombie.y); maxX = Math.max(maxX, Math.abs(zombie.x));
  }
  assert.ok(peak > 7, "zombie never climbed the bleachers");
  assert.ok(maxX < 12, `zombie walked around the stands (x=${maxX})`);
  assert.ok(bomb.health < 100, "zombie did not reach the bomb");
});

test("press box windows can be fitted from inside, and open rooms are not mistaken for openings", () => {
  const g = { colliders: mapColliders().field };
  vm.runInNewContext(section("      const rayBox =", "      function shieldHitDistance(") +
    section("      const inCollider", "      function barBox(") + "\nthis.inCollider = inCollider; this.fitOpening = fitOpening;", g);
  const aim = (o, target) => {
    const d = target.map((v, i) => v - o[i]), length = Math.hypot(...d), dr = d.map((v) => v / length);
    for (let t = .4; t <= 4.2; t += .04) {
      const p = o.map((v, i) => v + dr[i] * t);
      if (p[1] <= .02 || g.inCollider(p)) return null;
      for (const ax of [2, 0]) { const fit = g.fitOpening(p, ax); if (fit) return fit; }
    }
    return null;
  };
  for (const eyeZ of [-55.2, -54]) {
    const fit = aim([0, 9, eyeZ], [0, 8.9, -52.2]);
    assert.ok(fit && Math.abs(fit.n + 52.2) < .2 && fit.y0 > 8 && fit.y1 < 10, JSON.stringify(fit));
  }
  assert.equal(aim([0, 9, -57], [0, 9, -60]), null);
});
