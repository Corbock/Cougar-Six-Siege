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

test("operator weapon variants persist across refreshes and operator switches", () => {
  const stored = {};
  const localStorage = { getItem: (key) => stored[key] || null,
    setItem: (key, value) => { stored[key] = value; }, removeItem: (key) => { delete stored[key]; } };
  const setup = section("    const loadoutSlots = [", "    function renderLoadout() {");
  const select = section("    function selectOperator(id, notifyServer = true) {", "    function setSection(section) {");
  function client() {
    const sent = [];
    const context = { localStorage, sent, document: { querySelector: () => ({}) } };
    vm.runInNewContext(`${setup}
      const multiplayer = { socket: { readyState: 1, send: (message) => sent.push(JSON.parse(message)) } };
      const weaponSelectable = (item) => (!item.rarePack || ["horn-chopper-2000", "lunchbox", "dualies"].includes(item.id)) &&
        !(selectedOperatorId === "ms-c" && item.id === "dualies");
      const inspector = {}, operators = [], activeSection = "PLAY";
      const customOf = () => ({}), saveCustom = () => {}, renderLoadout = () => {};
      ${select}
      globalThis.select = selectOperator;
      globalThis.choose = (slotId, itemId) => {
        const slot = loadoutSlots.find((entry) => entry.id === slotId);
        setLoadoutItem(slot, slot.items.find((item) => item.id === itemId));
        persistLoadout();
      };
      globalThis.kit = () => ({ ...loadout });
    `, context);
    return context;
  }
  const first = client();
  first.select("mr-m");
  first.choose("primary", "horn-chopper-2000");
  first.select("ms-a");
  first.choose("breaching", "lunchbox");
  first.select("mr-m");
  assert.equal(first.kit().primary, "horn-chopper-2000");
  assert.equal(first.sent.at(-1).loadout.primary, "horn-chopper-2000");

  const refreshed = client();
  refreshed.select("mr-m");
  assert.equal(refreshed.kit().primary, "horn-chopper-2000");
  refreshed.select("ms-a");
  assert.equal(refreshed.kit().primary, "vector");
  assert.equal(refreshed.kit().breaching, "lunchbox");
  refreshed.select("custom");
  refreshed.choose("primary", "burst3");
  refreshed.select("mr-m");
  refreshed.select("custom");
  assert.equal(refreshed.kit().primary, "burst3");

  stored["c6-operator-loadouts"] = JSON.stringify({
    "mr-m": { primary: "mk18", breaching: "crowbar" },
    "ms-c": { secondary: "dualies" }
  });
  const invalid = client();
  invalid.select("mr-m");
  assert.equal(invalid.kit().primary, "vector");
  assert.equal(invalid.kit().breaching, "sledgehammer");
  invalid.select("ms-c");
  assert.equal(invalid.kit().secondary, "p45");
});

test("each unique match victory grants and saves exactly one Armory Pack", () => {
  const context = {};
  const award = section("    function awardArmoryPack(status, notice) {", "    packOpenButton.addEventListener");
  vm.runInNewContext(`
    let packs = 0;
    const rewardedMatches = new Set();
    let saves = 0, renders = 0, notices = 0;
    const saveArmory = () => { saves++; return true; };
    const renderArmory = () => renders++;
    const showToast = () => notices++;
    ${award}
    globalThis.award = awardMatchPack;
    globalThis.state = () => ({ packs, rewarded: [...rewardedMatches], saves, renders, notices });
  `, context);

  context.award("match-1");
  context.award("match-1");
  context.award("match-2");
  context.award("");

  assert.deepEqual({ ...context.state(), rewarded: [...context.state().rewarded] }, {
    packs: 2, rewarded: ["match-1", "match-2"], saves: 2, renders: 2, notices: 2
  });
});

