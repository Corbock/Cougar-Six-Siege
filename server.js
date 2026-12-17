const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { WebSocketServer, WebSocket } = require("ws");
const grandCanyon = require("./grand-canyon");
const objectiveSites = require("./objective-sites");
const ranked = require("./ranked");

const root = __dirname;
const port = Number(process.env.PORT || 8000);
const players = new Map();
const parties = new Map();
const lobbies = new Map();
const multiplayerMaps = ["field", "harbor", "foundry"];
const playlistMaps = Object.fromEntries(["standard", "ranked", "defuse", "rescue", "duel", "capture-safe"].map((mode) => [mode, multiplayerMaps]));
playlistMaps["capture-safe"] = ["field", "harbor"];
const quickMatchPlaylists = ["standard", "defuse", "rescue", "duel"];
const queueSeconds = Number(process.env.QUEUE_SECONDS || 60);
const fullLobbySeconds = 15;
const prepSeconds = Number(process.env.PREP_SECONDS || 10);
const objectiveModes = new Set(["defuse", "rescue"]);
const objectivePrepSeconds = Number(process.env.OBJECTIVE_PREP_SECONDS || 30);
const roundLiveMs = Number(process.env.ROUND_SECONDS || 180) * 1000;
const plantMs = 5000, removeMs = 5000, defuseMs = 25000, freeMs = 3000, followLagMs = 1200;
const interactRange = 2.5;
const safeCaptureMs = 2000, safeTimerMs = 60000, superSafeIntervalMs = 300000, superSafeRadius = 8;
const roundEndSeconds = 6;
const matchOverSeconds = 8;
const roundsToWin = 2;
const operatorIds = new Set(["mr-m", "mr-l", "ms-c", "ms-a", "hallway-monitor", "skanska", "pyromaniac", "custom"]);
const operatorKits = {
  "mr-m": { primary: "vector", secondary: "p45", breaching: "sledgehammer", gadget: "drone", equipment: "flash" },
  "mr-l": { primary: "hammer", secondary: "rattler", breaching: "sledgehammer", gadget: "medkit", equipment: "smoke" },
  "ms-c": { primary: "mk18", secondary: "p45", breaching: "sledgehammer", gadget: "shield", equipment: "frag" },
  "ms-a": { primary: "vector", secondary: "rattler", breaching: "sledgehammer", gadget: "medkit", equipment: "flash" },
  "hallway-monitor": { primary: "longwatch", secondary: "magnum", breaching: "sledgehammer", gadget: "camera-drone", equipment: "smoke" },
  "skanska": { primary: "hammer", secondary: "p45", breaching: "sledgehammer", gadget: "steel-bars", equipment: "claymore" },
  pyromaniac: { primary: "f451", secondary: "p45", breaching: "sledgehammer", gadget: "paint-can", equipment: "molotov" }
};
const customItems = {
  primary: ["mk18", "mk19", "burst3", "vector", "horn-chopper-2000", "hammer", "slug-v", "double-pump", "longwatch", "cmr", "loudwatch", "cougar-blade"],
  secondary: ["p45", "dualies", "rattler", "magnum", "blunder-b", "cougar-blade"],
  gadget: ["shield", "drone", "camera-drone", "steel-bars", "medkit", "cougar-blade"],
  equipment: ["frag", "blast", "flash", "smoke", "toxic", "claymore", "cougar-blade"],
  breaching: ["sledgehammer", "crowbar", "lunchbox", "karambit", "pencil-2", "cougar-blade"]
};
const weaponFamilies = {
  mk18: "Assault Rifle", mk19: "Assault Rifle", burst3: "Assault Rifle",
  vector: "SMG", rattler: "SMG", "horn-chopper-2000": "SMG",
  hammer: "Shotgun", "slug-v": "Shotgun", "double-pump": "Shotgun", "blunder-b": "Shotgun",
  longwatch: "Rifle", cmr: "Rifle", loudwatch: "Rifle",
  p45: "Pistol", dualies: "Pistol", magnum: "Pistol",
  f451: "Flamethrower",
  sledgehammer: "Blunt Melee", crowbar: "Blunt Melee", lunchbox: "Blunt Melee",
  karambit: "Knife", "pencil-2": "Knife", "cougar-blade": "Knife",
  frag: "Hand Grenade", blast: "Hand Grenade", smoke: "Gas Grenade", toxic: "Gas Grenade"
};
const playerLoadout = (player) => player.operatorId === "custom" ? player.customLoadout :
  player.operatorLoadout || operatorKits[player.operatorId];
const playerMaxHealth = (player) => Object.values(playerLoadout(player) || {}).includes("cougar-blade") ? 300 : 100;
const paintColors = ["#f6df35", "#f04c9b", "#32a6ef", "#70df45", "#f78a30", "#a765e9", "#d6dad2"];
const rankPaintColors = ["#c47c4c", "#c3d0d5", "#efc94e", "#83e3f2", "#35dc56"];
const rankHats = ["rank-bronze", "rank-silver", "rank-gold", "rank-diamond", "rank-real"];
const weaponSkins = new Set(["none", "night-digital", "tiger-stripe", "circuit", "ember",
  "copperhead", "cold-front", "afterimage", "verdant-circuit", "night-watch"]);
const weaponKeychains = new Set(["none", "cougar-tag", "lucky-star", "lucky-dice", "mini-drone", "rank-emblem"]);
const rankRewardAllowed = (player, tier) => Boolean(player.rankId) && tier >= 0 && tier < 5 && (player.highestRankPoints || 0) >= tier * 300;
const paintAllowed = (color, player) => paintColors.includes(color) || rankRewardAllowed(player, rankPaintColors.indexOf(color));
const validPaint = (color, player) => paintAllowed(color, player) ? color : paintColors[0];
const validFinish = (finish, player) => Number.isInteger(finish) && finish >= 0 && (finish < 6 || rankRewardAllowed(player, finish - 6)) ? finish : 0;
const updatePlayerRank = (player, profile) => {
  player.rankPoints = Math.max(0, Math.min(1499, Number(profile.rank_points) || 0));
  player.highestRankPoints = Math.max(player.rankPoints, Number(profile.highest_rank_points) || 0);
};
const spawnXs = [-17.6, -5.9, 5.9, 17.6, 29.3];
const spawnZ = 50.5;
const barrierClampZ = 0.7;
const matches = new Map();
const safeMaps = ["field", "harbor"];
const safeMatches = new Map();
const safeCapacity = 10;
const mimeTypes = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendPlayer(player, message) {
  if (player) send(player.socket, message);
}

function broadcastParty(party) {
  const members = [...party.members].map((id) => players.get(id)).filter(Boolean);
  const message = { type: "party_update", code: party.code, leader: party.leader, members: members.map(({ id, name }) => ({ id, name })) };
  members.forEach((member) => sendPlayer(member, message));
}

function broadcastOnline() {
  const message = { type: "online", count: players.size };
  players.forEach((player) => sendPlayer(player, message));
}

function broadcastSafeGames() {
  const games = safeMaps.map((map) => ({ map, players: safeMatches.get(map)?.players.size || 0, capacity: safeCapacity }));
  players.forEach((player) => sendPlayer(player, { type: "safe_games", games }));
}

function notifyQueue(unit, status, extra = {}) {
  unit.members.forEach((id) => sendPlayer(players.get(id), { type: "queue_status", mode: unit.mode, status, ...extra }));
}

function teamSize(mode) {
  return mode === "duel" ? 1 : 5;
}

function assignTeams(units, target) {
  const teams = [[], []];
  const sizes = [0, 0];
  for (const unit of [...units].sort((a, b) => b.members.length - a.members.length)) {
    const side = sizes[0] <= sizes[1] ? 0 : 1;
    if (sizes[side] + unit.members.length > target) return null;
    teams[side].push(unit);
    sizes[side] += unit.members.length;
  }
  return teams;
}

function lobbySize(lobby) {
  return lobby.units.reduce((total, unit) => total + unit.members.length, 0);
}

function lobbyMembers(lobby) {
  return lobby.units.flatMap((unit) => unit.members).map((id) => players.get(id)).filter(Boolean);
}

function findLobby(mode, size) {
  const candidate = { members: new Array(size) };
  let best = null;
  for (const lobby of lobbies.values()) {
    if (lobby.mode !== mode || !assignTeams([...lobby.units, candidate], teamSize(mode))) continue;
    if (!best || lobbySize(lobby) > lobbySize(best)) best = lobby;
  }
  return best;
}

function scheduleLobby(lobby) {
  clearTimeout(lobby.timer);
  lobby.timer = null;
  if (lobby.units.length < 2) {
    lobby.deadline = lobby.baseDeadline = lobby.fullDeadline = null;
    return;
  }
  const now = Date.now();
  lobby.baseDeadline ??= now + queueSeconds * 1000;
  if (!lobby.fullDeadline && lobbySize(lobby) >= teamSize(lobby.mode) * 2) lobby.fullDeadline = now + fullLobbySeconds * 1000;
  lobby.deadline = Math.min(lobby.baseDeadline, lobby.fullDeadline ?? Infinity);
  lobby.timer = setTimeout(() => startLobby(lobby), Math.max(0, lobby.deadline - now));
}

function broadcastLobby(lobby) {
  const tally = Object.fromEntries(lobby.options.map((map) => [map, 0]));
  lobby.ballots.forEach((map) => { tally[map]++; });
  const members = lobbyMembers(lobby);
  const startsInMs = lobby.deadline ? Math.max(0, lobby.deadline - Date.now()) : null;
  members.forEach((member) => sendPlayer(member, {
    type: "lobby_update",
    mode: lobby.mode,
    options: lobby.options,
    tally,
    voted: lobby.ballots.size,
    total: members.length,
    capacity: teamSize(lobby.mode) * 2,
    startsInMs,
    fastStart: Boolean(lobby.fullDeadline),
    myVote: lobby.ballots.get(member.id) || null,
    ready: lobby.ready.size,
    myReady: lobby.ready.has(member.id)
  }));
}

function enqueueUnit(unit) {
  let lobby = findLobby(unit.mode, unit.members.length);
  if (!lobby) {
    lobby = { id: crypto.randomUUID(), mode: unit.mode, units: [], ballots: new Map(), ready: new Set(), options: playlistMaps[unit.mode], timer: null, deadline: null, baseDeadline: null, fullDeadline: null };
    lobbies.set(lobby.id, lobby);
  }
  lobby.units.push(unit);
  unit.members.forEach((id) => {
    const member = players.get(id);
    member.queuedMode = unit.mode;
    member.lobbyId = lobby.id;
  });
  notifyQueue(unit, "searching", { partySize: unit.members.length });
  scheduleLobby(lobby);
  broadcastLobby(lobby);
}

function removeFromQueue(player) {
  const lobby = lobbies.get(player.lobbyId);
  player.lobbyId = null;
  if (!lobby) {
    player.queuedMode = null;
    return;
  }
  const unit = lobby.units.find((entry) => entry.members.includes(player.id));
  if (!unit) return;
  lobby.units = lobby.units.filter((entry) => entry !== unit);
  unit.members.forEach((id) => {
    lobby.ballots.delete(id);
    lobby.ready.delete(id);
    const member = players.get(id);
    if (member) {
      member.queuedMode = null;
      member.lobbyId = null;
    }
  });
  notifyQueue(unit, "cancelled");
  if (!lobby.units.length) {
    clearTimeout(lobby.timer);
    lobbies.delete(lobby.id);
    return;
  }
  scheduleLobby(lobby);
  if (!checkAllReady(lobby)) broadcastLobby(lobby);
}

function checkAllReady(lobby) {
  const members = lobbyMembers(lobby);
  if (lobby.units.length < 2 || !members.length || !members.every((member) => lobby.ready.has(member.id))) return false;
  startLobby(lobby);
  return !lobbies.has(lobby.id);
}

