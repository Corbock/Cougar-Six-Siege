const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const crypto = require("node:crypto");
const net = require("node:net");
const { spawn } = require("node:child_process");
const WebSocket = require("ws");

const source = fs.readFileSync("server.js", "utf8");
const section = (start, end) => {
  const first = source.indexOf(start), last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
};

function harness(count = 3) {
  let now = 100000;
  const players = new Map(), rewards = [], messages = [];
  for (let i = 0; i < count; i++) {
    const id = `p${i}`;
    players.set(id, { id, matchId: "match", health: 100, kills: 0, deaths: 0,
      state: { x: 0, y: 1.8, z: 0 }, spawn: { x: 20 + i, y: 1.8, z: 20, yaw: 0 } });
  }
  const context = {
    players, crypto, Date: { now: () => now },
    safeCaptureMs: 2000, safeTimerMs: 60000, superSafeIntervalMs: 300000, superSafeRadius: 8, interactRange: 2.5,
    grandCanyon: require("../grand-canyon"), objectiveSites: require("../objective-sites"),
    playerMaxHealth: () => 100, dropLoot: () => {}, checkRound: () => {},
    sendPlayer: (player, message) => { messages.push({ player: player.id, ...message }); if (message.type === "safe_reward") rewards.push({ player: player.id, ...message }); }
  };
  vm.runInNewContext(`${section("function applyDamage(", "const blastRadius")}
    ${section("function buildObjectives(", "function tickObjectives(")}
    globalThis.api = { applyDamage, buildObjectives, tickSafes, dropCarriedSafes };`, context);
  const match = { id: "match", mode: "capture-safe", map: "field", phase: "live", players: new Set(players.keys()),
    rankedParticipants: [], nextSuperSafeAt: Infinity };
  match.objectives = context.api.buildObjectives(match, [...players.values()]);
  context.api.tickSafes(match, 100000);
  const tick = (time) => { now = time; context.api.tickSafes(match, time); };
  const damage = (attacker, target, amount, time) => { now = time; context.api.applyDamage(match, attacker, target, amount); };
  return { players, match, tick, damage, rewards, messages, api: context.api };
}

test("safes capture after two seconds, drop on death, keep their timer, and reward the last killer", () => {
  const h = harness();
  const [carrier, killer] = [...h.players.values()];
  const safe = h.match.objectives[0];
  assert.equal(h.match.objectives.length, Object.keys(require("../objective-sites")).length);
  carrier.state = { x: safe.x, y: safe.y + 1.8, z: safe.z };
  carrier.interact = safe.id;
  h.tick(100000);
  h.tick(101999);
  assert.equal(safe.carrierId, null);
  h.tick(102000);
  assert.equal(safe.carrierId, carrier.id);
  assert.equal(safe.endsAt, 162000);
  carrier.state.x += 1;
  h.damage(killer, carrier, 100, 103000);
  assert.equal(safe.carrierId, null);
  assert.equal(safe.x, carrier.state.x);
  assert.equal(safe.endsAt, 162000);
  Object.assign(carrier, { medkits: 0, paintCanRemaining: 0, lastHealAt: 107999,
    lastShotAt: 107999, lastFlameShotAt: 107999, lastDroneShotAt: 107999,
    destroyedDrones: new Set([1]), cameraDroneDestroyed: true });
  h.tick(107999);
  assert.equal(carrier.health, 0);
  h.tick(108000);
  assert.equal(carrier.health, 100);
  assert.equal(carrier.medkits, 3);
  assert.equal(carrier.paintCanRemaining, 100);
  assert.equal(carrier.lastHealAt, 0);
  assert.equal(carrier.lastShotAt, 0);
  assert.equal(carrier.lastFlameShotAt, 0);
  assert.equal(carrier.lastDroneShotAt, 0);
  assert.equal(carrier.destroyedDrones.size, 0);
  assert.equal(carrier.cameraDroneDestroyed, false);
  h.damage(killer, carrier, 100, 110999);
  assert.equal(carrier.health, 100);
  h.damage(killer, carrier, 1, 111000);
  assert.equal(carrier.health, 99);
  h.tick(162000);
  assert.deepEqual(h.rewards.map((r) => [r.player, r.count]), [[killer.id, 1]]);
  assert.ok(!h.match.objectives.includes(safe));
});