test("pack reward pool excludes only camos already unlocked from packs", () => {
  const context = {
    packPairs: ["mk18:night-digital", "mk18:ember", "operator:night-digital", "vector:night-digital"],
    skins: [{ id: "night-digital" }, { id: "ember" }],
    ownedWraps: new Set(["mk18:night-digital", "vector:night-digital"]),
    skinUnlockKey: (weaponId, skinId) => `${weaponId}:${skinId}`,
    playerPaintUnlockKey: (skinId) => `operator:${skinId}`,
    skinUnlocked: (skin, weaponId) => context.ownedWraps.has(weaponId === "operator" ?
      context.playerPaintUnlockKey(skin.id) : context.skinUnlockKey(weaponId, skin.id))
  };
  const pool = section("    function packRewardPool() {", "    function openArmoryPack()");
  vm.runInNewContext(`${pool}\nglobalThis.getPool = packRewardPool;`, context);
  assert.deepEqual([...context.getPool()], ["mk18:ember", "operator:night-digital"]);
});

test("packs include every paint, finish, and keychain reward but exclude factory defaults", () => {
  const context = {
    packWeapons: [{ id: "mk18" }],
    loadoutSlots: [],
    skins: [{ id: "digital" }],
    paintColors: [{ id: "standard", free: true }, { id: "blue" }, { id: "rank-gold", rankNeed: 600 }],
    finishes: [{ id: "blackout", free: true }, { id: "desert" }, { id: "rank-gold", rankNeed: 600 }],
    keychains: [{ id: "none" }, { id: "tag" }, { id: "rank-emblem", free: true }]
  };
  const pairs = section("    const skinUnlockKey =", "    let armorySave =");
  vm.runInNewContext(`${pairs}\nglobalThis.pairs = packPairs;`, context);
  assert.deepEqual([...context.pairs], [
    "mk18:digital", "operator:digital", "paint:blue", "finish:desert", "keychain:tag", "weapon:karambit"
  ]);
});

test("new wraps are available for every weapon and operator paint", () => {
  const skinsSource = section("    const skins = [", "    const faceSkin =");
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const pairs = section("    const skinUnlockKey =", "    let armorySave =");
  const context = {
    paintColors: [], finishes: [], keychains: [],
    skinUnlockKey: (weaponId, skinId) => `${weaponId}:${skinId}`,
    playerPaintUnlockKey: (skinId) => `operator:${skinId}`,
    weaponRewardKey: (id) => `weapon:${id}`, karambitRewardKey: "weapon:karambit"
  };
  vm.runInNewContext(`${skinsSource}\nglobalThis.skins = skins;`, context);
  const serverSource = fs.readFileSync("server.js", "utf8");
  const serverSkinDeclaration = serverSource.match(/const weaponSkins = new Set\(\[[\s\S]*?\]\);/);
  assert.ok(serverSkinDeclaration, "Server skin allowlist must exist");
  const serverSkins = vm.runInNewContext(`${serverSkinDeclaration[0]}\nweaponSkins`);
  vm.runInNewContext(`${slots}\nconst packWeapons = [...new Map(loadoutSlots.flatMap((slot) => slot.items)
    .filter((item) => item.dmg).map((item) => [item.id, item])).values()];\n${pairs}\nglobalThis.packWeapons = packWeapons;\nglobalThis.packPairs = packPairs;`, context);

  const newSkins = ["copperhead", "cold-front", "afterimage", "verdant-circuit", "night-watch"];
  for (const id of newSkins) {
    const skin = context.skins.find((entry) => entry.id === id);
    assert.ok(skin, `${id} must be registered`);
    assert.ok(fs.existsSync(skin.src), `${skin.src} must exist`);
    assert.ok(serverSkins.has(id), `${id} must be accepted in multiplayer`);
    assert.ok(context.packPairs.includes(`operator:${id}`), `${id} must be available as operator paint`);
    for (const weapon of context.packWeapons)
      assert.ok(context.packPairs.includes(`${weapon.id}:${id}`), `${id} must be available for ${weapon.id}`);
  }
  assert.ok(context.packWeapons.some((item) => item.id === "karambit"), "Karambit must support wraps");
});