function detachParty(player) {
  if (!player.partyCode) return;
  const party = parties.get(player.partyCode);
  player.partyCode = null;
  if (!party) return;
  party.members.delete(player.id);
  if (!party.members.size) {
    parties.delete(party.code);
    return;
  }
  if (party.leader === player.id) party.leader = party.members.values().next().value;
  broadcastParty(party);
}

function spawnPoint(team, index, map) {
  if (map === "harbor") return { ...grandCanyon.spawns[team][index % grandCanyon.spawns[team].length] };
  return { x: spawnXs[index % spawnXs.length], y: 1.8, z: team === 1 ? -spawnZ : spawnZ, yaw: team === 1 ? 0 : Math.PI };
}

// Wins are tracked per original team ("group"); clients see them by the side each group currently plays.
function sideWins(match) {
  const first = match.swapped ? 2 : 1;
  return { 1: match.wins[first], 2: match.wins[3 - first] };
}

function publicObjectives(match, now = Date.now()) {
  return match.objectives.map((o) => o.kind === "safe" || o.kind === "super-safe"
    ? { id: o.id, kind: o.kind, site: o.site, x: o.x, y: o.y, z: o.z, carrierId: o.carrierId,
      actor: o.actor, progress: o.progress, timerMs: o.endsAt ? Math.max(0, o.endsAt - now) : null, radius: o.radius }
    : o.kind === "bomb"
    ? { id: o.id, kind: o.kind, site: o.site, x: o.x, y: o.y, z: o.z, armed: o.armed, defuseMs: o.armed ? Math.max(0, defuseMs - (now - o.armedAt)) : defuseMs, actor: o.actor, progress: o.progress }
    : { id: o.id, kind: o.kind, site: o.site, x: o.x, y: o.y, z: o.z, alive: o.alive, health: o.health, released: o.released, followerId: o.followerId, actor: o.actor, progress: o.progress });
}

function matchInfo(match) {
  const now = Date.now();
  return {
    matchId: match.id,
    mode: match.mode,
    map: match.map,
    round: match.round,
    phase: match.phase,
    phaseMs: Math.max(0, match.phaseEnd - now),
    roundMs: match.phase === "live" && Number.isFinite(match.liveEnd) ? Math.max(0, match.liveEnd - now) : 0,
    wins: sideWins(match),
    objectives: publicObjectives(match, now),
    roundsToWin
  };
}

let dropCounter = 0;
const extraDrops = ["grenade", "medkit", "wood", "metal"];

function dropLoot(match, victim) {
  const state = victim.state || victim.spawn;
  if (!state) return;
  const floor = Math.max(0, state.y - (state.crouched ? 1.05 : 1.8));
  const kinds = ["ammo"];
  if (Math.random() < .3) kinds.push(extraDrops[Math.floor(Math.random() * extraDrops.length)]);
  kinds.forEach((kind, index) => {
    const drop = { id: `d${++dropCounter}`, kind, x: state.x + (index ? .7 : 0), y: floor, z: state.z + (index ? .4 : 0) };
    match.drops.set(drop.id, drop);
    for (const id of match.players) sendPlayer(players.get(id), { type: "drop", ...drop });
  });
}

function applyDamage(match, attacker, target, amount) {
  if (match.phase !== "live" || target.health <= 0 || (target.immuneUntil || 0) > Date.now()) return;
  target.health = Math.max(0, target.health - amount);
  if (target.health === 0) {
    target.burning = null;
    target.flamethrowerExposure = null;
    attacker.kills++;
    const participant = match.rankedParticipants.find((entry) => entry.player === attacker);
    if (participant) participant.kills++;
    target.deaths++;
    dropLoot(match, target);
    if (match.mode === "capture-safe") {
      target.respawnAt = Date.now() + 5000;
      target.interact = null;
      dropCarriedSafes(match, target, attacker.id);
    }
  }
  const event = { type: "player_damaged", playerId: target.id, health: target.health, killerId: target.health === 0 ? attacker.id : null, killerKills: attacker.kills, deaths: target.deaths };
  for (const id of match.players) sendPlayer(players.get(id), event);
  checkRound(match);
}

const blastRadius = { frag: 6, blast: 9, claymore: 5 };
const flamethrowerDamage = 7;
const flamethrowerRange = 10;
const fireTickDamage = 5;
const fireTickInterval = 250;
const fireDuration = 3500;
const fireZoneDuration = 5000;
const paintConnectDistance = .95;
const fireImmune = (player) => player.operatorId === "pyromaniac";
function ignitePlayer(match, attacker, target, now) {
  if (fireImmune(target) || target.health <= 0 || (target.immuneUntil || 0) > now) return;
  if (target.burning?.until > now) return;
  target.burning = { attackerId: attacker.id, until: now + fireDuration, nextTickAt: now + fireTickInterval };
  for (const id of match.players) sendPlayer(players.get(id), { type: "player_burning", playerId: target.id, burning: true });
}

function paintSpillPoints(spill) {
  return Array.isArray(spill.points) && spill.points.length ? spill.points : [spill];
}

function paintSpillsTouch(a, b) {
  for (const point of paintSpillPoints(a)) for (const other of paintSpillPoints(b)) {
    if (Math.abs(point.y - other.y) <= .45 &&
        Math.hypot(point.x - other.x, point.z - other.z) <= paintConnectDistance) return true;
  }
  return false;
}

function paintPathDistance(x, z, points) {
  if (!points?.length) return Infinity;
  let distance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    distance = Math.min(distance, Math.hypot(x - point.x, z - point.z));
    if (i === 0) continue;
    const previous = points[i - 1], dx = point.x - previous.x, dz = point.z - previous.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq ? Math.max(0, Math.min(1, ((x - previous.x) * dx + (z - previous.z) * dz) / lengthSq)) : 0;
    distance = Math.min(distance, Math.hypot(x - previous.x - dx * t, z - previous.z - dz * t));
  }
  return distance;
}

function ignitePaintSpill(match, spill, attacker, now) {
  if (spill.burningUntil > now) return;
  match.fireZones ||= new Map();
  const pending = [spill], connected = new Set([spill]), ignited = [];
  while (pending.length) {
    const current = pending.pop();
    if (current.burningUntil <= now) ignited.push(current);
    for (const candidate of match.paintPuddles?.values() || []) {
      if (connected.has(candidate) || candidate.expiresAt <= now || !paintSpillsTouch(current, candidate)) continue;
      connected.add(candidate);
      pending.push(candidate);
    }
  }
  for (const current of ignited) {
    current.burningUntil = now + fireZoneDuration;
    match.fireZones.set(`paint:${current.id}`, { ownerId: attacker.id, x: current.x, z: current.z,
      points: paintSpillPoints(current).map(({ x, z }) => ({ x, z })), radius: 2.4,
      expiresAt: current.burningUntil, nextTickAt: now + fireTickInterval });
    relayToMatch(match, attacker, { type: "paint_ignited", id: current.id, x: current.x, y: current.y, z: current.z, duration: fireZoneDuration });
  }
}

function tickFireEffects(match, now) {
  for (const id of match.players) {
    const target = players.get(id), burning = target?.burning;
    if (!burning || target.health <= 0 || fireImmune(target)) {
      if (burning && fireImmune(target)) target.burning = null;
      continue;
    }
    if (now >= burning.until && now < burning.nextTickAt) {
      target.burning = null;
      for (const playerId of match.players) sendPlayer(players.get(playerId), { type: "player_burning", playerId: target.id, burning: false });
      continue;
    }
    if (now < burning.nextTickAt) continue;
    burning.nextTickAt += fireTickInterval;
    const attacker = players.get(burning.attackerId);
    if (attacker?.matchId === match.id) applyDamage(match, attacker, target, fireTickDamage);
    if (now >= burning.until) {
      target.burning = null;
      for (const playerId of match.players) sendPlayer(players.get(playerId), { type: "player_burning", playerId: target.id, burning: false });
    }
  }
  match.fireZones ||= new Map();
  for (const [zoneId, zone] of match.fireZones) {
    if (now >= zone.expiresAt) { match.fireZones.delete(zoneId); continue; }
    if (now < zone.nextTickAt) continue;
    zone.nextTickAt += fireTickInterval;
    const attacker = players.get(zone.ownerId);
    if (!attacker || attacker.matchId !== match.id) continue;
    zone.ignitedPlayers ||= new Set();
    for (const id of match.players) {
      const target = players.get(id);
      const distance = !target?.state ? Infinity : zone.points
        ? paintPathDistance(target?.state?.x, target?.state?.z, zone.points)
        : Math.hypot(target.state.x - zone.x, target.state.z - zone.z);
      if (!target || target.team === attacker.team || target.health <= 0 || fireImmune(target) || (target.immuneUntil || 0) > now ||
          zone.ignitedPlayers.has(target.id) || target.burning?.until > now ||
          distance >= zone.radius) continue;
      ignitePlayer(match, attacker, target, now);
      zone.ignitedPlayers.add(target.id);
    }
  }
  match.toxicZones ||= new Map();
  for (const [zoneId, zone] of match.toxicZones) {
    if (now >= zone.expiresAt) { match.toxicZones.delete(zoneId); continue; }
    if (now < zone.nextTickAt) continue;
    zone.nextTickAt += 500;
    const attacker = players.get(zone.ownerId);
    if (!attacker || attacker.matchId !== match.id) continue;
    zone.exposure ||= new Map();
    for (const id of match.players) {
      const target = players.get(id);
      if (!target || target.team === attacker.team || target.health <= 0 || !target.state) continue;
      const distance = Math.hypot(target.state.x - zone.x, target.state.z - zone.z);
      if (distance >= zone.radius) { zone.exposure.delete(id); continue; }
      const exposure = (zone.exposure.get(id) || 0) + 1;
      zone.exposure.set(id, exposure);
      applyDamage(match, attacker, target, Math.min(12, exposure * 2));
    }
  }
}
const finite = (value, limit) => Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) : 0;

function relayToMatch(match, sender, message) {
  for (const id of match.players) if (id !== sender.id) sendPlayer(players.get(id), { ...message, from: sender.id });
}

function startRound(match, type) {
  match.round++;
  match.drops = new Map();
  match.projectiles = new Map();
  match.tornadoes = new Map();
  match.fireZones = new Map();
  match.toxicZones = new Map();
  match.paintPuddles = new Map();
  match.phase = match.mode === "capture-safe" ? "live" : "prep";
  const objective = objectiveModes.has(match.mode);
  if (objective && match.round > 1) match.swapped = !match.swapped;
  match.phaseEnd = match.mode === "capture-safe" ? Infinity : Date.now() + (objective ? objectivePrepSeconds : prepSeconds) * 1000;
  match.liveEnd = match.mode === "capture-safe" ? Infinity : 0;
  const slots = { 1: 0, 2: 0 };
  const members = [...match.players].map((id) => players.get(id)).filter(Boolean);
  for (const player of members) {
    player.team = match.swapped ? 3 - player.group : player.group;
    const spawn = spawnPoint(player.team, slots[player.team]++, match.map);
    initializeMatchPlayer(player, match, spawn);
  }
  match.objectives = buildObjectives(match, members);
  if (match.mode === "capture-safe") match.nextSuperSafeAt = Date.now() + superSafeIntervalMs;
  const roster = members.map(({ id, name, team, operatorId, health }) => ({ id, name, team, operatorId, health }));
  for (const player of members) {
    sendPlayer(player, { type, ...matchInfo(match), team: player.team, spawn: player.spawn, players: roster });
  }
}

