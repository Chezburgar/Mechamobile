// game.js — the 3D arena, game loop, combat and peer state sync.
//
// Netcode model (simple + robust for a 1v1): each peer is authoritative over
// its OWN chameleon. Every frame a player broadcasts its transform + status.
// When your tongue-strike lands near the rival's broadcast position you send a
// "hit"; the rival applies the damage to itself (reduced while camouflaged) and
// broadcasts its new HP. Nobody can desync because each HP value has a single
// owner.

import * as THREE from "three";
import { MechaChameleon } from "./chameleon.js";

const ARENA = 26;          // half-size of the square arena
const MOVE_SPEED = 7.5;    // units / sec
const TURN_LERP = 10;
const MAX_HP = 100;
const TONGUE_DMG = 16;
const TONGUE_RANGE = 6.6;
const TONGUE_COOLDOWN = 0.9;
const CAMO_DMG_MULT = 0.35;
const GRAVITY = 24;
const JUMP_V = 9;
const SEND_HZ = 20;

export class Game {
  constructor(canvas, controls) {
    this.canvas = canvas;
    this.controls = controls;
    this.net = null;
    this.role = "solo";          // 'host' | 'join' | 'solo'
    this.running = false;
    this._sendAcc = 0;
    this._tongueCd = 0;
    this._over = false;
    this.hp = MAX_HP;
    this.rivalHp = MAX_HP;

    this.callbacks = {};         // {onHp, onRivalHp, onStatus, onResult, onNet}

    this._initThree();
    this._buildArena();
    this._spawnPlayers();
    this._clock = new THREE.Clock();
    window.addEventListener("resize", () => this._resize());
    this._resize();
  }

  on(name, fn) { this.callbacks[name] = fn; return this; }
  _emit(name, ...a) { this.callbacks[name] && this.callbacks[name](...a); }