test("each rare weapon variant has exactly one Armory reward key", () => {
  const slots = section("    const loadoutSlots = [", "    const operatorRoster =");
  const pairs = section("    const skinUnlockKey =", "    let armorySave =");
  const context = { skins: [], paintColors: [], finishes: [], keychains: [],
    skinUnlockKey: (weaponId, skinId) => `${weaponId}:${skinId}`,
    playerPaintUnlockKey: (skinId) => `operator:${skinId}`,
    weaponRewardKey: (id) => `weapon:${id}`, karambitRewardKey: "weapon:karambit" };
  vm.runInNewContext(`${slots}\nconst packWeapons = [];\n${pairs}
    globalThis.rareIds = [...new Set(loadoutSlots.flatMap((slot) => slot.items)
      .filter((item) => item.rarePack).map((item) => item.id))];
    globalThis.weaponRewards = packPairs.filter((key) => key.startsWith("weapon:"));`, context);
  assert.equal(new Set([...context.weaponRewards]).size, context.weaponRewards.length);
  assert.deepEqual([...context.weaponRewards].sort(), [...context.rareIds.map((id) => `weapon:${id}`), "weapon:karambit"].sort());
});

test("CORBOK in the Armory unlocks and saves every weapon variant only", () => {
  const saved = [], rendered = [], notices = [], listeners = {};
  const code = section("    const armoryTestCodes =",
    "    document.addEventListener(\"keydown\", handleArmoryTestCode);") +
    "    document.addEventListener(\"keydown\", handleArmoryTestCode);";
  const context = {
    activeSection: "PACKS",
    packPairs: ["weapon:dualies", "weapon:karambit", "mk18:ember", "paint:blue"],
    ownedWraps: new Set(["weapon:dualies", "mk18:ember"]),
    packStatusText: "",
    saveArmory: () => saved.push(true),
    renderArmory: () => rendered.push(true),
    showToast: (message) => notices.push(message),
    document: { addEventListener: (type, listener) => { listeners[type] = listener; } }
  };
  vm.runInNewContext(`${code}\nglobalThis.press = handleArmoryTestCode;`, context);
  const type = (value) => [...value].forEach((key) => context.press({ key, repeat: false }));

  context.activeSection = "LOADOUT";
  type("CORBOK");
  assert.deepEqual([...context.ownedWraps].sort(), ["mk18:ember", "weapon:dualies"]);
  context.activeSection = "PACKS";
  type("corbok");
  assert.deepEqual([...context.ownedWraps].sort(), ["mk18:ember", "weapon:dualies", "weapon:karambit"]);
  assert.equal(context.packStatusText, "TEST UNLOCK: all weapon variants unlocked.");
  assert.equal(saved.length, 1);
  assert.equal(rendered.length, 1);
  assert.deepEqual(notices, ["ALL WEAPON VARIANTS UNLOCKED FOR TESTING"]);
  assert.equal(typeof listeners.keydown, "function");
});

test("WRAPSSS in the Armory unlocks every wrap and cosmetic and saves test access", () => {
  const saved = [], rendered = [], notices = [], listeners = {};
  const code = section("    const armoryTestCodes =", "    document.addEventListener(" + '"keydown", handleArmoryTestCode);') +
    '    document.addEventListener("keydown", handleArmoryTestCode);';
  const context = {
    activeSection: "PACKS",
    packPairs: ["weapon:karambit", "mk18:ember", "operator:ember", "paint:blue", "finish:desert", "keychain:tag"],
    ownedWraps: new Set(), armoryTestUnlock: false, packStatusText: "",
    saveArmory: () => saved.push(true), renderArmory: () => rendered.push(true),
    showToast: (message) => notices.push(message),
    document: { addEventListener: (type, listener) => { listeners[type] = listener; } }
  };
  vm.runInNewContext(`${code}\nglobalThis.press = handleArmoryTestCode;`, context);
  const type = (value) => [...value].forEach((key) => context.press({ key, repeat: false }));

  context.activeSection = "LOADOUT";
  type("wrapsss");
  assert.equal(context.armoryTestUnlock, false);
  context.activeSection = "PACKS";
  type("wrapsss");
  assert.deepEqual([...context.ownedWraps].sort(), [...context.packPairs].sort());
  assert.equal(context.armoryTestUnlock, true);
  assert.equal(context.packStatusText, "TEST UNLOCK: all cosmetics unlocked.");
  assert.equal(saved.length, 1);
  assert.equal(rendered.length, 1);
  assert.deepEqual(notices, ["ALL WRAPS AND COSMETICS UNLOCKED FOR TESTING"]);
  assert.equal(typeof listeners.keydown, "function");
});