function initializeMatchPlayer(player, match, spawn) {
  player.interact = null;
  player.health = playerMaxHealth(player);
  player.medkits = 3;
  player.paintCanRemaining = 100;
  player.lastHealAt = 0;
  player.lastShotAt = 0;
  player.lastFlameShotAt = 0;
  player.burning = null;
  player.flamethrowerExposure = null;
  player.droneLock = null;
  player.lastDroneShotAt = 0;
  player.destroyedDrones = new Set();
  player.cameraDroneDestroyed = false;
  player.respawnAt = 0;
  player.immuneUntil = 0;
  player.spawn = spawn;
  if (match.mode === "capture-safe") player.team = player.id;
  player.state = { ...player.spawn, pitch: 0, crouched: false, lean: 0, droneState: null };
  player.stateHistory = [{ at: Date.now(), state: player.state }];
}

function teamAlive(match, team) {
  return [...match.players].filter((id) => {
    const player = players.get(id);
    return player && player.team === team && player.health > 0;
  }).length;
}

function endRound(match, winner, reason) {
  if (match.phase !== "live") return;
  const group = match.swapped ? 3 - winner : winner;
  match.wins[group]++;
  const decided = match.wins[group] >= roundsToWin;
  match.phase = decided ? "over" : "roundEnd";
  match.phaseEnd = Date.now() + (decided ? matchOverSeconds : roundEndSeconds) * 1000;
  if (decided) settleRankedMatch(match, group);
  for (const id of match.players) sendPlayer(players.get(id), { type: "round_end", winner, wins: sideWins(match), matchWinner: decided ? winner : null, reason, phaseMs: match.phaseEnd - Date.now() });
}

function settleRankedMatch(match, winner) {
  if (match.rankedSettled) return;
  match.rankedSettled = true;
  const participants = match.rankedParticipants.map(({ rankId, group, kills }) => ({ id: rankId, group, kills }));
  if (!ranked.configured || participants.some((player) => !player.id)) {
    for (const id of match.players) sendPlayer(players.get(id), { type: "rank_error", message: "Ranked results could not be saved: ranked storage or a player profile is unavailable." });
    return;
  }
  const save = async () => {
    try {
      await ranked.result(match.id, winner, participants);
      for (const participant of match.rankedParticipants) {
        const player = [...players.values()].find((entry) => entry.rankId === participant.rankId);
        if (!player) continue;
        try {
          const profile = await ranked.profile(participant.rankId, player.name);
          updatePlayerRank(player, profile);
          sendPlayer(player, { type: "rank_result", matchId: match.id, won: participant.group === winner, profile });
        } catch (error) {
          console.error("Could not refresh ranked profile:", error);
          sendPlayer(player, { type: "rank_error", message: "Match saved, but rank refresh failed. Reconnect to refresh." });
        }
      }
    } catch (error) {
      console.error("Could not save ranked match; retrying:", error);
      for (const id of match.players) sendPlayer(players.get(id), { type: "rank_error", message: "Ranked result could not be saved. The server will retry." });
      setTimeout(save, 10000).unref();
    }
  };
  void save();
}

function checkRound(match) {
  if (match.phase !== "live" || match.mode === "capture-safe") return;
  const first = teamAlive(match, 1), second = teamAlive(match, 2);
  if (first && second) return;
  const objective = objectiveModes.has(match.mode);
  const winner = first ? 1 : second ? 2 : objective ? 1 : 0;
  if (!winner) return;
  endRound(match, winner, objective ? (winner === 1 ? "All attackers eliminated" : "All defenders eliminated") : "");
}

function buildObjectives(match, members) {
  if (match.mode === "capture-safe") {
    const locations = match.map === "harbor" ? grandCanyon.sites : objectiveSites;
    return [];
  }
  if (!objectiveModes.has(match.mode)) return [];
  const defenders = members.filter((player) => player.team === 1).length;
  const locations = match.map === "harbor" ? grandCanyon.sites : objectiveSites;
  const available = Object.keys(locations);
  const count = defenders >= 4 ? 2 : 1;
  const sites = [];
  while (sites.length < count) sites.push(available.splice(available.length === count ? 0 : Math.floor(Math.random() * available.length), 1)[0]);
  return sites.map((site) => match.mode === "defuse"
    ? { id: site, kind: "bomb", site, ...locations[site], armed: false, armedAt: 0, actor: null, since: 0, progress: 0 }
    : { id: site, kind: "hostage", site, ...locations[site], alive: true, health: 100, released: false, followerId: null, trail: [], actor: null, since: 0, progress: 0 });
}

function feetY(state) {
  return state.y - (state.crouched ? 1.05 : 1.8);
}

function dropCarriedSafes(match, player, killerId = null) {
  for (const safe of match.objectives) {
    if (safe.kind !== "safe" || safe.carrierId !== player.id) continue;
    Object.assign(safe, { x: player.state.x, y: feetY(player.state), z: player.state.z,
      carrierId: null, lastKillerId: killerId });
  }
}

function awardSafePacks(match, player, count, source) {
  if (!player || player.matchId !== match.id || count <= 0) return;
  sendPlayer(player, { type: "safe_reward", matchId: match.id, rewardId: crypto.randomUUID(), count, source });
}

function manageSafeSpawns(match, members) {
  const locations = match.map === "harbor" ? grandCanyon.sites : objectiveSites;
  const cap = members.length < 2 ? 0 : members.length > 2 ? Object.keys(locations).length : 1;
  const safes = () => match.objectives.filter((o) => o.kind === "safe");
  for (const safe of safes()) {
    if (safes().length <= cap) break;
    if (!safe.endsAt && !safe.carrierId) match.objectives.splice(match.objectives.indexOf(safe), 1);
  }
  while (safes().length < cap) {
    const used = new Set(safes().map((o) => o.site));
    const free = Object.keys(locations).filter((site) => !used.has(site));
    if (!free.length) break;
    const site = free[crypto.randomInt(free.length)];
    match.objectives.push({ id: `safe:${site}`, kind: "safe", site, ...locations[site], home: { ...locations[site] },
      carrierId: null, actor: null, progress: 0, endsAt: 0, lastKillerId: null });
  }
}

function tickSafes(match, now) {
  const members = [...match.players].map((id) => players.get(id)).filter(Boolean);
  manageSafeSpawns(match, members);
  for (const player of members) {
    if (!player.respawnAt || now < player.respawnAt) continue;
    player.respawnAt = 0;
    player.immuneUntil = now + 3000;
    player.health = playerMaxHealth(player);
    player.medkits = 3;
    player.paintCanRemaining = 100;
    player.lastHealAt = 0;
    player.lastShotAt = 0;
    player.lastFlameShotAt = 0;
    player.burning = null;
    player.flamethrowerExposure = null;
    player.droneLock = null;
    player.lastDroneShotAt = 0;
    player.destroyedDrones = new Set();
    player.cameraDroneDestroyed = false;
    player.state = { ...player.spawn, pitch: 0, crouched: false, lean: 0, droneState: null };
    player.stateHistory = [{ at: now, state: player.state }];
    player.lastStateAt = now;
    sendPlayer(player, { type: "safe_respawn", spawn: player.spawn, health: player.health, immunityMs: 3000 });
  }
  if (now >= match.nextSuperSafeAt) {
    match.nextSuperSafeAt = now + superSafeIntervalMs;
    const center = match.map === "harbor" ? grandCanyon.point(255, 153) : { x: 0, z: 0 };
    match.objectives.push({ id: "super-safe", kind: "super-safe", site: "center",
      ...center, y: 0, radius: superSafeRadius, endsAt: now + safeTimerMs });
  }
  for (const safe of [...match.objectives]) {
    if (safe.kind === "super-safe") {
      if (now < safe.endsAt) continue;
      const eligible = members.filter((player) => player.health > 0 &&
        Math.hypot(player.state.x - safe.x, player.state.z - safe.z) <= safe.radius &&
        Math.abs(feetY(player.state) - safe.y) < 2.5);
      for (let i = eligible.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
      }
      eligible.forEach((player, index) => awardSafePacks(match, player,
        eligible.length >= 4 ? 1 : Math.floor(4 / eligible.length) + (index < 4 % eligible.length ? 1 : 0), "super"));
      match.objectives.splice(match.objectives.indexOf(safe), 1);
      continue;
    }
    if (safe.kind !== "safe") continue;
    if (safe.carrierId) {
      const carrier = players.get(safe.carrierId);
      if (carrier?.matchId === match.id && carrier.health > 0)
        Object.assign(safe, { x: carrier.state.x, y: feetY(carrier.state), z: carrier.state.z });
    }
    if (safe.endsAt && now >= safe.endsAt) {
      awardSafePacks(match, players.get(safe.carrierId || safe.lastKillerId), 1, "safe");
      match.objectives.splice(match.objectives.indexOf(safe), 1);
      continue;
    }
    if (safe.carrierId) continue;
    const actor = members.find((player) => player.health > 0 && player.interact === safe.id &&
      !match.objectives.some((other) => other.kind === "safe" && other.carrierId === player.id) &&
      Math.hypot(player.state.x - safe.x, player.state.z - safe.z) <= interactRange &&
      Math.abs(feetY(player.state) - safe.y) < 2.5);
    if (!actor) { safe.actor = null; safe.progress = 0; continue; }
    if (safe.actor !== actor.id) { safe.actor = actor.id; safe.since = now; }
    safe.progress = Math.min(1, (now - safe.since) / safeCaptureMs);
    if (safe.progress >= 1) {
      safe.carrierId = actor.id;
      safe.endsAt ||= now + safeTimerMs;
      safe.actor = null;
      safe.progress = 0;
      actor.interact = null;
    }
  }
}

function tickObjectives(match, now) {
  const alive = [...match.players].map((id) => players.get(id)).filter((player) => player && player.health > 0);
  const near = (player, o) => Math.hypot(player.state.x - o.x, player.state.z - o.z) <= interactRange && Math.abs(feetY(player.state) - o.y) < 2.5;
  for (const o of match.objectives) {
    if (match.phase !== "live") return;
    if (o.kind === "bomb") {
      const role = o.armed ? 1 : 2;
      const actor = alive.find((player) => player.team === role && player.interact === o.id && near(player, o));
      if (!actor) { o.actor = null; o.progress = 0; }
      else {
        if (o.actor !== actor.id) { o.actor = actor.id; o.since = now; }
        o.progress = Math.min(1, (now - o.since) / (o.armed ? removeMs : plantMs));
        if (o.progress >= 1) {
          o.armed = !o.armed;
          o.armedAt = now;
          o.actor = null;
          o.progress = 0;
        }
      }
      if (o.armed && now - o.armedAt >= defuseMs) return endRound(match, 2, "Defuser completed");
    } else if (o.alive) {
      if (o.followerId) {
        const follower = players.get(o.followerId);
        if (!follower || follower.matchId !== match.id || follower.health <= 0) { o.followerId = null; o.trail = []; }
        else {
          o.trail.push({ t: now, x: follower.state.x, y: feetY(follower.state), z: follower.state.z });
          let index = -1;
          o.trail.forEach((point, i) => { if (point.t <= now - followLagMs) index = i; });
          if (index > 0) o.trail.splice(0, index);
          if (index >= 0) Object.assign(o, { x: o.trail[0].x, y: o.trail[0].y, z: o.trail[0].z });
        }
      } else {
        const actor = alive.find((player) => player.team === 2 && player.interact === o.id && near(player, o));
        if (!actor) { o.actor = null; o.progress = 0; }
        else {
          if (o.actor !== actor.id) { o.actor = actor.id; o.since = now; }
          o.progress = Math.min(1, (now - o.since) / freeMs);
          if (o.progress >= 1) { o.followerId = actor.id; o.released = true; o.actor = null; o.progress = 0; o.trail = [{ t: now, x: o.x, y: o.y, z: o.z }]; }
        }
      }
      if (o.released && (match.map === "harbor" ? o.x > grandCanyon.barrier + 1 : o.z > 1)) return endRound(match, 2, "Hostage rescued");
    }
  }
}

