const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("    function connectMultiplayer() {");
const end = html.indexOf("      const socket = multiplayer.socket = new WebSocket(serverUrl);", start);
assert.ok(start >= 0 && end > start);
const connect = html.slice(start, end) + "      return serverUrl;\n    }";

function serverFor(search) {
  const statuses = [];
  const context = { URL, URLSearchParams, location: { search }, multiplayer: {},
    WebSocket: { OPEN: 1, CONNECTING: 0 }, lobbyStatus: (...args) => statuses.push(args) };
  vm.runInNewContext(connect, context);
  return { url: context.connectMultiplayer(), statuses };
}

test("matchmaking defaults to Render and permits a WebSocket server override", () => {
  assert.equal(serverFor("").url, "wss://c6-siege-online.onrender.com/ws");
  assert.equal(serverFor("?server=ws%3A%2F%2Flocalhost%3A8000%2Fws").url, "ws://localhost:8000/ws");
  const invalid = serverFor("?server=https%3A%2F%2Fexample.com");
  assert.equal(invalid.url, undefined);
  assert.match(invalid.statuses[0][0], /Invalid matchmaking server URL/);
});