test("the 1,000-pack grant is revoked once while earned packs are preserved", () => {
  const initialization = section("    let armorySave =", "    const karambitUnlocked =");
  const save = section("    function saveArmory() {", "    if (armoryJustRevoked)");
  let stored = JSON.stringify({ packs: 24, wraps: ["weapon:karambit"], rewardedMatches: ["match-1"] });
  const createArmory = () => {
    const context = {
      packPairs: ["weapon:karambit"], customLoadout: { secondary: "p45" }, loadout: { secondary: "p45" },
      localStorage: { getItem: () => stored, setItem: (_key, value) => { stored = value; } },
      console, showToast() {}
    };
    vm.runInNewContext(`${initialization}\n${save}
      if (armoryJustReset || armoryNeedsMigration) saveArmory();
      globalThis.state = () => ({ packs, armoryJustReset, armoryNeedsMigration, armoryJustRevoked, testUnlockAll: armorySave.testUnlockAll, wraps: [...ownedWraps], rewardedMatches: [...rewardedMatches] });`, context);
    return context;
  };
  const firstLoad = createArmory(), firstState = firstLoad.state();
  assert.equal(firstState.packs, 0);
  assert.equal(firstState.armoryJustReset, true);
  assert.equal(firstState.armoryJustRevoked, false);
  assert.deepEqual([...firstState.wraps], []);
  assert.deepEqual([...firstState.rewardedMatches], ["match-1"]);
  assert.deepEqual(JSON.parse(stored), {
    packs: 0, wraps: [], testUnlockAll: false, rewardedMatches: ["match-1"], armoryResetVersion: 1, initialPackGrantVersion: 2
  });
  const secondLoad = createArmory();
  assert.equal(secondLoad.state().armoryJustReset, false);
  assert.equal(secondLoad.state().packs, 0);
  assert.equal(secondLoad.state().armoryNeedsMigration, false);
  stored = JSON.stringify({ packs: 0, wraps: [], testUnlockAll: true, rewardedMatches: [], armoryResetVersion: 1, initialPackGrantVersion: 2 });
  assert.equal(createArmory().state().testUnlockAll, true);
  stored = JSON.stringify({ packs: 1003, wraps: ["weapon:karambit"], rewardedMatches: [], armoryResetVersion: 1, initialPackGrantVersion: 1 });
  const grantSave = createArmory();
  assert.equal(grantSave.state().packs, 3);
  assert.equal(grantSave.state().armoryJustRevoked, true);
  assert.equal(JSON.parse(stored).initialPackGrantVersion, 2);
  stored = JSON.stringify({ packs: 3, wraps: ["weapon:karambit"], rewardedMatches: [], armoryResetVersion: 1, initialPackGrantVersion: 2 });
  const postRevocation = createArmory();
  assert.equal(postRevocation.state().packs, 3);
  assert.equal(postRevocation.state().armoryJustRevoked, false);
  stored = JSON.stringify({ packs: 3, wraps: ["weapon:karambit"], rewardedMatches: [], armoryResetVersion: 1 });
  const legacySave = createArmory();
  assert.equal(legacySave.state().packs, 3);
  assert.deepEqual([...legacySave.state().wraps], ["weapon:karambit"]);
  stored = null;
  const newSave = createArmory();
  assert.equal(newSave.state().packs, 0);
  assert.deepEqual([...newSave.state().wraps], []);
});