function hostageHurt(match, attacker, hostage, amount) {
  if (match.phase !== "live" || !hostage.alive) return;
  hostage.health = Math.max(0, hostage.health - amount);
  if (hostage.health > 0) return;
  hostage.alive = false;
  hostage.followerId = null;
  endRound(match, attacker.team === 1 ? 2 : 1, `Team ${attacker.team === 1 ? "defenders" : "attackers"} eliminated the hostage`);
}

function finishMatch(match, reason) {
  matches.delete(match.id);
  for (const id of match.players) {
    const player = players.get(id);
    if (!player) continue;
    player.matchId = null;
    player.team = null;
    sendPlayer(player, { type: "match_ended", reason, final: true });
  }
}

function advanceMatch(match, now) {
  if (match.mode === "capture-safe") { tickSafes(match, now); return; }
  if (match.phase === "live" && objectiveModes.has(match.mode)) {
    tickObjectives(match, now);
    // an armed defuser keeps the round alive past the clock so it cannot be cut short
    if (match.phase === "live" && now >= match.liveEnd && !match.objectives.some((o) => o.armed)) endRound(match, 1, "Time expired");
  }
  if (now < match.phaseEnd) return;
  if (match.phase === "prep") match.phase = "live", match.phaseEnd = Infinity, match.liveEnd = now + roundLiveMs;
  else if (match.phase === "roundEnd") startRound(match, "round_start");
  else if (match.phase === "over") finishMatch(match, `Team ${match.wins[1] > match.wins[2] ? 1 : 2} won the match ${Math.max(match.wins[1], match.wins[2])}-${Math.min(match.wins[1], match.wins[2])}.`);
}

function leaveMatch(player) {
  if (!player.matchId) return;
  const match = matches.get(player.matchId);
  player.matchId = null;
  player.team = null;
  if (!match) return;
  if (match.mode === "capture-safe") {
    dropCarriedSafes(match, player);
    match.players.delete(player.id);
    for (const id of match.players) sendPlayer(players.get(id), { type: "player_left", playerId: player.id });
    if (!match.players.size) { matches.delete(match.id); safeMatches.delete(match.map); }
    broadcastSafeGames();
    return;
  }
  match.players.delete(player.id);
  for (const id of match.players) sendPlayer(players.get(id), { type: "player_left", playerId: player.id });
  const remaining = [...match.players].map((id) => players.get(id)).filter(Boolean);
  if (!remaining.some((member) => member.team === 1) || !remaining.some((member) => member.team === 2)) {
    if (match.phase !== "over" && remaining.length) settleRankedMatch(match, remaining[0].group);
    finishMatch(match, "The match ended because your opponents left.");
    return;
  }
  checkRound(match);
}

function chooseQuickMatch(size) {
  let best = null;
  let bestCount = -1;
  for (const mode of quickMatchPlaylists) {
    if (mode === "duel" && size > 1) continue;
    const count = findLobby(mode, size) ? lobbySize(findLobby(mode, size)) : 0;
    if (count > bestCount) { best = mode; bestCount = count; }
  }
  return best;
}

function startLobby(lobby) {
  const teams = lobby.units.length >= 2 && assignTeams(lobby.units, teamSize(lobby.mode));
  if (!teams) return scheduleLobby(lobby);
  clearTimeout(lobby.timer);
  lobbies.delete(lobby.id);
  const counts = new Map(lobby.options.map((map) => [map, 0]));
  lobby.ballots.forEach((map) => counts.set(map, counts.get(map) + 1));
  const top = Math.max(...counts.values());
  const winners = lobby.options.filter((map) => counts.get(map) === top);
  createMatch(lobby.mode, teams, winners[Math.floor(Math.random() * winners.length)]);
}

function createMatch(mode, teams, map) {
  const match = { id: crypto.randomUUID(), mode, map, players: new Set(), rankedParticipants: [], wins: { 1: 0, 2: 0 }, round: 0, phase: "prep", phaseEnd: 0, swapped: false, liveEnd: 0, objectives: [] };
  teams.forEach((teamUnits, teamIndex) => {
    for (const unit of teamUnits) {
      unit.members.forEach((id) => {
        const player = players.get(id);
        if (!player) return;
        player.matchId = match.id;
        player.lobbyId = null;
        player.queuedMode = null;
        player.team = teamIndex + 1;
        player.group = teamIndex + 1;
        player.interact = null;
        player.kills = 0;
        player.deaths = 0;
        match.players.add(id);
        match.rankedParticipants.push({ player, rankId: player.rankId, group: player.group, kills: 0 });
      });
    }
  });
  matches.set(match.id, match);
  startRound(match, "match_found");
  return match;
}

function joinSafeGame(player, map) {
  if (!safeMaps.includes(map)) return sendPlayer(player, { type: "error", message: "Choose an available Capture the Safe map." });
  const party = player.partyCode && parties.get(player.partyCode);
  const members = party ? [...party.members].map((id) => players.get(id)) : [player];
  if (party && party.leader !== player.id) return sendPlayer(player, { type: "error", message: "Only the party leader can join a game." });
  if (members.some((member) => !member || member.matchId || member.queuedMode)) return sendPlayer(player, { type: "error", message: "Every party member must be online and available." });
  let match = safeMatches.get(map);
  if ((match?.players.size || 0) + members.length > safeCapacity) return sendPlayer(player, { type: "error", message: "That Capture the Safe game is full." });
  if (!match) {
    match = createMatch("capture-safe", [[], []], map);
    safeMatches.set(map, match);
  }
  const usedSlots = new Set([...match.players].map((id) => players.get(id)?.safeSpawnSlot));
  for (const member of members) {
    const slot = Array.from({ length: safeCapacity }, (_, index) => index).find((index) => !usedSlots.has(index));
    usedSlots.add(slot);
    member.safeSpawnSlot = slot;
    member.matchId = match.id;
    member.lobbyId = null;
    member.queuedMode = null;
    member.group = slot < 5 ? 1 : 2;
    member.team = member.group;
    member.kills = 0;
    member.deaths = 0;
    initializeMatchPlayer(member, match, spawnPoint(member.group, slot % 5, map));
    match.players.add(member.id);
  }
  const roster = [...match.players].map((id) => players.get(id)).filter(Boolean)
    .map(({ id, name, team, operatorId, health, kills, deaths }) => ({ id, name, team, operatorId, health, kills, deaths }));
  for (const member of members) sendPlayer(member, { type: "match_found", ...matchInfo(match),
    team: member.team, spawn: member.spawn, players: roster });
  broadcastSafeGames();
}

function joinQueue(player, mode) {
  const party = player.partyCode && parties.get(player.partyCode);
  const members = party ? [...party.members] : [player.id];
  if (mode === "quick") mode = chooseQuickMatch(members.length);
  if (!(mode in playlistMaps)) return sendPlayer(player, { type: "error", message: "Choose a supported playlist." });
  if (mode === "capture-safe") return sendPlayer(player, { type: "error", message: "Choose a Capture the Safe game to join." });
  if (mode !== "capture-safe" && ranked.configured && members.some((id) => !players.get(id)?.rankId)) return sendPlayer(player, { type: "error", message: "Every player must connect to ranked storage before queueing." });
  if (player.matchId) return sendPlayer(player, { type: "error", message: "You are already in a match." });
  if (player.queuedMode) return sendPlayer(player, { type: "error", message: "Leave your current queue first." });
  if (mode === "duel" && members.length > 1) return sendPlayer(player, { type: "error", message: "1v1 is solo only. Leave your party to queue." });
  if (mode !== "duel" && members.length > 5) return sendPlayer(player, { type: "error", message: "A squad party can have up to five players." });
  if (party && party.leader !== player.id) return sendPlayer(player, { type: "error", message: "Only the party leader can start the queue." });
  if (members.some((id) => !players.has(id) || players.get(id).matchId || players.get(id).queuedMode)) {
    return sendPlayer(player, { type: "error", message: "Every party member must be online and available." });
  }
  enqueueUnit({ id: crypto.randomUUID(), members, mode });
}

function rayBox(origin, direction, box) {
  let near = 0, far = Infinity;
  for (const axis of ["x", "y", "z"]) {
    const min = box[axis + "0"], max = box[axis + "1"];
    if (Math.abs(direction[axis]) < 1e-8) {
      if (origin[axis] < min || origin[axis] > max) return Infinity;
      continue;
    }
    let first = (min - origin[axis]) / direction[axis];
    let second = (max - origin[axis]) / direction[axis];
    if (first > second) [first, second] = [second, first];
    near = Math.max(near, first);
    far = Math.min(far, second);
    if (near > far) return Infinity;
  }
  return far >= 0 ? near : Infinity;
}

function stateAt(player, timestamp, now) {
  if (!Number.isFinite(timestamp) || timestamp > now || now - timestamp > 300) return player.state;
  for (let i = (player.stateHistory?.length || 0) - 1; i >= 0; i--) {
    const entry = player.stateHistory[i];
    if (entry.at <= timestamp) return entry.state;
  }
  return player.state;
}

function uncoveredHeadHit(state, origin, direction) {
  const lean = state.lean || 0, c = Math.cos(state.yaw), s = Math.sin(state.yaw);
  const x = state.x + c * lean * .7, z = state.z - s * lean * .7;
  const base = state.y - Math.abs(lean) * .12 - (state.crouched ? 1.05 : 1.8);
  const head = state.crouched ? [1.27, 1.545] : [1.61, 1.895];
  const helmet = state.crouched ? [1.545, 1.695] : [1.895, 2.045];
  const box = (halfX, halfZ, y0, y1) => ({ x0: x - halfX, x1: x + halfX, z0: z - halfZ, z1: z + halfZ, y0: base + y0, y1: base + y1 });
  const headDistance = rayBox(origin, direction, box(.155, .155, ...head));
  return Number.isFinite(headDistance) &&
    headDistance < rayBox(origin, direction, box(.205, .195, ...helmet)) &&
    headDistance < rayBox(origin, direction, box(.45, .35, .05, head[0]));
}

function isInstantHeadshotWeapon(player, kit, state = player?.state) {
  if (!state?.activeSlot) return false;
  const weaponId = kit?.[state.activeSlot];
  return !(state.activeSlot === "gadget" && weaponId === "shield" && state.shieldActive);
}

function shootHostage(match, player, message, now, state = player.state) {
  const lean = state.lean || 0, aim = message.direction || {};
  const length = Math.hypot(aim.x, aim.y, aim.z);
  if (!Number.isFinite(length) || length < .9 || length > 1.1) return;
  const direction = { x: aim.x / length, y: aim.y / length, z: aim.z / length };
  const cosPitch = Math.cos(state.pitch);
  const forward = { x: Math.sin(state.yaw) * cosPitch, y: Math.sin(state.pitch), z: Math.cos(state.yaw) * cosPitch };
  if (direction.x * forward.x + direction.y * forward.y + direction.z * forward.z < Math.cos(.3)) return;
  const origin = { x: state.x + Math.cos(state.yaw) * lean * .7, y: state.y - Math.abs(lean) * .12, z: state.z - Math.sin(state.yaw) * lean * .7 };
  let best = null, bestDistance = Infinity;
  for (const o of match.objectives) {
    if (o.kind !== "hostage" || !o.alive) continue;
    const distance = rayBox(origin, direction, { x0: o.x - .4, x1: o.x + .4, y0: o.y, y1: o.y + 1.9, z0: o.z - .4, z1: o.z + .4 });
    if (distance < bestDistance) { best = o; bestDistance = distance; }
  }
  const damage = Number(message.damage), kit = playerLoadout(player), weaponId = kit?.[state.activeSlot];
  if (!best || bestDistance > 100 || !Number.isFinite(damage)) return;
  player.lastShotAt = now;
  const shieldDistance = hasActiveSniper(player, state) ? Infinity : nearestShieldHit(match, player, origin, direction, bestDistance);
  if (Number.isFinite(shieldDistance)) return relayShieldImpact(match, player, origin, direction, shieldDistance, true);
  const amount = weaponId === "cougar-blade" ? 100 : weaponId === "slug-v" ? 90 : weaponId === "loudwatch" ? Math.min(12, Math.max(1, damage)) :
    Math.min(55, Math.max(1, damage));
  hostageHurt(match, player, best, amount);
}