  _initThree() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1622);
    this.scene.fog = new THREE.Fog(0x0b1622, 30, 70);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
    this.camera.position.set(0, 8, 12);

    const hemi = new THREE.HemisphereLight(0x9fd8ff, 0x203040, 0.8);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.15);
    sun.position.set(12, 22, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const d = 30;
    sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
    sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
    this.scene.add(sun);
  }

  _buildArena() {
    // Floor
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x14313a, roughness: 0.95, metalness: 0.1 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA * 2, ARENA * 2), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Grid glow
    const grid = new THREE.GridHelper(ARENA * 2, 26, 0x2fd07a, 0x1c4a44);
    grid.material.opacity = 0.35; grid.material.transparent = true;
    grid.position.y = 0.01;
    this.scene.add(grid);

    // Boundary walls (visual + collision)
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x0e2530, roughness: 0.7, emissive: 0x08331f, emissiveIntensity: 0.4 });
    const wallGeo = new THREE.BoxGeometry(ARENA * 2 + 2, 3, 1);
    const walls = [[0, ARENA], [0, -ARENA], [ARENA, 0], [-ARENA, 0]];
    walls.forEach(([x, z], i) => {
      const w = new THREE.Mesh(wallGeo, wallMat);
      w.position.set(x, 1.5, z);
      if (i >= 2) w.rotation.y = Math.PI / 2;
      w.receiveShadow = true; w.castShadow = true;
      this.scene.add(w);
    });

    // Cover pillars (obstacles)
    this.obstacles = [];
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1b3a44, roughness: 0.6, metalness: 0.3, emissive: 0x0a2a1c });
    const spots = [[-9, -6, 1.4], [8, 7, 1.7], [11, -10, 1.2], [-12, 9, 1.5], [0, 12, 1.3], [-2, -13, 1.6]];
    for (const [x, z, r] of spots) {
      const h = 2 + Math.random() * 2.5;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, h, 8), pillarMat);
      p.position.set(x, h / 2, z);
      p.castShadow = true; p.receiveShadow = true;
      this.scene.add(p);
      this.obstacles.push({ x, z, r: r + 0.9 });
    }
  }

  _spawnPlayers() {
    this.self = new MechaChameleon(0x43e08a, true);
    this.rival = new MechaChameleon(0xff5d73, false);
    this.scene.add(this.self.group);
    this.scene.add(this.rival.group);

    this.selfState = { x: -8, z: 0, ry: 0, vy: 0, y: 0, camo: false };
    this.rivalState = { x: 8, z: 0, ry: Math.PI, camo: false, y: 0 };
    this._applyState(this.self.group, this.selfState);
    this._applyState(this.rival.group, this.rivalState);
    this.self.group.rotation.y = 0;
    this.rival.group.rotation.y = Math.PI;
  }

  _applyState(grp, s) { grp.position.set(s.x, s.y || 0, s.z); grp.rotation.y = s.ry; }

  // ---- lifecycle --------------------------------------------------------
  startSolo() {
    this.role = "solo";
    this._resetMatch();
    this._aiTarget = new THREE.Vector3(8, 0, 0);
    this.running = true;
    this._emit("onStatus", "TRAINING");
    this._loop();
  }

  attachNet(net, role) {
    this.role = role;
    this.net = net;
    net.onMessage = (m) => this._onNet(m);
    net.onClose = () => { this._emit("onNet", "off"); this._emit("onStatus", "RIVAL LEFT"); };
    net.onState = (s) => {
      if (s === "connected" || s === "completed") this._emit("onNet", "on");
      else if (s === "checking") this._emit("onNet", "warn");
    };
  }

  startNet() {
    this._resetMatch();
    // Host spawns left, joiner spawns right (mirror), so both see themselves
    // on their own side.
    if (this.role === "join") {
      this.selfState.x = 8; this.selfState.ry = Math.PI;
      this.rivalState.x = -8; this.rivalState.ry = 0;
    }
    this._applyState(this.self.group, this.selfState);
    this.running = true;
    this._emit("onNet", "on");
    this._emit("onStatus", "DUEL");
    this._loop();
  }

  _resetMatch() {
    this.hp = MAX_HP; this.rivalHp = MAX_HP; this._over = false;
    this._emit("onHp", this.hp / MAX_HP);
    this._emit("onRivalHp", this.rivalHp / MAX_HP);
    this._emit("onResult", null);
  }

  // ---- networking -------------------------------------------------------
  _onNet(m) {
    switch (m.t) {
      case "s": // rival transform + status
        this._rivalTarget = m;
        this.rivalState.camo = !!m.c;
        break;
      case "hit": // rival's tongue hit ME — apply damage to self
        this._takeDamage(m.d);
        break;
      case "hp": // rival broadcasts its own hp
        this.rivalHp = m.v;
        this._emit("onRivalHp", Math.max(0, this.rivalHp) / MAX_HP);
        break;
      case "dead": // rival died -> I win
        if (!this._over) this._finish(true);
        break;
      case "rematch":
        this._resetMatch();
        break;
    }
  }

  _sendState() {
    if (!this.net) return;
    const s = this.selfState;
    this.net.send({ t: "s", x: +s.x.toFixed(2), z: +s.z.toFixed(2), ry: +s.ry.toFixed(2), y: +(s.y||0).toFixed(2), c: this.self.camo ? 1 : 0 });
  }

  _takeDamage(dmg) {
    if (this._over) return;
    const mult = this.self.camo ? CAMO_DMG_MULT : 1;
    this.hp = Math.max(0, this.hp - dmg * mult);
    this.self.flash();
    this._emit("onHp", this.hp / MAX_HP);
    if (this.net) this.net.send({ t: "hp", v: this.hp });
    if (this.hp <= 0 && !this._over) {
      if (this.net) this.net.send({ t: "dead" });
      this._finish(false);
    }
  }

  _finish(won) {
    this._over = true;
    this._emit("onResult", won ? "win" : "lose");
    // auto rematch after a pause
    clearTimeout(this._rematchTimer);
    this._rematchTimer = setTimeout(() => {
      if (this.net) this.net.send({ t: "rematch" });
      this._resetMatch();
    }, 4200);
  }

  rematch() {
    if (this.net) this.net.send({ t: "rematch" });
    this._resetMatch();
  }

  // ---- main loop --------------------------------------------------------
  _loop() {
    if (!this.running) return;
    requestAnimationFrame(() => this._loop());
    const dt = Math.min(0.05, this._clock.getDelta());
    const t = this._clock.elapsedTime;

    this._updateSelf(dt);
    this._updateRival(dt, t);
    if (this.role === "solo") this._updateAI(dt, t);

    // per-frame camo + animation
    this.self.setCamo(this.controls.camo);
    this.self.update(dt, t, this._selfMoving);
    this.rival.update(dt, t, this._rivalMoving);

    // eyes track rival
    this.self.aimEyesAt(this.rival.group.position.clone().setY(1.2));
    this.rival.aimEyesAt(this.self.group.position.clone().setY(1.2));

    this._updateCamera(dt);
    this._updateCooldowns(dt);

    // network send throttle
    if (this.net) {
      this._sendAcc += dt;
      if (this._sendAcc >= 1 / SEND_HZ) { this._sendAcc = 0; this._sendState(); }
    }

    this.renderer.render(this.scene, this.camera);
  }

  _updateSelf(dt) {
    const s = this.selfState;
    const c = this.controls;

    // Move relative to camera yaw so "up" on the stick is "away from camera".
    const camYaw = this._camYaw || 0;
    let mx = c.move.x, my = c.move.y;
    const mag = Math.hypot(mx, my);
    this._selfMoving = mag > 0.08 && !this._over;

    if (this._selfMoving) {
      const ang = Math.atan2(mx, my) + camYaw;
      const dx = Math.sin(ang), dz = Math.cos(ang);
      const spd = MOVE_SPEED * Math.min(1, mag);
      s.x += dx * spd * dt;
      s.z += dz * spd * dt;
      // face movement direction
      s.ry = this._lerpAngle(s.ry, ang, Math.min(1, dt * TURN_LERP));
    }

    // jump / gravity
    if (c.consumeJump() && (s.y || 0) <= 0.001 && !this._over) s.vy = JUMP_V;
    s.vy -= GRAVITY * dt;
    s.y = Math.max(0, (s.y || 0) + s.vy * dt);
    if (s.y === 0 && s.vy < 0) s.vy = 0;

    this._clampArena(s);
    this._resolveObstacles(s);
    this._applyState(this.self.group, s);

    // tongue strike
    if (c.consumeTongue() && this._tongueCd <= 0 && !this._over) {
      this.self.fireTongue();
      this._tongueCd = TONGUE_COOLDOWN;
      this._pendingStrike = true;
    }
    // register hit at the strike apex
    if (this._pendingStrike && this.self.tongueStriking) {
      this._pendingStrike = false;
      this._tryTongueHit();
    }
  }

  _tryTongueHit() {
    // Direction the head faces
    const s = this.selfState;
    const origin = new THREE.Vector3(s.x, 1.1 + (s.y || 0), s.z);
    const dir = new THREE.Vector3(Math.sin(s.ry), 0, Math.cos(s.ry));
    const rivalPos = this.rival.group.position.clone().setY(1.1);
    const to = rivalPos.clone().sub(origin);
    const dist = to.length();
    if (dist > TONGUE_RANGE) return;
    to.normalize();
    const facing = to.dot(dir);           // 1 = directly ahead
    if (facing < 0.55) return;            // must be roughly in front
    // hit!
    if (this.role === "solo") {
      this.rivalHp = Math.max(0, this.rivalHp - TONGUE_DMG * (this.rivalState.camo ? CAMO_DMG_MULT : 1));
      this.rival.flash();
      this._emit("onRivalHp", this.rivalHp / MAX_HP);
      if (this.rivalHp <= 0 && !this._over) this._finish(true);
    } else if (this.net) {
      this.net.send({ t: "hit", d: TONGUE_DMG });
      this.rival.flash();
    }
  }

  _updateRival(dt, t) {
    if (this.role === "solo") return;
    const r = this.rivalState;
    const tgt = this._rivalTarget;
    if (tgt) {
      // smooth toward the last received transform
      const k = Math.min(1, dt * 12);
      r.x += (tgt.x - r.x) * k;
      r.z += (tgt.z - r.z) * k;
      r.y = (r.y || 0) + ((tgt.y || 0) - (r.y || 0)) * k;
      r.ry = this._lerpAngle(r.ry, tgt.ry, k);
      this._rivalMoving = Math.hypot(tgt.x - r.x, tgt.z - r.z) > 0.02;
    }
    this.rival.setCamo(!!r.camo);
    this._applyState(this.rival.group, r);
  }

  // Simple training-dummy AI: circles, chases, occasionally strikes.
  _updateAI(dt, t) {
    if (this._over) { this._rivalMoving = false; return; }
    const r = this.rivalState;
    const self = this.selfState;
    const toSelf = new THREE.Vector3(self.x - r.x, 0, self.z - r.z);
    const dist = toSelf.length();
    this._aiTimer = (this._aiTimer || 0) - dt;

    let dir;
    if (dist > 7) dir = toSelf.clone().normalize();           // approach
    else if (dist < 4) dir = toSelf.clone().normalize().negate(); // back off
    else { // strafe
      dir = new THREE.Vector3(-toSelf.z, 0, toSelf.x).normalize().multiplyScalar(Math.sin(t) > 0 ? 1 : -1);
    }
    const spd = MOVE_SPEED * 0.7;
    r.x += dir.x * spd * dt;
    r.z += dir.z * spd * dt;
    r.ry = this._lerpAngle(r.ry, Math.atan2(self.x - r.x, self.z - r.z), Math.min(1, dt * 6));
    this._rivalMoving = true;
    this._clampArena(r);
    this._resolveObstacles(r);
    this._applyState(this.rival.group, r);

    // AI strike
    if (dist < TONGUE_RANGE && this._aiTimer <= 0 && !this.rival.tongueActive) {
      this.rival.fireTongue();
      this._aiTimer = 1.4 + Math.random();
      this._aiPending = true;
    }
    if (this._aiPending && this.rival.tongueStriking) {
      this._aiPending = false;
      if (dist < TONGUE_RANGE) this._takeDamage(TONGUE_DMG * 0.8);
    }
  }

  _updateCamera(dt) {
    // Third-person follow, orbiting slightly behind the player's facing.
    const s = this.selfState;
    const back = 11, height = 6.5;
    const yaw = s.ry;
    const desired = new THREE.Vector3(
      s.x - Math.sin(yaw) * back,
      height + (s.y || 0) * 0.5,
      s.z - Math.cos(yaw) * back
    );
    this.camera.position.lerp(desired, Math.min(1, dt * 3.5));
    this._camYaw = yaw;
    const look = new THREE.Vector3(s.x, 1.4 + (s.y || 0), s.z);
    this.camera.lookAt(look);
  }

  _updateCooldowns(dt) {
    if (this._tongueCd > 0) {
      this._tongueCd = Math.max(0, this._tongueCd - dt);
      this._emit("onCooldown", "tongue", this._tongueCd / TONGUE_COOLDOWN);
    }
  }

  // ---- helpers ----------------------------------------------------------
  _clampArena(s) {
    const lim = ARENA - 1.4;
    s.x = Math.max(-lim, Math.min(lim, s.x));
    s.z = Math.max(-lim, Math.min(lim, s.z));
  }
  _resolveObstacles(s) {
    for (const o of this.obstacles) {
      const dx = s.x - o.x, dz = s.z - o.z;
      const d = Math.hypot(dx, dz);
      if (d < o.r && d > 0.0001) {
        s.x = o.x + (dx / d) * o.r;
        s.z = o.z + (dz / d) * o.r;
      }
    }
  }
  _lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }
  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

export { MAX_HP, TONGUE_COOLDOWN };