test("Karambit is hidden until unlocked and can drop at a rare 2% rate", () => {
  const helpers = section("    const karambitUnlocked =", "    const paintSkinUnlocked =");
  const context = {
    karambitRewardKey: "weapon:karambit", ownedWraps: new Set(), selectedOperatorId: "custom",
    customLoadout: { breaching: "karambit" }, loadout: { primary: "p45", breaching: "karambit" },
    loadoutSlots: [{ id: "primary", items: [{ id: "p45", name: "P45 Sidearm" }] },
      { id: "breaching", items: [{ id: "sledgehammer", name: "Sledgehammer" }, { id: "karambit", name: "Karambit" }] }],
    itemFamily: (item) => item.family || item.name,
    weaponRewardKey: (id) => `weapon:${id}`
  };
  vm.runInNewContext(`${helpers}
    globalThis.visible = loadoutItemsFor;
    globalThis.isUnlocked = karambitUnlocked;`, context);
  assert.equal(context.isUnlocked(), false);
  assert.deepEqual([...context.visible({ items: [{ id: "p45" }, { id: "karambit" }] })].map(({ id }) => id), ["p45"]);
  assert.equal(context.customLoadout.breaching, "sledgehammer");
  context.ownedWraps.add("weapon:karambit");
  assert.equal(context.isUnlocked(), true);
  assert.deepEqual([...context.visible({ items: [{ id: "p45" }, { id: "karambit" }] })].map(({ id }) => id), ["p45", "karambit"]);

  const chooser = section("    function choosePackReward(pool) {", "    function playPackSound(");
  const rolls = [0.019, 0, 0.02, 0, 0.5, 0];
  const chooserContext = {
    karambitRewardKey: "weapon:karambit", Math: { random: () => rolls.shift(), floor: Math.floor }
  };
  vm.runInNewContext(`${chooser}\nglobalThis.choose = choosePackReward;`, chooserContext);
  assert.equal(chooserContext.choose(["mk18:ember", "weapon:karambit"]), "weapon:karambit");
  assert.equal(chooserContext.choose(["mk18:ember", "weapon:karambit"]), "mk18:ember");
  assert.equal(chooserContext.choose(["weapon:karambit"]), "weapon:karambit");
});

test("unowned camos stay hidden until a pack unlocks them for that weapon", () => {
  const context = {
    skins: [{ id: "night-digital" }, { id: "ember" }],
    ownedWraps: new Set(),
    skinUnlockKey: (weaponId, skinId) => `${weaponId}:${skinId}`
  };
  const helpers = section("    const skinUnlocked =", "    const weaponName =");
  vm.runInNewContext(`${helpers}\nglobalThis.available = unlockedWeaponSkins;`, context);
  assert.deepEqual([...context.available("mk18")], []);

  context.ownedWraps.add("mk18:ember");
  assert.deepEqual([...context.available("mk18")].map((skin) => skin.id), ["ember"]);
  assert.deepEqual([...context.available("vector")], []);
});