function shieldHitDistance(state, origin, direction) {
  if (!state?.shieldActive) return Infinity;
  const c = Math.cos(state.yaw), s = Math.sin(state.yaw), lean = state.lean || 0;
  const forward = direction.x * s + direction.z * c;
  if (forward >= -1e-8) return Infinity;
  const dx = origin.x - (state.x + c * lean * .7), dz = origin.z - (state.z - s * lean * .7);
  const t = (.58 - (dx * s + dz * c)) / forward;
  if (t < 0) return Infinity;
  const side = (dx + direction.x * t) * c - (dz + direction.z * t) * s;
  const base = state.y - (state.crouched ? 1.05 : 1.8);
  const height = origin.y + direction.y * t - base;
  return Math.abs(side) <= .68 && height >= (state.crouched ? .05 : .15) && height <= (state.crouched ? 1.7 : 2.02) ? t : Infinity;
}

function shieldBlocks(match, attacker, origin, direction, distance) {
  for (const id of match.players) {
    const holder = players.get(id);
    if (holder && holder.id !== attacker.id && holder.health > 0 && shieldHitDistance(holder.state, origin, direction) <= distance) return true;
  }
  return false;
}

function nearestShieldHit(match, attacker, origin, direction, maxDistance, timestamp, now) {
  let distance = maxDistance;
  let hit = false;
  for (const id of match.players) {
    const holder = players.get(id);
    if (!holder || holder.id === attacker.id || holder.health <= 0) continue;
    const candidate = shieldHitDistance(stateAt(holder, timestamp, now), origin, direction);
    if (Number.isFinite(candidate) && candidate <= distance) { distance = candidate; hit = true; }
  }
  return hit ? distance : Infinity;
}

function relayShieldImpact(match, player, origin, direction, distance, includeSender = false) {
  const message = { type: "shield_impact", origin: [origin.x, origin.y, origin.z],
    point: [origin.x + direction.x * distance, origin.y + direction.y * distance, origin.z + direction.z * distance] };
  relayToMatch(match, player, message);
  if (includeSender) sendPlayer(player, message);
}

function hasActiveShield(player, state) {
  const kit = playerLoadout(player);
  return !state.droneState && state.activeSlot === "gadget" &&
    (player.operatorId === "ms-c" || kit?.gadget === "shield");
}

function hasActiveSniper(player, state = player.state) {
  const kit = playerLoadout(player);
  return state.activeSlot === "primary" && ["longwatch", "cmr", "loudwatch"].includes(kit?.primary);
}

function removePlayer(player) {
  removeFromQueue(player);
  detachParty(player);
  leaveMatch(player);
  players.delete(player.id);
  broadcastOnline();
}