test("safe respawn refills personal supplies without resetting the shared world", () => {
  const html = fs.readFileSync("index.html", "utf8");
  const slice = (start, end) => html.slice(html.indexOf(start), html.indexOf(end, html.indexOf(start)));
  const weapon = { kind: { mag: 30 }, ammo: 0, reserve: 1, reloadEnd: 5, crowbarUses: 0 };
  const barricades = [{ id: "shared" }], projectiles = [{ id: "projectile" }];
  const context = {
    performance: { now: () => 1000 }, weapons: { rifle: weapon },
    charges: { frag: 0, medkit: 0 }, drone: { uses: 0, cameraDestroyed: true, companions: [1], tags: new Set([1]), active: false },
    cam: {}, spectate: { id: "killer" }, interactState: { id: "safe" },
    selectedOperatorId: "mr-m", defending: () => false, tNow: 50, EYE: 1.8,
    safeRespawnAt: 5, safeImmuneUntil: 0, crouched: true, eyeHeight: 1, lean: 1,
    curSlot: "gadget", mouseDown: true, mouseAim: true, barCount: 0, safeBarCount: 0,
    nextGrenadeRecharge: 0, barricadeActionStart: 2, medkitActionStart: 2, grenadeThrowAction: {},
    barricades, projectiles, cancelDroneDeploy() {}, recallDrone() {}, refreshWeapons() {}, say() {}
  };
  vm.runInNewContext(`${slice("      function refillPlayerSupplies()", "      function resetBarricades()")}
    ${slice("      function safeRespawn(", "      // Breaks the intact cells")}
    safeRespawn({ x: 4, y: 1.8, z: 8, yaw: 0 }, 3000);`, context);
  assert.equal(weapon.ammo, 30);
  assert.equal(weapon.reserve, 120);
  assert.equal(weapon.reloadEnd, 0);
  assert.equal(weapon.crowbarUses, 3);
  assert.equal(context.barCount, 6);
  assert.equal(Object.keys(context.charges).length, 0);
  assert.equal(context.drone.uses, 3);
  assert.equal(context.drone.cameraDestroyed, false);
  assert.equal(context.nextGrenadeRecharge, 65);
  assert.equal(context.safeImmuneUntil, 4000);
  assert.equal(context.barricades, barricades);
  assert.equal(context.projectiles, projectiles);
  assert.equal(barricades.length, 1);
  assert.equal(projectiles.length, 1);
});

test("safes need two players and are capped at one until more than two players are present", () => {
  const sites = Object.keys(require("../objective-sites")).length;
  const count = (n) => harness(n).match.objectives.filter((o) => o.kind === "safe").length;
  assert.deepEqual([0, 1, 2, 3, 5].map(count), [0, 0, 1, sites, sites]);
  const h = harness(3);
  h.players.delete("p2");
  h.match.players.delete("p2");
  h.tick(101000);
  assert.equal(h.match.objectives.length, 1);
  h.players.delete("p1");
  h.match.players.delete("p1");
  h.tick(102000);
  assert.equal(h.match.objectives.length, 0);
});

test("a dropped safe can be recaptured without resetting its timer", () => {
  const h = harness();
  const [first, second] = [...h.players.values()];
  const safe = h.match.objectives[0];
  first.state = { x: safe.x, y: safe.y + 1.8, z: safe.z };
  first.interact = safe.id;
  h.tick(100000); h.tick(102000);
  h.damage(second, first, 100, 103000);
  second.state = { ...first.state };
  second.interact = safe.id;
  h.tick(104000); h.tick(106000);
  assert.equal(safe.carrierId, second.id);
  assert.equal(safe.endsAt, 162000);
  h.tick(162000);
  assert.deepEqual(h.rewards.map((r) => [r.player, r.count]), [[second.id, 1]]);
});

test("capture is interrupted when the player leaves range and a carrier cannot take another safe", () => {
  const h = harness();
  const player = h.players.get("p0");
  const [first, second] = h.match.objectives;
  player.state = { x: first.x, y: first.y + 1.8, z: first.z };
  player.interact = first.id;
  h.tick(100000);
  player.state.x += 3;
  h.tick(101000);
  player.state.x -= 3;
  h.tick(102000);
  h.tick(103999);
  assert.equal(first.carrierId, null);
  h.tick(104000);
  assert.equal(first.carrierId, player.id);
  player.state = { x: second.x, y: second.y + 1.8, z: second.z };
  player.interact = second.id;
  h.tick(105000); h.tick(108000);
  assert.equal(second.carrierId, null);
});

