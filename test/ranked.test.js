const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const vm = require("node:vm");
const { spawn } = require("node:child_process");
const WebSocket = require("ws");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, message) {
  const end = Date.now() + 7000;
  while (Date.now() < end) {
    const result = predicate();
    if (result) return result;
    await sleep(20);
  }
  throw new Error(message);
}

test("rank display uses CORBALL divisions, colors and 100-point thresholds", () => {
  const html = fs.readFileSync("index.html", "utf8");
  const start = html.indexOf("    const rankTiers =");
  const end = html.indexOf("    function requestLeaderboard()", start);
  const elements = new Map();
  const document = { querySelector(selector) {
    if (!elements.has(selector)) elements.set(selector, { style: {}, setAttribute(_name, value) { this.label = value; }, getAttribute() { return this.label; } });
    return elements.get(selector);
  } };
  const context = { document };
  vm.runInNewContext(html.slice(start, end), context);
  for (const [points, name, color, progress] of [
    [0, "Bronze I", "#b8733e", "0% TO NEXT"],
    [299, "Bronze III", "#b8733e", "99% TO NEXT"],
    [300, "Silver I", "#aab8c3", "0% TO NEXT"],
    [600, "Gold I", "#e2b63f", "0% TO NEXT"],
    [900, "Diamond I", "#43c4dc", "0% TO NEXT"],
    [1200, "Real I", "#13c100", "0% TO NEXT"],
    [1400, "Real III", "#13c100", "MAX RANK"]
  ]) {
    context.renderRank({ rank_points: points });
    assert.equal(elements.get("#rank-label").textContent, name);
    assert.equal(elements.get("#rank-profile").style.color, color);
    assert.equal(elements.get("#rank-progress").textContent, progress);
  }
});

test("ranked match records player kills and awards a forfeit once", async (t) => {
  const profiles = new Map(), results = [];
  const database = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const data = JSON.parse(body);
      let result;
      if (request.url.endsWith("/canyon_profile")) {
        result = profiles.get(data.p_id) || { name: data.p_name, kills: 0, wins: 0, ranked_wins: 0, rank_points: 0 };
        profiles.set(data.p_id, result);
      } else if (request.url.endsWith("/canyon_match_result")) {
        results.push(data);
        result = [];
      } else result = [];
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    });
  });
  await new Promise((resolve) => database.listen(0, "127.0.0.1", resolve));
  t.after(() => database.close());
  const listener = net.createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const server = spawn(process.execPath, ["server.js"], { env: {
    ...process.env, PORT: String(port), PREP_SECONDS: "0", QUEUE_SECONDS: "1",
    SUPABASE_URL: `http://127.0.0.1:${database.address().port}`, SUPABASE_SERVICE_ROLE_KEY: "test-key"
  } });
  let output = "";
  server.stdout.on("data", (chunk) => { output += chunk; });
  server.stderr.on("data", (chunk) => { output += chunk; });
  t.after(() => server.kill("SIGTERM"));
  await waitFor(() => output.includes("listening"), "Server did not start");
  const sockets = [0, 1].map(() => new WebSocket(`ws://127.0.0.1:${port}/ws`));
  const messages = [[], []];
  t.after(() => sockets.forEach((socket) => socket.terminate()));
  sockets.forEach((socket, i) => socket.on("message", (data) => messages[i].push(JSON.parse(data))));
  await Promise.all(sockets.map((socket) => new Promise((resolve, reject) => {
    socket.once("open", resolve); socket.once("error", reject);
  })));
  const send = (i, message) => sockets[i].send(JSON.stringify(message));
  send(0, { type: "queue", mode: "duel" });
  await waitFor(() => messages[0].some((m) => m.type === "error" && /ranked storage/.test(m.message)), "Unregistered queue was not rejected");
  sockets.forEach((_, i) => send(i, { type: "rank_identify", token: `00000000-0000-0000-0000-00000000000${i}` }));
  await waitFor(() => messages.every((list) => list.some((m) => m.type === "rank_profile")), "Rank profiles not loaded");
  send(0, { type: "leaderboard", metric: "ranked_wins" });
  await waitFor(() => messages[0].some((m) => m.type === "leaderboard" && m.metric === "ranked_wins"), "Leaderboard not returned");
  sockets.forEach((_, i) => send(i, { type: "queue", mode: "duel" }));
  await waitFor(() => messages.every((list) => list.some((m) => m.type === "lobby_update" && m.total === 2)), "Lobby not formed");
  sockets.forEach((_, i) => { send(i, { type: "vote_map", map: "field" }); send(i, { type: "ready" }); });
  await waitFor(() => messages.every((list) => list.some((m) => m.type === "snapshot" && m.phase === "live")), "Match not live");
  const target = messages[1].find((m) => m.type === "welcome").playerId;
  send(0, { type: "state", state: { x: 2, y: 1.8, z: 0, yaw: 0, pitch: 0, activeSlot: "primary" } });
  send(1, { type: "state", state: { x: 2, y: 1.8, z: 10, yaw: Math.PI, pitch: 0, activeSlot: "primary" } });
  const snapshot = await waitFor(() => messages[0].find((m) => m.type === "snapshot" &&
    m.players.find((p) => p.id === target)?.state.z === 10 &&
    m.players.find((p) => p.id !== target)?.state.x === 2), "Positions not synchronized");
  send(0, { type: "shoot", targetId: target, damage: 1, snapshotAt: snapshot.serverTime, direction: { x: 0, y: 0, z: 1 } });
  await waitFor(() => messages[0].find((m) => m.type === "player_damaged" && m.killerId), "Kill not recorded");
  send(1, { type: "leave_match" });
  const result = await waitFor(() => results[0], "Forfeit not saved");
  assert.equal(result.p_players.length, 2);
  assert.equal(result.p_players.find((p) => p.group === result.p_winner).kills, 1);
  assert.equal(result.p_players.find((p) => p.group !== result.p_winner).kills, 0);
  await waitFor(() => messages[0].some((m) => m.type === "rank_result" && m.won), "Winner not notified");
  await sleep(100);
  assert.equal(results.length, 1);
});
