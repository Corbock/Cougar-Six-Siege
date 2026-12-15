const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const start = html.indexOf("    function connectMultiplayer() {");
const end = html.indexOf("      const socket = multiplayer.socket = new WebSocket(serverUrl);", start);
assert.ok(start >= 0 && end > start);
const connect = html.slice(start, end) + "      return serverUrl;\n    }";

function serverFor(search, location = {}) {
  const statuses = [];
  const context = { URL, URLSearchParams, location: { search, protocol: "https:", host: "game.example", ...location }, multiplayer: {},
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

test("local and forwarded pages connect to their own game server unless overridden", () => {
  const local = { protocol: "http:", hostname: "localhost", host: "localhost:8000" };
  const codespace = { protocol: "https:", hostname: "example-8000.app.github.dev", host: "example-8000.app.github.dev" };
  assert.equal(serverFor("", local).url, "ws://localhost:8000/ws");
  assert.equal(serverFor("", codespace).url, "wss://example-8000.app.github.dev/ws");
  assert.equal(serverFor("?server=wss%3A%2F%2Fexample.com%2Fws", local).url, "wss://example.com/ws");
});