function handleMessage(player, raw) {
  let message;
  try { message = JSON.parse(raw); } catch { return; }
  if (!message || typeof message.type !== "string") return;

  if (message.type === "rank_identify") {
    if (player.matchId || player.queuedMode || player.rankLoading || player.rankId) return;
    let id;
    try { id = ranked.playerKey(message.token); }
    catch (error) { sendPlayer(player, { type: "rank_error", message: error.message }); return; }
    if ([...players.values()].some((other) => other !== player && (other.rankId === id || other.pendingRankId === id))) {
      return sendPlayer(player, { type: "rank_error", message: "This ranked profile is already connected." });
    }
    player.rankLoading = true;
    player.pendingRankId = id;
    ranked.profile(id, player.name).then((profile) => {
      player.rankId = id;
      updatePlayerRank(player, profile);
      sendPlayer(player, { type: "rank_profile", profile });
    }).catch((error) => {
      console.error("Could not load ranked profile:", error);
      sendPlayer(player, { type: "rank_error", message: "Ranked profile unavailable. Check server configuration or reconnect." });
    }).finally(() => { player.rankLoading = false; player.pendingRankId = null; });
    return;
  }
  if (message.type === "leaderboard") {
    if (!["kills", "wins", "ranked_wins"].includes(message.metric)) return;
    ranked.leaderboard(message.metric).then((entries) => sendPlayer(player, { type: "leaderboard", metric: message.metric, entries }))
      .catch((error) => {
        console.error("Could not load leaderboard:", error);
        sendPlayer(player, { type: "rank_error", message: "Leaderboard unavailable. Check server configuration or reconnect." });
      });
    return;
  }
  if (message.type === "set_name") {
    player.name = String(message.name || "OPERATOR").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "OPERATOR";
    sendPlayer(player, { type: "welcome", playerId: player.id, name: player.name });
    if (player.partyCode) broadcastParty(parties.get(player.partyCode));
    if (player.rankId) ranked.profile(player.rankId, player.name).catch((error) => {
      console.error("Could not update ranked name:", error);
      sendPlayer(player, { type: "rank_error", message: "Could not update your leaderboard name." });
    });
    return;
  }
  if (message.type === "select_operator") {
    const match = player.matchId ? matches.get(player.matchId) : null;
    if ((!player.matchId || match?.mode === "capture-safe" || (match?.phase === "prep" && Date.now() < match.phaseEnd)) && operatorIds.has(message.operatorId)) {
      player.operatorId = message.operatorId;
      player.operatorLoadout = { ...operatorKits[message.operatorId] };
      if (message.loadout && typeof message.loadout === "object") {
        for (const [slot, allowed] of Object.entries(customItems)) {
          const itemId = message.loadout[slot];
          if (!allowed.includes(itemId)) continue;
          if (message.operatorId === "custom") player.customLoadout[slot] = itemId;
          else if (!(message.operatorId === "ms-c" && itemId === "dualies") &&
            weaponFamilies[itemId] && weaponFamilies[itemId] === weaponFamilies[operatorKits[message.operatorId][slot]])
            player.operatorLoadout[slot] = itemId;
        }
      }
      if (match) player.health = match.mode === "capture-safe"
        ? Math.min(player.health, playerMaxHealth(player)) : playerMaxHealth(player);
    } else if (match) {
      sendPlayer(player, { type: "operator_rejected", operatorId: player.operatorId, loadout: playerLoadout(player) });
    }
    return;
  }
  if (message.type === "create_party") {
    if (player.partyCode || player.matchId || player.queuedMode) return sendPlayer(player, { type: "error", message: "Leave your party, match, or queue first." });
    let code;
    do { code = crypto.randomBytes(3).toString("hex").toUpperCase(); } while (parties.has(code));
    const party = { code, leader: player.id, members: new Set([player.id]) };
    parties.set(code, party);
    player.partyCode = code;
    broadcastParty(party);
    return;
  }
  if (message.type === "join_party") {
    const code = String(message.code || "").trim().toUpperCase();
    const party = parties.get(code);
    if (!party) return sendPlayer(player, { type: "error", message: "That party code was not found." });
    if (player.partyCode || player.matchId || player.queuedMode) return sendPlayer(player, { type: "error", message: "Leave your party, match, or queue first." });
    if (party.members.size >= 5) return sendPlayer(player, { type: "error", message: "That party is full (5 players max)." });
    party.members.add(player.id);
    player.partyCode = party.code;
    broadcastParty(party);
    return;
  }
  if (message.type === "leave_party") {
    if (player.queuedMode) return sendPlayer(player, { type: "error", message: "Leave the queue before changing your party." });
    detachParty(player);
    sendPlayer(player, { type: "party_update", code: null, leader: null, members: [] });
    return;
  }
  if (message.type === "queue") return joinQueue(player, message.mode);
  if (message.type === "join_safe_game") return joinSafeGame(player, message.map);
  if (message.type === "sync_safe_drops") {
    const match = matches.get(player.matchId);
    if (match?.mode === "capture-safe") sendPlayer(player, { type: "safe_drops", matchId: match.id, drops: [...match.drops.values()] });
    return;
  }
  if (message.type === "vote_map") {
    const lobby = lobbies.get(player.lobbyId);
    const map = String(message.map || "");
    if (!lobby || !lobby.options.includes(map)) return;
    lobby.ballots.set(player.id, map);
    const everyoneVoted = lobby.ballots.size >= lobbyMembers(lobby).length;
    if (everyoneVoted && lobbySize(lobby) >= teamSize(lobby.mode) * 2) startLobby(lobby);
    else broadcastLobby(lobby);
    return;
  }
  if (message.type === "ready") {
    const lobby = lobbies.get(player.lobbyId);
    if (!lobby) return;
    if (message.ready === false) lobby.ready.delete(player.id); else lobby.ready.add(player.id);
    if (!checkAllReady(lobby)) broadcastLobby(lobby);
    return;
  }
  if (message.type === "leave_queue") return removeFromQueue(player);
  if (message.type === "leave_match") return leaveMatch(player);
  if (message.type === "loudwatch_impact" && player.matchId) {
    const match = matches.get(player.matchId), state = player.state, point = message.point;
    if (!match || match.phase !== "live" || player.health <= 0 ||
        playerLoadout(player).primary !== "loudwatch" || state.activeSlot !== "primary" ||
        !Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite) ||
        point.some((value) => Math.abs(value) > (match.map === "harbor" ? 240 : 150)) ||
        Math.hypot(point[0] - state.x, point[1] - state.y, point[2] - state.z) > 140) return;
    const now = Date.now();
    if (now - (player.lastLoudwatchImpactAt || 0) < 358) return;
    player.lastLoudwatchImpactAt = now;
    for (const id of match.players) {
      const target = players.get(id);
      if (!target || target.team === player.team || target.health <= 0 || !target.state ||
          Math.hypot(target.state.x - point[0], target.state.y - point[1], target.state.z - point[2]) > 8) continue;
      target.markedUntil = now + 6000;
      sendPlayer(target, { type: "player_blinded", duration: 1200 });
    }
    return;
  }
  if (message.type === "shoot" && player.matchId) {
    const now = Date.now();
    const match = matches.get(player.matchId);
    if (!match || match.phase !== "live" || player.health <= 0) return;
    const snapshotAt = Number(message.snapshotAt);
    const shooterState = player.state;
    const kit = playerLoadout(player);
    const activeWeaponId = kit?.[shooterState.activeSlot];
    const flamethrower = shooterState.activeSlot === "primary" && kit.primary === "f451";
    const groupedWeapon = ["hammer", "double-pump", "blunder-b", "burst3"].includes(activeWeaponId) &&
      typeof message.shotId === "string" && message.shotId.length > 0 && message.shotId.length <= 48 ? message.shotId : null;
    const volley = groupedWeapon && player.shotgunVolley?.id === groupedWeapon && now - player.shotgunVolley.started < 100;
    const volleyLimit = activeWeaponId === "double-pump" ? 12 : activeWeaponId === "blunder-b" ? 6 : activeWeaponId === "burst3" ? 3 : 8;
    const minimumShotInterval = activeWeaponId === "horn-chopper-2000" ? 50 : 60;
    if (volley ? player.shotgunVolley.count >= volleyLimit : flamethrower ? now - player.lastFlameShotAt < 180 :
        now - player.lastShotAt < minimumShotInterval) return;
    if (message.targetId === "hostage") {
      if (!volley) {
        if (flamethrower) player.lastFlameShotAt = now;
        shootHostage(match, player, flamethrower ? { ...message, damage: flamethrowerDamage } : message, now, shooterState);
      }
      return;
    }
    const target = players.get(String(message.targetId || ""));
    if (!target || target.matchId !== player.matchId || target.team === player.team || target.health <= 0) return;
    const lean = shooterState.lean || 0;
    const origin = {
      x: shooterState.x + Math.cos(shooterState.yaw) * lean * .7,
      y: shooterState.y - Math.abs(lean) * .12,
      z: shooterState.z - Math.sin(shooterState.yaw) * lean * .7
    };
    const cosPitch = Math.cos(shooterState.pitch);
    const forward = { x: Math.sin(shooterState.yaw) * cosPitch, y: Math.sin(shooterState.pitch), z: Math.cos(shooterState.yaw) * cosPitch };
    const aim = message.direction || {};
    const length = Math.hypot(aim.x, aim.y, aim.z);
    if (!Number.isFinite(length) || length < .9 || length > 1.1) return;
    const direction = { x: aim.x / length, y: aim.y / length, z: aim.z / length };
    const snapshotShooterState = stateAt(player, snapshotAt, now);
    const snapshotForward = {
      x: Math.sin(snapshotShooterState.yaw) * Math.cos(snapshotShooterState.pitch),
      y: Math.sin(snapshotShooterState.pitch),
      z: Math.cos(snapshotShooterState.yaw) * Math.cos(snapshotShooterState.pitch)
    };
    const aimIsPlausible = [forward, snapshotForward].some((candidate) =>
      direction.x * candidate.x + direction.y * candidate.y + direction.z * candidate.z >= Math.cos(.3));
    if (!aimIsPlausible) return;
    const targetState = stateAt(target, snapshotAt, now);
    const targetLean = targetState.lean || 0;
    const targetBase = targetState.y - Math.abs(targetLean) * .12 - (targetState.crouched ? 1.05 : 1.8);
    const distance = rayBox(origin, direction, {
      x0: targetState.x + Math.cos(targetState.yaw) * targetLean * .7 - .45, x1: targetState.x + Math.cos(targetState.yaw) * targetLean * .7 + .45,
      y0: targetBase + .05, y1: targetBase + (targetState.crouched ? 1.7 : 2),
      z0: targetState.z - Math.sin(targetState.yaw) * targetLean * .7 - .35, z1: targetState.z - Math.sin(targetState.yaw) * targetLean * .7 + .35
    });
    const damage = Number(message.damage);
    const sniper = hasActiveSniper(player, shooterState);
    const magnum = shooterState.activeSlot === "secondary" && kit.secondary === "magnum";
    if (!Number.isFinite(distance) || (!sniper && distance > 100) || !Number.isFinite(damage) || (flamethrower && distance > flamethrowerRange)) return;
    if (groupedWeapon) {
      if (volley) player.shotgunVolley.count++;
      else player.shotgunVolley = { id: groupedWeapon, started: now, count: 1 };
    }
    if (!volley) player.lastShotAt = now;
    if (flamethrower) player.lastFlameShotAt = now;
    const shieldDistance = sniper ? Infinity : nearestShieldHit(match, player, origin, direction, distance, snapshotAt, now);
    if (Number.isFinite(shieldDistance)) {
      relayShieldImpact(match, player, origin, direction, shieldDistance, true);
      return;
    }
    const instantHeadshot = isInstantHeadshotWeapon(player, kit, shooterState) && uncoveredHeadHit(targetState, origin, direction);
    if (volley && activeWeaponId !== "burst3" && !instantHeadshot) return;
    if (instantHeadshot) {
      applyDamage(match, player, target, target.health);
      return;
    }
    if (flamethrower) {
      if (fireImmune(target) || (target.immuneUntil || 0) > now) return;
      applyDamage(match, player, target, flamethrowerDamage);
      const exposure = target.flamethrowerExposure;
      target.flamethrowerExposure = exposure && exposure.attackerId === player.id && now - exposure.lastAt <= 1100
        ? { attackerId: player.id, count: exposure.count + 1, lastAt: now }
        : { attackerId: player.id, count: 1, lastAt: now };
      if (target.flamethrowerExposure.count >= 4 && !target.burning) {
        target.flamethrowerExposure = null;
        ignitePlayer(match, player, target, now);
      }
      return;
    }
    const appliedDamage = activeWeaponId === "slug-v" ? 90 :
      activeWeaponId === "loudwatch" ? Math.min(12, Math.max(1, damage)) :
        activeWeaponId === "cougar-blade" ? 100 :
          sniper && activeWeaponId === "longwatch" ? 75 : magnum ? 25 : Math.min(55, Math.max(1, damage));
    applyDamage(match, player, target, appliedDamage);
    return;
  }
  if (message.type === "paint" && player.matchId) {
    const match = matches.get(player.matchId);
    if (!match || match.phase === "over" || player.health <= 0 ||
        !Array.isArray(message.point) || message.point.length !== 3 || !message.point.every(Number.isFinite) ||
        !Array.isArray(message.normal) || message.normal.length !== 3 || !message.normal.every(Number.isFinite) ||
        !paintAllowed(message.color, player) || !Number.isFinite(message.size)) return;
    const limit = match.map === "harbor" ? 240 : 150;
    if (message.point.some((v) => Math.abs(v) > limit) || Math.abs(Math.hypot(...message.normal) - 1) > .01) return;
    const target = players.get(String(message.targetId || ""));
    const targetId = target?.matchId === player.matchId && target.state &&
      Math.hypot(target.state.x - message.point[0], target.state.y - message.point[1], target.state.z - message.point[2]) < 3 ? target.id : null;
    const suppliedAnchor = message.targetAnchor;
    const targetAnchor = targetId && Array.isArray(suppliedAnchor) && suppliedAnchor.length === 3 && suppliedAnchor.every(Number.isFinite) &&
      Math.hypot(suppliedAnchor[0] - target.state.x, suppliedAnchor[1] - target.state.y, suppliedAnchor[2] - target.state.z) < 3
      ? suppliedAnchor : targetId ? [target.state.x, target.state.y, target.state.z] : null;
    relayToMatch(match, player, { type: "paint", point: message.point, normal: message.normal, color: message.color,
      paintSkin: weaponSkins.has(message.paintSkin) ? message.paintSkin : "none",
      size: Math.max(.04, Math.min(.7, message.size)), targetId, targetAnchor });
    return;
  }
  if (message.type === "paint_pour" && player.matchId) {
    const match = matches.get(player.matchId), state = player.state;
    const kit = playerLoadout(player);
    const now = Date.now(), id = String(message.id || "").slice(0, 48);
    if (!match || match.phase !== "live" || player.health <= 0 || !state || player.operatorId !== "pyromaniac" ||
        kit?.gadget !== "paint-can" || state.activeSlot !== "gadget" || !id ||
        !Number.isFinite(player.paintCanRemaining) || player.paintCanRemaining < .5 ||
        now - (player.lastPaintPourAt || 0) < 100 ||
        ![message.x, message.y, message.z].every(Number.isFinite)) return;
    const limit = match.map === "harbor" ? 240 : 150;
    const feet = state.y - (state.crouched ? 1.05 : 1.8);
    if (Math.abs(message.x) > limit || Math.abs(message.z) > limit || Math.abs(message.y) > 40 ||
        Math.hypot(message.x - state.x, message.z - state.z) > 8 || Math.abs(message.y - feet) > 3) return;
    match.paintPuddles ||= new Map();
    for (const [spillId, spill] of match.paintPuddles) {
      if (spill.expiresAt <= now) match.paintPuddles.delete(spillId);
    }
    const spill = match.paintPuddles.get(id);
    if (spill && (spill.ownerId !== player.id || spill.burningUntil > now)) return;
    if (!spill && match.paintPuddles.size >= 600) return;
    player.lastPaintPourAt = now;
    player.paintCanRemaining -= .5;
    const point = { x: message.x, y: message.y, z: message.z };
    if (spill) {
      spill.points ||= [{ x: spill.x, y: spill.y, z: spill.z }];
      const last = spill.points.at(-1);
      if (spill.points.length < 200 && Math.hypot(point.x - last.x, point.y - last.y, point.z - last.z) > .15)
        spill.points.push(point);
      spill.x = point.x; spill.y = point.y; spill.z = point.z;
      spill.expiresAt = now + 30000;
      relayToMatch(match, player, { type: "paint_spill_update", id, ...point, expiresAt: spill.expiresAt });
    } else {
      const created = { id, ownerId: player.id, ...point, points: [point], color: "#d6dad2",
        expiresAt: now + 30000, burningUntil: 0 };
      match.paintPuddles.set(id, created);
      relayToMatch(match, player, { type: "paint_spill", ...created });
    }
    const burningNeighbor = [...match.paintPuddles.values()].find((candidate) =>
      candidate !== spill && candidate.burningUntil > now && candidate.expiresAt > now && paintSpillsTouch(spill || match.paintPuddles.get(id), candidate));
    if (burningNeighbor) ignitePaintSpill(match, spill || match.paintPuddles.get(id), players.get(burningNeighbor.ignitedBy) || player, now);
    return;
  }
  if (message.type === "paint_ignite" && player.matchId) {
    const match = matches.get(player.matchId), state = player.state;
    const kit = playerLoadout(player);
    const now = Date.now(), spill = match?.paintPuddles?.get(String(message.id || ""));
    if (!match || match.phase !== "live" || player.health <= 0 || !state || player.operatorId !== "pyromaniac" ||
        kit?.primary !== "f451" || state.activeSlot !== "primary" || !spill || spill.expiresAt <= now ||
        spill.burningUntil > now || now - (player.lastPaintIgniteAt || 0) < 200) return;
    const forward = { x: Math.sin(state.yaw) * Math.cos(state.pitch), y: Math.sin(state.pitch),
      z: Math.cos(state.yaw) * Math.cos(state.pitch) };
    const aimed = paintSpillPoints(spill).some((point) => {
      const dx = point.x - state.x, dy = point.y - state.y, dz = point.z - state.z;
      const distance = Math.hypot(dx, dy, dz);
      return distance <= flamethrowerRange && distance >= .1 &&
        (dx * forward.x + dy * forward.y + dz * forward.z) / distance >= Math.cos(.65);
    });
    if (!aimed) return;
    player.lastPaintIgniteAt = now;
    ignitePaintSpill(match, spill, player, now);
    return;
  }
  if (message.type === "interact" && player.matchId) {
    player.interact = message.holding === true && typeof message.id === "string" ? message.id.slice(0, 48) : null;
    return;
  }
  if (message.type === "shield_impact" && player.matchId) {
    const match = matches.get(player.matchId), now = Date.now(), aim = message.direction || {};
    if (!match || match.phase !== "live" || player.health <= 0 || hasActiveSniper(player) || now - player.lastShieldImpactAt < 70) return;
    const length = Math.hypot(aim.x, aim.y, aim.z);
    if (!Number.isFinite(length) || length < .9 || length > 1.1) return;
    const direction = { x: aim.x / length, y: aim.y / length, z: aim.z / length };
    const state = player.state, cp = Math.cos(state.pitch);
    if (direction.x * Math.sin(state.yaw) * cp + direction.y * Math.sin(state.pitch) +
        direction.z * Math.cos(state.yaw) * cp < Math.cos(.3)) return;
    const lean = state.lean || 0;
    const origin = { x: state.x + Math.cos(state.yaw) * lean * .7, y: state.y - Math.abs(lean) * .12,
      z: state.z - Math.sin(state.yaw) * lean * .7 };
    const distance = nearestShieldHit(match, player, origin, direction, 100);
    if (!Number.isFinite(distance)) return;
    player.lastShieldImpactAt = now;
    relayShieldImpact(match, player, origin, direction, distance);
    return;
  }
  if (message.type === "drone_hit" && player.matchId) {
    const match = matches.get(player.matchId), now = Date.now();
    const owner = players.get(String(message.ownerId || "")), slot = message.slot;
    if (!match || match.phase !== "live" || player.health <= 0 || !owner || owner.matchId !== player.matchId ||
        owner.team === player.team || owner.health <= 0 || now - player.lastShotAt < 70) return;
    const drone = slot === "camera" ? owner.state.droneState :
      Number.isInteger(slot) ? owner.state.companions?.find((entry) => entry.slot === slot) : null;
    if (!drone) return;
    const aim = message.direction || {}, length = Math.hypot(aim.x, aim.y, aim.z);
    if (!Number.isFinite(length) || length < .9 || length > 1.1) return;
    const direction = { x: aim.x / length, y: aim.y / length, z: aim.z / length };
    const state = player.state, cp = Math.cos(state.pitch), lean = state.lean || 0;
    if (direction.x * Math.sin(state.yaw) * cp + direction.y * Math.sin(state.pitch) +
        direction.z * Math.cos(state.yaw) * cp < Math.cos(.3)) return;
    const origin = { x: state.x + Math.cos(state.yaw) * lean * .7, y: state.y - Math.abs(lean) * .12,
      z: state.z - Math.sin(state.yaw) * lean * .7 };
    const distance = rayBox(origin, direction, { x0: drone.x - .58, x1: drone.x + .58,
      y0: drone.y - .15, y1: drone.y + .3, z0: drone.z - .58, z1: drone.z + .58 });
    if (!Number.isFinite(distance) || distance > 100 || (!hasActiveSniper(player) && shieldBlocks(match, player, origin, direction, distance))) return;
    player.lastShotAt = now;
    if (slot === "camera") { owner.cameraDroneDestroyed = true; owner.state.droneState = null; }
    else {
      owner.destroyedDrones.add(slot);
      owner.state.companions = owner.state.companions.filter((entry) => entry.slot !== slot);
      if (slot === 1) owner.droneLock = null;
    }
    const event = { type: "drone_destroyed", ownerId: owner.id, slot, x: drone.x, y: drone.y, z: drone.z };
    for (const id of match.players) sendPlayer(players.get(id), event);
    return;
  }
  if (message.type === "drone_attack" && player.matchId) {
    const match = matches.get(player.matchId);
    const now = Date.now();
    const target = players.get(String(message.targetId || ""));
    const lock = player.droneLock, drone = player.state?.companions?.find((entry) => entry.slot === 1);
    if (!match || match.phase !== "live" || player.health <= 0 || player.operatorId !== "mr-m" || !drone || !target ||
        target.matchId !== player.matchId || target.team === player.team || target.health <= 0 ||
        !lock || lock.targetId !== target.id || drone.targetId !== target.id || now - lock.since < 2000 ||
        now - lock.lastSeen > 300 || now - player.lastDroneShotAt < 200 ||
        Math.hypot(target.state.x - drone.x, target.state.y - drone.y, target.state.z - drone.z) > 24) return;
    player.lastDroneShotAt = now;
    const aim = { x: target.state.x - drone.x, y: target.state.y - .5 - drone.y, z: target.state.z - drone.z };
    const distance = Math.hypot(aim.x, aim.y, aim.z);
    if (distance <= 0) return;
    const direction = { x: aim.x / distance, y: aim.y / distance, z: aim.z / distance };
    const hit = nearestShieldHit(match, player, drone, direction, distance);
    const end = Number.isFinite(hit) ? hit : distance;
    const shot = { type: "drone_shot", origin: [drone.x, drone.y, drone.z],
      point: [drone.x + direction.x * end, drone.y + direction.y * end, drone.z + direction.z * end], blocked: Number.isFinite(hit),
      paint: validPaint(player.state.dronePaint, player), targetId: target.id, targetAnchor: [target.state.x, target.state.y, target.state.z] };
    for (const id of match.players) sendPlayer(players.get(id), shot);
    if (Number.isFinite(hit)) return;
    applyDamage(match, player, target, 4);
    return;
  }
  if (message.type === "throw" && player.matchId) {
    const match = matches.get(player.matchId);
    if (!match || match.phase === "over" || player.health <= 0 ||
        !["frag", "blast", "flash", "smoke", "toxic", "claymore", "molotov"].includes(message.kind)) return;
    const kit = playerLoadout(player);
    if (message.kind === "molotov" && kit.equipment !== "molotov") return;
    if (["blast", "toxic"].includes(message.kind) && kit.equipment !== message.kind) return;
    const id = String(message.id || "").slice(0, 48);
    if (!id || match.projectiles.has(id) || [...match.projectiles.values()].filter((entry) => entry.owner === player.id).length >= 12) return;
    const tornado = ["smoke", "toxic"].includes(message.kind) && player.operatorId === "mr-l";
    const paint = validPaint(message.paint, player);
    const positionLimit = match.map === "harbor" ? 240 : 150;
    const x = finite(message.x, positionLimit), y = finite(message.y, 40), z = finite(message.z, positionLimit);
    const mine = message.kind === "claymore" && message.mine === true;
    match.projectiles.set(id, { owner: player.id, kind: message.kind, tornado, paint, x, y, z, mine });
    relayToMatch(match, player, { type: "throw", id, kind: message.kind, lit: message.kind === "molotov", tornado, paint, x, y, z, vx: finite(message.vx, 40), vy: finite(message.vy, 40), vz: finite(message.vz, 40), fuse: finite(message.fuse, 120), mine });
    return;
  }
  if (message.type === "mine_hit" && player.matchId) {
    const match = matches.get(player.matchId), id = String(message.id || "");
    const mine = match?.projectiles.get(id), state = player.state;
    const kit = playerLoadout(player);
    const weaponId = ["primary", "secondary", "breaching"].includes(state?.activeSlot) ? kit?.[state.activeSlot] : null;
    const now = Date.now(), snapshotAt = Number(message.snapshotAt), snapshotShooterState = stateAt(player, snapshotAt, now);
    const aim = message.direction || {}, length = Math.hypot(aim.x, aim.y, aim.z);
    if (!match || match.phase !== "live" || player.health <= 0 || !mine?.mine || mine.kind !== "claymore" ||
        !weaponId || weaponId !== message.weaponId || ["hammer", "sledgehammer", "karambit"].includes(weaponId) ||
        now - player.lastShotAt < 60 || !Number.isFinite(length) || length < .9 || length > 1.1) return;
    const direction = { x: aim.x / length, y: aim.y / length, z: aim.z / length };
    const forwards = [state, snapshotShooterState].map((candidate) => ({
      x: Math.sin(candidate.yaw) * Math.cos(candidate.pitch),
      y: Math.sin(candidate.pitch),
      z: Math.cos(candidate.yaw) * Math.cos(candidate.pitch)
    }));
    if (!forwards.some((forward) => direction.x * forward.x + direction.y * forward.y + direction.z * forward.z >= Math.cos(.3))) return;
    const lean = state.lean || 0;
    const origin = {
      x: state.x + Math.cos(state.yaw) * lean * .7,
      y: state.y - Math.abs(lean) * .12,
      z: state.z - Math.sin(state.yaw) * lean * .7
    };
    const distance = rayBox(origin, direction, {
      x0: mine.x - .18, x1: mine.x + .18, y0: mine.y - .15, y1: mine.y + .15,
      z0: mine.z - .18, z1: mine.z + .18
    });
    if (!Number.isFinite(distance) || distance > 100) return;
    player.lastShotAt = now;
    match.projectiles.delete(id);
    const owner = players.get(mine.owner) || player;
    const explosion = { type: "explosion", id, kind: "claymore", tornado: false, paint: mine.paint,
      x: mine.x, y: mine.y, z: mine.z, from: player.id };
    for (const playerId of match.players) sendPlayer(players.get(playerId), explosion);
    const radius = blastRadius.claymore;
    for (const targetId of [...match.players]) {
      const target = players.get(targetId);
      if (!target || target.team === owner.team || target.health <= 0) continue;
      const targetDistance = Math.hypot(target.state.x - mine.x, target.state.y - 1 - mine.y, target.state.z - mine.z);
      if (targetDistance < radius) applyDamage(match, owner, target, Math.max(1, Math.round(130 * (1 - targetDistance / radius))));
    }
    for (const hostage of match.objectives) {
      if (hostage.kind !== "hostage" || !hostage.alive) continue;
      const targetDistance = Math.hypot(hostage.x - mine.x, hostage.y + .9 - mine.y, hostage.z - mine.z);
      if (targetDistance < radius) hostageHurt(match, owner, hostage, Math.max(1, Math.round(130 * (1 - targetDistance / radius))));
    }
    return;
  }
  if (message.type === "explode" && player.matchId) {
    const match = matches.get(player.matchId);
    const projectile = match?.projectiles.get(String(message.id || ""));
    if (!projectile || projectile.owner !== player.id || match.phase === "over") return;
    match.projectiles.delete(String(message.id));
    const positionLimit = match.map === "harbor" ? 240 : 150;
    const x = finite(message.x, positionLimit), y = finite(message.y, 40), z = finite(message.z, positionLimit);
    if (projectile.tornado) match.tornadoes.set(String(message.id), { id: String(message.id), x, y, z, toxic: projectile.kind === "toxic", startedAt: Date.now() });
    relayToMatch(match, player, { type: "explosion", id: String(message.id), kind: projectile.kind, tornado: projectile.tornado, paint: projectile.paint, x, y, z });
    if (projectile.kind === "molotov" && match.phase === "live") {
      match.fireZones ||= new Map();
      const now = Date.now();
      match.fireZones.set(String(message.id), { ownerId: player.id, x, z, radius: 4.5, expiresAt: now + fireZoneDuration, nextTickAt: now + fireTickInterval });
      for (const spill of match.paintPuddles?.values() || []) {
        if (spill.expiresAt > now && spill.burningUntil <= now &&
            paintPathDistance(x, z, paintSpillPoints(spill).map(({ x: pointX, z: pointZ }) => ({ x: pointX, z: pointZ }))) < 4.5)
          ignitePaintSpill(match, spill, player, now);
      }
    }
    const radius = blastRadius[projectile.kind];
    if (projectile.kind === "molotov" && match.phase === "live") {
      for (const targetId of [...match.players]) {
        const target = players.get(targetId);
        if (!target || target.team === player.team || target.health <= 0 || fireImmune(target) ||
            Math.hypot(target.state.x - x, target.state.z - z) >= 4.5) continue;
        applyDamage(match, player, target, 15);
        ignitePlayer(match, player, target, Date.now());
      }
      return;
    }
    if (projectile.kind === "toxic" && match.phase === "live") {
      match.toxicZones ||= new Map();
      match.toxicZones.set(String(message.id), { ownerId: player.id, x, z, radius: 5, expiresAt: Date.now() + 10000, nextTickAt: Date.now() + 500, exposure: new Map() });
    }
    if (!radius || match.phase !== "live") return;
    const blastPower = projectile.kind === "blast" ? 90 : 130;
    for (const targetId of [...match.players]) {
      const target = players.get(targetId);
      if (!target || target.team === player.team || target.health <= 0) continue;
      const distance = Math.hypot(target.state.x - x, target.state.y - 1 - y, target.state.z - z);
      if (distance < radius) applyDamage(match, player, target, Math.max(1, Math.round(blastPower * (1 - distance / radius))));
    }
    for (const hostage of match.objectives) {
      if (hostage.kind !== "hostage" || !hostage.alive) continue;
      const distance = Math.hypot(hostage.x - x, hostage.y + .9 - y, hostage.z - z);
      if (distance < radius) hostageHurt(match, player, hostage, Math.max(1, Math.round(blastPower * (1 - distance / radius))));
    }
    return;
  }
  if (message.type === "bar" && player.matchId) {
    const match = matches.get(player.matchId);
    if (!match || match.phase === "over" || player.health <= 0 || typeof message.op !== "string") return;
    const id = String(message.id || "").slice(0, 48);
    if (message.op === "place") {
      const fit = message.fit || {};
      if (![0, 2].includes(fit.ax) || !["n", "a0", "a1", "y0", "y1"].every((key) => Number.isFinite(fit[key]))) return;
      relayToMatch(match, player, { type: "bar", op: "place", id, fit: { ax: fit.ax, n: fit.n, a0: fit.a0, a1: fit.a1, y0: fit.y0, y1: fit.y1 } });
    } else if (message.op === "hit") {
      if (!Array.isArray(message.p) || message.p.length !== 3 || !message.p.every(Number.isFinite)) return;
      const src = String(message.src || "").slice(0, 12);
      const paint = src !== "hammer" && paintAllowed(message.paint, player) ? message.paint : null;
      relayToMatch(match, player, { type: "bar", op: "hit", id, p: message.p, radius: finite(message.radius, 5), power: finite(message.power, 5000), chip: message.chip === true, src, paint,
        paintSkin: paint && weaponSkins.has(message.paintSkin) ? message.paintSkin : "none" });
    } else if (message.op === "unsteel") {
      if (player.state.activeSlot !== "breaching" || playerLoadout(player).breaching !== "crowbar") return;
      const p = Array.isArray(message.p) && message.p.length === 3 && message.p.every(Number.isFinite) ? message.p : null;
      relayToMatch(match, player, { type: "bar", op: "unsteel", id, p });
    } else if (message.op === "repair" || message.op === "steel") {
      const p = Array.isArray(message.p) && message.p.length === 3 && message.p.every(Number.isFinite) ? message.p : null;
      const color = paintAllowed(message.color, player) ? message.color : "#d6dad2";
      relayToMatch(match, player, { type: "bar", op: message.op, id, p, color });
    }
    return;
  }
  if (message.type === "pickup" && player.matchId) {
    const match = matches.get(player.matchId);
    const drop = match?.drops?.get(String(message.dropId || ""));
    if (!drop || player.health <= 0 || match.phase === "over") return;
    if (Math.hypot(player.state.x - drop.x, player.state.z - drop.z) > 3) return;
    match.drops.delete(drop.id);
    if (drop.kind === "medkit") player.medkits = Math.min(3, player.medkits + 1);
    for (const id of match.players) sendPlayer(players.get(id), { type: "drop_taken", id: drop.id, kind: drop.kind, by: player.id });
    return;
  }
  if (message.type === "heal" && player.matchId) {
    const match = matches.get(player.matchId);
    const now = Date.now();
    if (!match || match.phase !== "live" || player.health <= 0 || player.health >= playerMaxHealth(player) || player.medkits <= 0 || now - player.lastHealAt < 1000) return;
    player.lastHealAt = now;
    player.medkits--;
    player.health = Math.min(playerMaxHealth(player), player.health + 50);
    for (const id of match.players) sendPlayer(players.get(id), { type: "player_healed", playerId: player.id, health: player.health });
    return;
  }
  if (message.type === "state" && player.matchId) {
    const now = Date.now();
    if (now - player.lastStateAt < 30 || player.health <= 0) return;
    const state = message.state || {};
    const number = (value, limit) => Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) : 0;
    const match = matches.get(player.matchId);
    const locked = match?.phase === "prep";
    const side = (value, reverse = false) => locked
      ? player.team === 1
        ? (reverse ? Math.max(value, barrierClampZ) : Math.min(value, -barrierClampZ))
        : (reverse ? Math.min(value, -barrierClampZ) : Math.max(value, barrierClampZ))
      : value;
    const positionLimit = match?.map === "harbor" ? 240 : 120;
    const xPosition = (value) => match?.map === "harbor" ? side(number(value, positionLimit), true) : number(value, positionLimit);
    const zPosition = (value) => match?.map === "harbor" ? number(value, positionLimit) : side(number(value, positionLimit));
    const body = {
      x: xPosition(state.x),
      y: number(state.y, 30),
      z: zPosition(state.z),
      yaw: number(state.yaw, Math.PI * 4),
      pitch: number(state.pitch, Math.PI / 2),
      crouched: state.crouched === true,
      lean: number(state.lean, 1)
    };
    const companions = [];
    if (player.operatorId === "mr-m" && Array.isArray(state.companions)) {
      const modes = ["scanner", "attacker", "scanner"];
      const seen = new Set();
      for (let i = 0; i < Math.min(state.companions.length, modes.length); i++) {
        const entry = state.companions[i];
        const slot = entry?.slot === undefined ? i : entry.slot;
        if (!entry || !Number.isInteger(slot) || slot < 0 || slot >= modes.length || seen.has(slot) ||
            player.destroyedDrones.has(slot) || entry.mode !== modes[slot] || ![entry.x, entry.y, entry.z, entry.yaw].every(Number.isFinite) ||
            Math.hypot(entry.x - body.x, entry.y - body.y, entry.z - body.z) > 4) continue;
        seen.add(slot);
        const target = slot === 1 ? players.get(String(entry.targetId || "")) : null;
        const targetId = target && target.matchId === player.matchId && target.team !== player.team && target.health > 0 &&
          Math.hypot(entry.x - target.state.x, entry.y - target.state.y, entry.z - target.state.z) <= 24 ? target.id : null;
        companions.push({ x: xPosition(entry.x), y: number(entry.y, 30), z: zPosition(entry.z),
          yaw: number(entry.yaw, Math.PI * 4), mode: modes[slot], slot, targetId });
      }
    }
    const targetId = matches.get(player.matchId)?.phase === "live" ? companions.find((entry) => entry.slot === 1)?.targetId : null;
    if (!targetId) player.droneLock = null;
    else if (!player.droneLock || player.droneLock.targetId !== targetId || now - player.droneLock.lastSeen > 300)
      player.droneLock = { targetId, since: now, lastSeen: now };
    else player.droneLock.lastSeen = now;
    const activeSlot = ["primary", "secondary", "gadget", "equipment", "breaching"].includes(state.activeSlot) ? state.activeSlot : null;
    player.state = {
      ...body,
      equippedPaint: validPaint(state.equippedPaint, player),
      sidearmPaint: validPaint(state.sidearmPaint, player),
      dronePaint: validPaint(state.dronePaint, player),
      hat: Object.values(playerLoadout(player)).includes("cougar-blade") ? "ballistic" :
        ["none", "cap", "beanie", "helmet"].includes(state.hat) || rankRewardAllowed(player, rankHats.indexOf(state.hat)) ? state.hat : "none",
      rankDivision: Math.floor((player.rankPoints || 0) / 100),
      paintSkin: weaponSkins.has(state.paintSkin) ? state.paintSkin : "none",
      equippedSkin: weaponSkins.has(state.equippedSkin) ? state.equippedSkin : "none",
      equippedKeychain: weaponKeychains.has(state.equippedKeychain) ? state.equippedKeychain : "none",
      equippedFinish: validFinish(state.equippedFinish, player),
      sidearmSkin: weaponSkins.has(state.sidearmSkin) ? state.sidearmSkin : "none",
      sidearmKeychain: weaponKeychains.has(state.sidearmKeychain) ? state.sidearmKeychain : "none",
      sidearmFinish: validFinish(state.sidearmFinish, player),
      droneFinish: validFinish(state.droneFinish, player),
      cameraDroneFinish: validFinish(state.cameraDroneFinish, player),
      rotorAngle: activeSlot && playerLoadout(player)[activeSlot] === "horn-chopper-2000" ? number(state.rotorAngle, Math.PI * 2) : 0,
      companions,
      droneState: !player.cameraDroneDestroyed && state.droneState && typeof state.droneState === "object" ? {
        x: number(state.droneState.x, positionLimit),
        y: number(state.droneState.y, 30),
        z: number(state.droneState.z, positionLimit),
        yaw: number(state.droneState.yaw, Math.PI * 4),
        pitch: number(state.droneState.pitch, Math.PI / 2),
        mode: ["scanner", "attacker", "camera"].includes(state.droneState.mode) ? state.droneState.mode : null
      } : null,
      activeSlot,
      equippedItem: activeSlot ? playerLoadout(player)[activeSlot] : null,
      marked: Object.values(playerLoadout(player)).includes("cougar-blade") || (player.markedUntil || 0) > now,
      shieldActive: hasActiveShield(player, state)
    };
    player.stateHistory ||= [];
    player.stateHistory.push({ at: now, state: player.state });
    while (player.stateHistory.length > 1 && (player.stateHistory.length > 16 || now - player.stateHistory[0].at > 500))
      player.stateHistory.shift();
    player.lastStateAt = now;
  }
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  if (url.pathname === "/healthz") { response.writeHead(200, { "Content-Type": "text/plain" }).end("ok"); return; }
  const relativePath = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const filePath = path.resolve(root, `.${relativePath}`);
  if (filePath !== root && !filePath.startsWith(root + path.sep)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) { response.writeHead(404).end("Not found"); return; }
    response.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-cache" });
    fs.createReadStream(filePath).pipe(response);
  });
});