test("super safe spawns every five minutes and splits rewards only among living players in its radius", () => {
  for (const [count, expected] of [[0, []], [1, [4]], [2, [2, 2]], [3, [1, 1, 2]], [4, [1, 1, 1, 1]], [5, [1, 1, 1, 1, 1]]]) {
    const h = harness(count + 2);
    const members = [...h.players.values()];
    members[count].state.x = 9;
    members[count + 1].health = 0;
    h.match.nextSuperSafeAt = 400000;
    h.tick(399999);
    assert.ok(!h.match.objectives.some((o) => o.kind === "super-safe"));
    h.tick(400000);
    const safe = h.match.objectives.find((o) => o.kind === "super-safe");
    assert.equal(safe.endsAt, 460000);
    h.tick(459999);
    assert.equal(h.rewards.length, 0);
    h.tick(460000);
    assert.deepEqual(h.rewards.map((r) => r.count).sort((a, b) => a - b), expected);
    assert.ok(!h.match.objectives.includes(safe));
    assert.equal(h.match.nextSuperSafeAt, 700000);
  }
});

test("safe pack rewards are saved once even when a reward message is repeated", () => {
  const html = fs.readFileSync("index.html", "utf8");
  const start = html.indexOf("    function awardSafeReward(");
  const end = html.indexOf("    packOpenButton.addEventListener", start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.runInNewContext(`
    let packs = 0, packStatusText = "", saves = 0;
    const rewardedMatches = new Set();
    const saveArmory = () => { saves++; return true; };
    const renderArmory = () => {}, showToast = () => {};
    ${html.slice(start, end)}
    globalThis.award = awardSafeReward;
    globalThis.state = () => ({ packs, saves });
  `, context);
  context.award({ rewardId: "one", count: 4 });
  context.award({ rewardId: "one", count: 4 });
  context.award({ rewardId: "two", count: 1 });
  assert.deepEqual({ ...context.state() }, { packs: 5, saves: 2 });
});

test("main menu lists live map counts and joins the selected game", () => {
  const html = fs.readFileSync("index.html", "utf8");
  const start = html.indexOf("    function renderSafeGames() {");
  const end = html.indexOf("    function renderSelect()", start);
  assert.ok(start >= 0 && end > start);
  const panel = {}, box = { children: [], replaceChildren() { this.children = []; }, append(button) { this.children.push(button); } };
  const sent = [];
  const context = {
    activeSection: "PLAY",
    catalogs: { PLAY: { maps: [{ id: "field", name: "The Field" }, { id: "harbor", name: "The Grand Canyon" }],
      modes: [{ id: "capture-safe" }] } },
    selection: { PLAY: {} },
    multiplayer: { connected: true, safeGames: [{ map: "field", players: 2, capacity: 10 }, { map: "harbor", players: 10, capacity: 10 }],
      socket: { send: (data) => sent.push(JSON.parse(data)) } },
    renderSelect: () => {},
    document: {
      querySelector: (selector) => selector === "#safe-games" ? panel : box,
      createElement: () => ({ children: [], append(...children) { this.children.push(...children); },
        addEventListener(_type, callback) { this.click = callback; } })
    }
  };
  vm.runInNewContext(`${html.slice(start, end)}\nglobalThis.render = renderSafeGames;`, context);
  context.render();
  assert.equal(panel.hidden, false);
  assert.equal(box.children[0].children[1].textContent, "2 / 10 PLAYERS · JOIN");
  assert.equal(box.children[1].disabled, true);
  assert.equal(box.children[1].children[1].textContent, "10 / 10 PLAYERS · FULL");
  box.children[0].click();
  assert.deepEqual(sent, [{ type: "join_safe_game", map: "field" }]);
  assert.equal(context.selection.PLAY.mode.id, "capture-safe");
  context.activeSection = "TRAINING";
  context.render();
  assert.equal(panel.hidden, true);
});

test("joining a continuous FFA lets players from the same spawn side kill", { timeout: 15000 }, async (t) => {
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  const server = spawn(process.execPath, ["server.js"], { env: { ...process.env, PORT: String(port), QUEUE_SECONDS: "30",
    SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "test" }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  t.after(() => server.kill("SIGTERM"));
  const wait = async (predicate, message, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const result = predicate();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`${message}: ${output}`);
  };
  await wait(() => output.includes("listening"), "Server did not start");
  const sockets = Array.from({ length: 3 }, () => new WebSocket(`ws://127.0.0.1:${port}/ws`));
  const messages = sockets.map(() => []);
  t.after(() => sockets.forEach((socket) => socket.terminate()));
  sockets.forEach((socket, i) => socket.on("message", (data) => messages[i].push(JSON.parse(data))));
  await Promise.all(sockets.map((socket) => new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); })));
  const send = (i, message) => sockets[i].send(JSON.stringify(message));
  send(0, { type: "queue", mode: "defuse" });
  await wait(() => messages[0].some((m) => m.type === "error" && /ranked storage/.test(m.message)), "Ranked queue was not gated");
  sockets.forEach((_, i) => send(i, { type: "join_safe_game", map: "field" }));
  await wait(() => messages.every((list) => list.some((m) => m.type === "match_found")), "Match did not start");
  const found = messages.map((list) => list.find((m) => m.type === "match_found"));
  assert.ok(found.every((m) => m.phase === "live" && m.objectives.length === 0));
  assert.equal(new Set(found.map((m) => m.team)).size, 3);
  const carrierIndex = found.findIndex((entry, i) => found.some((other, j) => i !== j && Math.sign(other.spawn.z) === Math.sign(entry.spawn.z)));
  const killerIndex = found.findIndex((entry, i) => i !== carrierIndex && Math.sign(entry.spawn.z) === Math.sign(found[carrierIndex].spawn.z));
  send(killerIndex, { type: "select_operator", operatorId: "ms-a" });
  await wait(() => messages[killerIndex].some((m) => m.type === "snapshot" && m.players.some((p) => p.id === found[killerIndex].team && p.operatorId === "ms-a")), "Live operator change was rejected");
  const safe = (await wait(() => messages[0].find((m) => m.type === "snapshot" && m.objectives.some((o) => o.kind === "safe")), "Safes did not spawn")).objectives.find((o) => o.kind === "safe");
  const place = (i, x, y, z) => send(i, { type: "state", state: { x, y, z, yaw: 0, pitch: 0, activeSlot: "primary" } });
  place(carrierIndex, safe.x, safe.y + 1.8, safe.z);
  place(killerIndex, safe.x, safe.y + 1.8, safe.z - 5);
  await new Promise((resolve) => setTimeout(resolve, 150));
  send(carrierIndex, { type: "interact", id: safe.id, holding: true });
  await wait(() => messages[carrierIndex].some((m) => m.type === "snapshot" && m.objectives.find((o) => o.id === safe.id)?.carrierId === found[carrierIndex].team), "Safe not captured", 4000);
  send(killerIndex, { type: "shoot", targetId: found[carrierIndex].team, damage: 55, direction: { x: 0, y: 0, z: 1 } });
  const death = await wait(() => messages[carrierIndex].find((m) => m.type === "player_damaged" && m.playerId === found[carrierIndex].team && m.health === 0), "Same-side player not killed");
  assert.equal(death.killerId, found[killerIndex].team);
  send(carrierIndex, { type: "select_operator", operatorId: "custom", loadout: { primary: "cougar-blade" } });
  const deadChange = await wait(() => messages[carrierIndex].find((m) => m.type === "snapshot" && m.players.some((p) => p.id === found[carrierIndex].team && p.operatorId === "custom")), "Dead operator change was rejected");
  assert.equal(deadChange.players.find((p) => p.id === found[carrierIndex].team).health, 0);
  const dropped = await wait(() => messages[carrierIndex].find((m) => m.type === "snapshot" && m.objectives.some((o) => o.id === safe.id && o.timerMs > 0 && !o.carrierId)), "Safe did not drop");
  assert.ok(dropped.objectives.find((o) => o.id === safe.id).timerMs > 50000);
  send(killerIndex, { type: "sync_safe_drops" });
  const syncedDrops = await wait(() => messages[killerIndex].find((m) => m.type === "safe_drops"), "Existing loot was not synchronized");
  assert.ok(syncedDrops.drops.some((drop) => drop.kind === "ammo"));
  const respawn = await wait(() => messages[carrierIndex].find((m) => m.type === "safe_respawn"), "Player did not respawn", 6500);
  assert.equal(respawn.immunityMs, 3000);
  assert.equal(respawn.health, 300);
  place(killerIndex, respawn.spawn.x, respawn.spawn.y, respawn.spawn.z - 5);
  await new Promise((resolve) => setTimeout(resolve, 150));
  send(killerIndex, { type: "shoot", targetId: found[carrierIndex].team, damage: 55, direction: { x: 0, y: 0, z: 1 } });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const latest = messages[carrierIndex].filter((m) => m.type === "snapshot").at(-1);
  assert.equal(latest.players.find((p) => p.id === found[carrierIndex].team).health, 300);
  assert.ok(!messages[carrierIndex].some((m) => m.type === "round_end"));
});