test("operator camos, paint colors, finishes, and keychains require pack unlocks", () => {
  const context = {
    skins: [{ id: "circuit" }],
    paintColors: [{ id: "standard", free: true }, { id: "blue" }],
    finishes: [{ id: "blackout", free: true }, { id: "desert" }],
    keychains: [{ id: "none" }, { id: "tag" }],
    ownedWraps: new Set(),
    armoryTestUnlock: false,
    playerPaintUnlockKey: (skinId) => `operator:${skinId}`,
    skinUnlockKey: (weaponId, skinId) => `${weaponId}:${skinId}`,
    appearance: { paintSkin: "none" },
    savedPaintSkin: "none"
  };
  const helpers = section("    const paintSkinUnlocked =", "    const unlockedWeaponSkins =");
  vm.runInNewContext(`${helpers}
    globalThis.isOwned = paintSkinUnlocked;
    globalThis.availablePaint = () => paintColors.filter(paintColorUnlocked);
    globalThis.availableFinishes = () => finishes.filter(finishUnlocked);
    globalThis.availableKeychains = () => keychains.filter(keychainUnlocked);`, context);
  assert.equal(context.isOwned(context.skins[0]), false);
  assert.deepEqual([...context.availablePaint().map(({ id }) => id)], ["standard"]);
  assert.deepEqual([...context.availableFinishes().map(({ id }) => id)], ["blackout"]);
  assert.deepEqual([...context.availableKeychains().map(({ id }) => id)], ["none"]);
  context.ownedWraps.add("operator:circuit");
  context.ownedWraps.add("paint:blue");
  context.ownedWraps.add("finish:desert");
  context.ownedWraps.add("keychain:tag");
  assert.equal(context.isOwned(context.skins[0]), true);
  assert.deepEqual([...context.availablePaint().map(({ id }) => id)], ["standard", "blue"]);
  assert.deepEqual([...context.availableFinishes().map(({ id }) => id)], ["blackout", "desert"]);
  assert.deepEqual([...context.availableKeychains().map(({ id }) => id)], ["none", "tag"]);
});

test("rank rewards unlock at their highest reached tier and the rank emblem is free", () => {
  const context = {
    skins: [], ownedWraps: new Set(), appearance: { kills: 0, paintSkin: "none" }, savedPaintSkin: "none",
    armoryTestUnlock: false,
    playerPaintUnlockKey: (id) => `operator:${id}`, skinUnlockKey: (weapon, id) => `${weapon}:${id}`,
    rankRewardPoints: null
  };
  const helpers = section("    const paintSkinUnlocked =", "    const unlockedWeaponSkins =");
  vm.runInNewContext(`${helpers}
    globalThis.unlocked = (reward) => [paintColorUnlocked(reward), finishUnlocked(reward), hatUnlocked({ ...reward, need: 0 })];
    globalThis.hasKeychain = keychainUnlocked;`, context);
  assert.deepEqual([...context.unlocked({ id: "rank-bronze", rankNeed: 0 })], [false, false, false]);
  context.rankRewardPoints = 599;
  assert.deepEqual([...context.unlocked({ id: "rank-silver", rankNeed: 300 })], [true, true, true]);
  assert.deepEqual([...context.unlocked({ id: "rank-gold", rankNeed: 600 })], [false, false, false]);
  context.rankRewardPoints = 900;
  assert.deepEqual([...context.unlocked({ id: "rank-diamond", rankNeed: 900 })], [true, true, true]);
  assert.deepEqual([...context.unlocked({ id: "rank-real", rankNeed: 1200 })], [false, false, false]);
  assert.equal(context.hasKeychain({ id: "rank-emblem", free: true }), true);
});

