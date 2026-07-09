// main.js — bootstraps the game, wires the lobby/menu flow and the HUD.

import { Game } from "./game.js";
import { Controls } from "./controls.js";
import { NetPeer } from "./network.js";

const $ = (id) => document.getElementById(id);

const canvas = $("game-canvas");
const controls = new Controls();
const game = new Game(canvas, controls);

let peer = null;

// ---- HUD wiring ------------------------------------------------------------
const hpSelf = $("hp-self");
const hpRival = $("hp-rival");
const roundStatus = $("round-status");
const banner = $("banner");
const netBadge = $("net-badge");
const cdTongue = $("cd-tongue");
const btnTongue = $("btn-tongue");

game
  .on("onHp", (f) => { hpSelf.style.width = `${Math.max(0, f) * 100}%`; })
  .on("onRivalHp", (f) => { hpRival.style.width = `${Math.max(0, f) * 100}%`; })
  .on("onStatus", (s) => { roundStatus.textContent = s; })
  .on("onCooldown", (which, frac) => {
    if (which === "tongue") {
      cdTongue.style.setProperty("--p", `${frac * 360}deg`);
      btnTongue.classList.toggle("ready", frac <= 0);
    }
  })
  .on("onNet", (state) => {
    netBadge.className = "net-badge " + (state === "on" ? "on" : state === "warn" ? "warn" : "off");
    netBadge.textContent = state === "on" ? "◍ linked" : state === "warn" ? "◍ linking…" : "◍ offline";
  })
  .on("onResult", (r) => {
    if (!r) { banner.className = "banner hidden"; return; }
    banner.className = "banner " + r;
    banner.textContent = r === "win" ? "VICTORY" : "DEFEATED";
    setTimeout(() => { if (banner.textContent) banner.className = "banner hidden"; }, 3800);
  });

// ---- menu navigation -------------------------------------------------------
const menu = $("menu");
const hud = $("hud");
const panels = {
  home: $("menu-home"),
  host: $("menu-host"),
  join: $("menu-join"),
};
const status = $("menu-status");

function show(panel) {
  Object.values(panels).forEach((p) => p.classList.add("hidden"));
  panels[panel].classList.remove("hidden");
}
function setStatus(msg) { status.textContent = msg || ""; }

function enterGame(startFn) {
  menu.classList.add("hidden");
  hud.classList.remove("hidden");
  startFn();
}

// Home buttons
$("btn-solo").addEventListener("click", () => enterGame(() => game.startSolo()));
$("btn-host").addEventListener("click", () => { show("host"); beginHost(); });
$("btn-join").addEventListener("click", () => { show("join"); });
document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => { cleanupPeer(); show("home"); setStatus(""); })
);

function cleanupPeer() {
  if (peer) { try { peer.close(); } catch {} peer = null; }
}

// ---- HOST flow -------------------------------------------------------------
async function beginHost() {
  cleanupPeer();
  setStatus("Contacting TURN server & building invite…");
  peer = new NetPeer();
  wirePeerOpen("host");
  try {
    const code = await peer.createOffer();
    $("host-offer").value = code;
    setStatus("Invite ready — send it to your rival.");
  } catch (e) {
    setStatus("Could not create invite: " + e.message);
  }
}

$("btn-copy-offer").addEventListener("click", () => copy($("host-offer").value, "Invite"));
$("btn-accept-answer").addEventListener("click", async () => {
  const ans = $("host-answer").value.trim();
  if (!ans) return setStatus("Paste the rival's answer code first.");
  setStatus("Connecting…");
  try { await peer.acceptAnswer(ans); }
  catch (e) { setStatus("Bad answer code: " + e.message); }
});

// ---- JOIN flow -------------------------------------------------------------
$("btn-make-answer").addEventListener("click", async () => {
  const offer = $("join-offer").value.trim();
  if (!offer) return setStatus("Paste the host's invite code first.");
  cleanupPeer();
  setStatus("Contacting TURN server & building answer…");
  peer = new NetPeer();
  wirePeerOpen("join");
  try {
    const code = await peer.createAnswer(offer);
    $("join-answer").value = code;
    setStatus("Answer ready — send it back to the host.");
  } catch (e) {
    setStatus("Bad invite code: " + e.message);
  }
});
$("btn-copy-answer").addEventListener("click", () => copy($("join-answer").value, "Answer"));

// When the data channel opens on either side, drop into the duel.
function wirePeerOpen(role) {
  game.attachNet(peer, role);
  peer.onOpen = () => {
    setStatus("Linked! Entering the arena…");
    setTimeout(() => enterGame(() => game.startNet()), 400);
  };
}

// ---- utilities -------------------------------------------------------------
async function copy(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    setStatus(`${label} copied to clipboard.`);
  } catch {
    // Fallback: select the textarea for manual copy
    setStatus(`Copy failed — long-press to select the ${label.toLowerCase()} manually.`);
  }
}

// Rematch on banner tap
banner.addEventListener("click", () => game.rematch());

// Prevent iOS double-tap zoom / rubber-band
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("dblclick", (e) => e.preventDefault(), { passive: false });