test("live games share ongoing matches, report counts, reject unavailable maps and enforce capacity", { timeout: 15000 }, async (t) => {
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  const server = spawn(process.execPath, ["server.js"], { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  t.after(() => server.kill("SIGTERM"));
  const wait = async (predicate, message, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const result = predicate();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`${message}: ${output}`);
  };
  await wait(() => output.includes("listening"), "Server did not start");
  const sockets = Array.from({ length: 12 }, () => new WebSocket(`ws://127.0.0.1:${port}/ws`));
  const messages = sockets.map(() => []);
  t.after(() => sockets.forEach((socket) => socket.terminate()));
  sockets.forEach((socket, i) => socket.on("message", (data) => messages[i].push(JSON.parse(data))));
  await Promise.all(sockets.map((socket) => new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); })));
  const send = (i, message) => sockets[i].send(JSON.stringify(message));
  const latestGames = () => messages[11].filter((m) => m.type === "safe_games").at(-1)?.games;
  await wait(() => latestGames()?.length === 2, "Games not listed");
  assert.deepEqual(latestGames().map(({ map, players, capacity }) => [map, players, capacity]),
    [["field", 0, 10], ["harbor", 0, 10]]);
  send(11, { type: "join_safe_game", map: "foundry" });
  await wait(() => messages[11].some((m) => m.type === "error" && /available/.test(m.message)), "Unavailable map was accepted");
  send(0, { type: "join_safe_game", map: "field" });
  const first = await wait(() => messages[0].find((m) => m.type === "match_found"), "First player did not join");
  send(1, { type: "join_safe_game", map: "field" });
  const safe = (await wait(() => messages[0].find((m) => m.type === "snapshot" && m.objectives.some((o) => o.kind === "safe")), "Safe did not spawn for two players")).objectives.find((o) => o.kind === "safe");
  send(0, { type: "state", state: { x: safe.x, y: safe.y + 1.8, z: safe.z, yaw: 0, pitch: 0, activeSlot: "primary" } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  send(0, { type: "interact", id: safe.id, holding: true });
  await wait(() => messages[0].some((m) => m.type === "snapshot" && m.objectives.some((o) => o.id === safe.id && o.carrierId === first.team)), "First player did not capture safe", 4000);
  const second = await wait(() => messages[1].find((m) => m.type === "match_found"), "Late player did not join");
  assert.equal(second.matchId, first.matchId);
  send(1, { type: "sync_safe_drops" });
  const view = await wait(() => messages[1].filter((m) => m.type === "snapshot").at(-1)?.objectives.find((o) => o.id === safe.id && o.carrierId === first.team), "Late player did not see the carried safe");
  assert.ok(view.timerMs > 0 && view.timerMs <= 60000);
  send(2, { type: "join_safe_game", map: "harbor" });
  const otherMap = await wait(() => messages[2].find((m) => m.type === "match_found"), "Other map did not start");
  assert.notEqual(otherMap.matchId, first.matchId);
  assert.equal(otherMap.map, "harbor");
  for (let i = 3; i <= 10; i++) send(i, { type: "join_safe_game", map: "field" });
  await wait(() => latestGames()?.find((g) => g.map === "field").players === 10, "Count did not reach capacity");
  assert.equal(latestGames().find((g) => g.map === "harbor").players, 1);
  send(11, { type: "join_safe_game", map: "field" });
  await wait(() => messages[11].some((m) => m.type === "error" && /full/.test(m.message)), "Full game accepted another player");
  send(10, { type: "leave_match" });
  await wait(() => latestGames()?.find((g) => g.map === "field").players === 9, "Departure did not update count");
  send(10, { type: "create_party" });
  const party = await wait(() => messages[10].find((m) => m.type === "party_update" && m.code), "Party not created");
  send(11, { type: "join_party", code: party.code });
  await wait(() => messages[10].some((m) => m.type === "party_update" && m.members.length === 2), "Party did not form");
  send(10, { type: "join_safe_game", map: "field" });
  await wait(() => messages[10].some((m) => m.type === "error" && /full/.test(m.message)), "Party entered without enough space");
  assert.equal(latestGames().find((g) => g.map === "field").players, 9);
  send(3, { type: "leave_match" });
  await wait(() => latestGames()?.find((g) => g.map === "field").players === 8, "Second departure did not update count");
  send(10, { type: "join_safe_game", map: "field" });
  const replacement = await wait(() => messages[11].find((m) => m.type === "match_found"), "Vacated slot was not joinable");
  assert.equal(replacement.matchId, first.matchId);
  const leader = await wait(() => messages[10].filter((m) => m.type === "match_found")[1], "Party leader did not join");
  assert.equal(leader.matchId, first.matchId);
});