const webSockets = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/ws") { socket.destroy(); return; }
  socket.setNoDelay(true);
  webSockets.handleUpgrade(request, socket, head, (client) => webSockets.emit("connection", client));
});

webSockets.on("connection", (socket) => {
  socket.isAlive = true;
  socket.on("pong", () => { socket.isAlive = true; });
  const player = {
    id: crypto.randomUUID(),
    name: `OPERATOR_${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
    operatorId: "mr-m",
    operatorLoadout: { ...operatorKits["mr-m"] },
    customLoadout: { primary: "mk18", secondary: "p45", breaching: "sledgehammer", gadget: "drone", equipment: "frag" },
    socket,
    partyCode: null,
    queuedMode: null,
    lobbyId: null,
    matchId: null,
    team: null,
    kills: 0,
    deaths: 0,
    health: 100,
    spawn: null,
    lastShotAt: 0,
    lastShieldImpactAt: 0,
    state: { x: -30, y: 1.8, z: 0, yaw: Math.PI / 2, pitch: 0, crouched: false, lean: 0, droneState: null },
    lastStateAt: 0
  };
  players.set(player.id, player);
  sendPlayer(player, { type: "welcome", playerId: player.id, name: player.name });
  broadcastOnline();
  broadcastSafeGames();
  socket.on("message", (data) => handleMessage(player, data.toString()));
  socket.on("close", () => removePlayer(player));
  socket.on("error", () => removePlayer(player));
});

setInterval(() => {
  const now = Date.now();
  for (const match of [...matches.values()]) {
    advanceMatch(match, now);
    if (!matches.has(match.id)) continue;
    tickFireEffects(match, now);
    const roster = [...match.players].map((id) => players.get(id)).filter(Boolean).map((player) => ({
      id: player.id,
      name: player.name,
      team: player.team,
      operatorId: player.operatorId,
      kills: player.kills,
      deaths: player.deaths,
      health: player.health,
      burning: Boolean(player.burning && player.burning.until > now),
      state: player.state
    }));
    for (const [id, tornado] of match.tornadoes) if (now - tornado.startedAt >= 16000) match.tornadoes.delete(id);
    const tornadoes = [...match.tornadoes.values()].map(({ id, x, y, z, toxic, startedAt }) => ({ id, x, y, z, toxic, age: (now - startedAt) / 1000 }));
    const snapshot = JSON.stringify({ type: "snapshot", ...matchInfo(match), serverTime: now,
      phaseMs: Number.isFinite(match.phaseEnd) ? Math.max(0, match.phaseEnd - now) : 0, players: roster, tornadoes });
    for (const id of match.players) {
      const player = players.get(id);
      if (player?.socket.readyState === WebSocket.OPEN && player.socket.bufferedAmount <= 64 * 1024) player.socket.send(snapshot);
    }
  }
}, 1000 / 30).unref();

server.listen(port, "0.0.0.0", () => console.log(`Cougar Six server listening on http://0.0.0.0:${port}`));
setInterval(() => {
  for (const player of players.values()) {
    if (!player.socket.isAlive) { player.socket.terminate(); continue; }
    player.socket.isAlive = false;
    player.socket.ping();
  }
}, 25000).unref();
