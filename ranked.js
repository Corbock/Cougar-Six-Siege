const crypto = require("node:crypto");

const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const configured = Boolean(url && key);

async function rpc(name, body) {
  if (!configured) throw new Error("Ranked storage is not configured on the server.");
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Ranked storage ${name} failed (${response.status}): ${await response.text()}`);
  return response.json();
}

function playerKey(token) {
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/i.test(token)) throw new Error("Invalid ranked player identity.");
  return crypto.createHash("sha256").update(token).digest("hex");
}

module.exports = {
  configured,
  playerKey,
  profile: (id, name) => rpc("canyon_profile", { p_id: id, p_name: name }),
  leaderboard: (metric) => rpc("canyon_leaderboard", { p_metric: metric }),
  result: (matchId, winner, participants) => rpc("canyon_match_result", {
    p_match_id: matchId, p_winner: winner, p_players: participants
  })
};