test("opening a pack stages the reveal and displays the unlocked camo preview", () => {
  const timers = [];
  const fields = {
    "#pack-reward-type": { textContent: "" },
    "#pack-reward-name": { textContent: "" },
    "#pack-reward-detail": { textContent: "" }
  };
  const reward = { hidden: true };
  const context = {
    packs: 1, packOpening: false, packPairs: ["mk18:tiger-stripe"],
    packWeapons: [{ id: "mk18" }], skins: [{ id: "tiger-stripe", name: "Tiger Stripe", src: "assets/skin-tiger-stripe.jpg" }],
    ownedWraps: new Set(), usage: {}, hitsWith: () => 0, skinUnlockKey: (weapon, skin) => `${weapon}:${skin}`,
    skinUnlocked: () => false, weaponName: () => "MK18", packRewardPool: () => ["mk18:tiger-stripe"], choosePackReward: (pool) => pool[0],
    packReward: reward, packRewardSwatch: { style: {}, firstElementChild: { textContent: "" } },
    packStage: { className: "" }, packStageState: { textContent: "" }, packStatusText: "",
    saveArmory() {}, renderArmory() {}, playPackSound() {},
    packOpenButton: { disabled: false, textContent: "" },
    document: { querySelector: (selector) => fields[selector] },
    window: { AudioContext: null, matchMedia: () => ({ matches: false }) },
    setTimeout: (callback, delay) => { timers.push({ callback, delay }); },
    Math
  };
  const open = section("    function openArmoryPack() {", "    function awardMatchPack(matchId) {");
  vm.runInNewContext(`${open}\nglobalThis.open = openArmoryPack;`, context);

  context.open();
  assert.equal(context.packs, 0);
  assert.equal(context.packStage.className, "pack-stage opening");
  assert.equal(context.packStageState.textContent, "GRIP THE SEAL");
  assert.equal(context.packOpening, true);
  assert.equal(timers.at(-1).delay, 2250);

  timers.at(-1).callback();
  assert.equal(context.packStage.className, "pack-stage revealed");
  assert.equal(context.packStageState.textContent, "REVEALED");
  assert.equal(context.packOpening, false);
  assert.equal(reward.hidden, false);
  assert.equal(fields["#pack-reward-name"].textContent, "Tiger Stripe");
  assert.equal(context.packRewardSwatch.style.backgroundImage, 'url("assets/skin-tiger-stripe.jpg")');
  assert.equal(context.packRewardSwatch.firstElementChild.textContent, "WEAPON CAMO");

  context.packs = 1;
  context.window.matchMedia = () => ({ matches: true });
  timers.length = 0;
  context.open();
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 80);
  timers[0].callback();
  assert.equal(context.packOpening, false);
});

test("the Armory pack is a foil sachet with a tear-strip reveal, not a chest", () => {
  assert.match(html, /class="pack-wrapper"/);
  assert.match(html, /class="pack-sachet"/);
  assert.match(html, /class="pack-tear-strip"/);
  assert.match(html, /@keyframes pack-tear/);
  assert.match(html, /RIP OPEN PACK/);
  assert.doesNotMatch(html, /pack-crate-(?:lid|front|latch)/);
});

test("a rare Karambit pack reveal unlocks the weapon with a distinct rare presentation", () => {
  const timers = [], fields = {
    "#pack-reward-type": { textContent: "" },
    "#pack-reward-name": { textContent: "" },
    "#pack-reward-detail": { textContent: "" }
  };
  const reward = { hidden: true };
  const context = {
    packs: 1, packOpening: false, packPairs: ["weapon:karambit"], packWeapons: [],
    loadoutSlots: [{ id: "breaching", items: [{ id: "karambit", name: "Karambit", family: "Knife" }] }],
    itemById: () => ({ id: "karambit", name: "Karambit", family: "Knife" }),
    itemFamily: (item) => item.family || item.name,
    ownedWraps: new Set(), packRewardPool: () => ["weapon:karambit"], choosePackReward: (pool) => pool[0],
    packReward: reward, packRewardSwatch: { style: {}, firstElementChild: { textContent: "" } },
    packStage: { className: "" }, packStageState: { textContent: "" }, packStatusText: "",
    packOpenButton: { disabled: false, textContent: "" }, saveArmory() {}, renderArmory() {}, playPackSound() {},
    document: { querySelector: (selector) => fields[selector] },
    window: { AudioContext: null, matchMedia: () => ({ matches: true }) },
    setTimeout: (callback, delay) => timers.push({ callback, delay }), Math
  };
  const open = section("    function openArmoryPack() {", "    function awardMatchPack(matchId) {");
  vm.runInNewContext(`${open}\nglobalThis.open = openArmoryPack;`, context);
  context.open();
  timers[0].callback();
  assert.ok(context.ownedWraps.has("weapon:karambit"));
  assert.equal(fields["#pack-reward-name"].textContent, "Karambit");
  assert.match(context.packStage.className, /rare/);
  assert.equal(context.packRewardSwatch.firstElementChild.textContent, "RARE // WEAPON VARIANT");
});
