// network.js — peer-to-peer WebRTC transport for Mecha Chameleon.
//
// Signaling is manual (copy/paste of a single compressed blob) so the game
// needs no signaling server — only the Metered TURN server for NAT traversal.
// We wait for ICE gathering to complete so each SDP blob is self-contained
// (no trickle-ICE channel required).

const METERED_API_KEY = "61a7c4c6e64b1ff67a3a5d5ad20799f93546";
const METERED_URL =
  `https://ggvault.metered.live/api/v1/turn/credentials?apiKey=${METERED_API_KEY}`;

// Fallback STUN so the game still connects on the same LAN if the TURN fetch
// fails for any reason.
const FALLBACK_ICE = [{ urls: "stun:stun.l.google.com:19302" }];

async function fetchIceServers() {
  try {
    const res = await fetch(METERED_URL);
    if (!res.ok) throw new Error(`TURN HTTP ${res.status}`);
    const servers = await res.json();
    if (Array.isArray(servers) && servers.length) {
      // Keep a public STUN in the mix as a cheap first candidate.
      return [...FALLBACK_ICE, ...servers];
    }
    throw new Error("empty TURN response");
  } catch (err) {
    console.warn("[net] TURN fetch failed, using STUN only:", err.message);
    return FALLBACK_ICE;
  }
}

// --- tiny SDP <-> shareable-code helpers -------------------------------------
// Encode the SDP as a compact base64 blob so it survives copy/paste. We keep
// only the fields we need to shrink it.
function encodeSignal(desc) {
  const json = JSON.stringify({ t: desc.type, s: desc.sdp });
  return btoa(unescape(encodeURIComponent(json)));
}
function decodeSignal(code) {
  const json = decodeURIComponent(escape(atob(code.trim())));
  const { t, s } = JSON.parse(json);
  return { type: t, sdp: s };
}

export class NetPeer {
  constructor() {
    this.pc = null;
    this.channel = null;
    this.onMessage = () => {};
    this.onOpen = () => {};
    this.onClose = () => {};
    this.onState = () => {};
    this._ready = false;
  }

  async _createConnection() {
    const iceServers = await fetchIceServers();
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.oniceconnectionstatechange = () => {
      const s = this.pc.iceConnectionState;
      this.onState(s);
      if (s === "failed" || s === "disconnected" || s === "closed") {
        this._ready = false;
        this.onClose(s);
      }
    };
    return this.pc;
  }

  _wireChannel(ch) {
    this.channel = ch;
    ch.binaryType = "arraybuffer";
    ch.onopen = () => { this._ready = true; this.onOpen(); };
    ch.onclose = () => { this._ready = false; this.onClose("channel-closed"); };
    ch.onmessage = (e) => {
      let msg = e.data;
      if (typeof msg === "string") {
        try { msg = JSON.parse(msg); } catch { return; }
      }
      this.onMessage(msg);
    };
  }

  // Wait until ICE candidate gathering is done (or times out) so the emitted
  // SDP blob is complete and self-contained.
  _waitForIce() {
    return new Promise((resolve) => {
      if (this.pc.iceGatheringState === "complete") return resolve();
      const done = () => {
        if (this.pc.iceGatheringState === "complete") {
          this.pc.removeEventListener("icegatheringstatechange", done);
          resolve();
        }
      };
      this.pc.addEventListener("icegatheringstatechange", done);
      // Safety timeout — most candidates arrive within a couple seconds.
      setTimeout(resolve, 4000);
    });
  }

  // HOST: create the offer the other player will paste.
  async createOffer() {
    await this._createConnection();
    const ch = this.pc.createDataChannel("mecha", { ordered: false, maxRetransmits: 0 });
    this._wireChannel(ch);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this._waitForIce();
    return encodeSignal(this.pc.localDescription);
  }

  // HOST: accept the answer blob the joiner sends back.
  async acceptAnswer(code) {
    const answer = decodeSignal(code);
    await this.pc.setRemoteDescription(answer);
  }

  // JOIN: consume the host's offer and produce an answer blob.
  async createAnswer(code) {
    await this._createConnection();
    this.pc.ondatachannel = (e) => this._wireChannel(e.channel);
    const offer = decodeSignal(code);
    await this.pc.setRemoteDescription(offer);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this._waitForIce();
    return encodeSignal(this.pc.localDescription);
  }

  send(obj) {
    if (!this._ready || !this.channel || this.channel.readyState !== "open") return;
    try { this.channel.send(JSON.stringify(obj)); } catch { /* dropped */ }
  }

  get ready() { return this._ready; }

  close() {
    try { this.channel && this.channel.close(); } catch {}
    try { this.pc && this.pc.close(); } catch {}
    this._ready = false;
  }
}
