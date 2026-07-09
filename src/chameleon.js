// chameleon.js — procedural 3D "mecha chameleon" built from Three.js primitives.
// No external model files needed, so it loads instantly on mobile.
//
// Each MechaChameleon owns a THREE.Group you add to the scene. It exposes:
//   .group            root object (position/rotation live here)
//   .setCamo(on, t)   toggle camouflage look (opacity + emissive)
//   .fireTongue()     start the tongue-strike animation, returns tip world pos
//   .update(dt, t)    per-frame idle/leg/eye/tongue animation
//   .flash()          red hit flash

import * as THREE from "three";

export class MechaChameleon {
  constructor(colorHex = 0x43e08a, isSelf = true) {
    this.baseColor = new THREE.Color(colorHex);
    this.isSelf = isSelf;
    this.group = new THREE.Group();
    this.camo = false;
    this._camoT = 0;
    this._flash = 0;
    this._walk = 0;
    this._tongue = { active: false, t: 0, dur: 0.42, reach: 6.4 };
    this._bodyMats = [];
    this._build();
  }

  _mat(color, { metal = 0.55, rough = 0.35, emissive = 0x000000 } = {}) {
    const m = new THREE.MeshStandardMaterial({
      color, metalness: metal, roughness: rough,
      emissive: new THREE.Color(emissive), transparent: true, opacity: 1,
    });
    this._bodyMats.push(m);
    return m;
  }

  _build() {
    const g = this.group;
    const shell = this._mat(this.baseColor, { metal: 0.6, rough: 0.3 });
    const dark = this._mat(0x14202b, { metal: 0.8, rough: 0.4 });
    const glow = this._mat(this.isSelf ? 0x9dffd0 : 0xffd18a, { emissive: this.isSelf ? 0x2f7d55 : 0x7d5a2f, metal: 0.2, rough: 0.6 });

    // --- Torso: segmented armored body ---
    const torso = new THREE.Group();
    const segGeo = new THREE.SphereGeometry(0.62, 16, 12);
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(segGeo, i % 2 ? shell : dark);
      s.position.set(0, 0, -i * 0.5 + 0.4);
      s.scale.set(1 - i * 0.08, 0.82 - i * 0.05, 1);
      s.castShadow = true;
      torso.add(s);
    }
    torso.position.y = 0.9;
    g.add(torso);
    this.torso = torso;

    // --- Head with two independent turret-eyes ---
    const head = new THREE.Group();
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), shell);
    skull.scale.set(1.05, 0.85, 1.15);
    skull.castShadow = true;
    head.add(skull);

    // crest fin
    const crest = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 4), dark);
    crest.rotation.z = Math.PI; crest.position.set(0, 0.5, -0.15);
    head.add(crest);

    this.eyes = [];
    for (const sx of [-1, 1]) {
      const turret = new THREE.Group();
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.26, 14, 12), dark);
      dome.scale.set(1, 1, 1.15);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), glow);
      pupil.position.z = 0.2;
      turret.add(dome, pupil);
      turret.position.set(sx * 0.34, 0.12, 0.28);
      head.add(turret);
      this.eyes.push(turret);
    }

    // mouth / tongue launcher
    const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.2, 10), dark);
    mouth.rotation.x = Math.PI / 2; mouth.position.set(0, -0.16, 0.5);
    head.add(mouth);
    this._mouth = mouth;

    head.position.set(0, 1.05, 1.15);
    g.add(head);
    this.head = head;

    // --- Tongue: a stretchable beam + tip ---
    const tongueMat = new THREE.MeshStandardMaterial({
      color: 0xff5d73, emissive: 0x7a1020, metalness: 0.1, roughness: 0.5,
      transparent: true, opacity: 0,
    });
    this.tongueMat = tongueMat;
    const tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 8), tongueMat);
    tongue.rotation.x = Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), tongueMat);
    const tongueGrp = new THREE.Group();
    tongueGrp.add(tongue); tongueGrp.add(tip);
    tongue.position.z = 0.5; tip.position.z = 1;
    this._tongueBeam = tongue; this._tongueTip = tip;
    head.add(tongueGrp);
    tongueGrp.position.copy(mouth.position);
    this._tongueGrp = tongueGrp;

    // --- Four articulated legs ---
    this.legs = [];
    const legGeo = new THREE.CylinderGeometry(0.09, 0.06, 0.7, 8);
    const footGeo = new THREE.SphereGeometry(0.13, 10, 8);
    const legPos = [[-0.5, 0.6], [0.5, 0.6], [-0.5, -0.5], [0.5, -0.5]];
    for (const [x, z] of legPos) {
      const leg = new THREE.Group();
      const thigh = new THREE.Mesh(legGeo, dark);
      thigh.position.y = -0.35; thigh.castShadow = true;
      const foot = new THREE.Mesh(footGeo, shell);
      foot.position.y = -0.7;
      leg.add(thigh, foot);
      leg.position.set(x, 0.85, z);
      g.add(leg);
      this.legs.push({ node: leg, x, z, phase: (x < 0 ? 0 : Math.PI) + (z < 0 ? Math.PI / 2 : 0) });
    }

    // --- Curling tail ---
    const tail = new THREE.Group();
    let prev = tail;
    this.tailSegs = [];
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Mesh(new THREE.SphereGeometry(0.22 - i * 0.03, 10, 8), i % 2 ? shell : dark);
      seg.position.z = -0.34;
      prev.add(seg);
      this.tailSegs.push(seg);
      prev = seg;
    }
    tail.position.set(0, 0.95, -1.2);
    g.add(tail);
    this._tailRoot = tail;

    // subtle self/rival ground ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.15, 1.35, 32),
      new THREE.MeshBasicMaterial({ color: this.isSelf ? 0x43e08a : 0xff5d73, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    g.add(ring);
  }

  setCamo(on) { this.camo = on; }

  // Returns the world-space tip position (used for hit detection) or null.
  fireTongue() {
    if (this._tongue.active) return null;
    this._tongue.active = true;
    this._tongue.t = 0;
    return true;
  }
  get tongueActive() { return this._tongue.active; }

  // World position of the tongue tip at its furthest reach this strike.
  tongueTipWorld() {
    return this._tongueTip.getWorldPosition(new THREE.Vector3());
  }
  // True only during the extended "hit window" of the strike.
  get tongueStriking() {
    const p = this._tongue.t / this._tongue.dur;
    return this._tongue.active && p > 0.35 && p < 0.6;
  }

  flash() { this._flash = 0.35; }

  aimEyesAt(worldTarget) { this._eyeTarget = worldTarget; }

  update(dt, time, moving) {
    // camo ease
    this._camoT += ((this.camo ? 1 : 0) - this._camoT) * Math.min(1, dt * 8);
    const opacity = 1 - this._camoT * 0.78;
    let emissiveBoost = this.camo ? 0.0 : 0.0;
    const flash = this._flash > 0 ? (this._flash / 0.35) : 0;
    if (this._flash > 0) this._flash = Math.max(0, this._flash - dt);

    for (const m of this._bodyMats) {
      m.opacity = opacity;
      // hit flash tints red
      m.emissive.setRGB(flash * 0.8, 0, 0);
    }

    // walk cycle
    this._walk += dt * (moving ? 9 : 0);
    for (const l of this.legs) {
      const s = Math.sin(this._walk + l.phase);
      l.node.rotation.x = s * (moving ? 0.5 : 0.04);
      l.node.position.y = 0.85 + Math.max(0, s) * (moving ? 0.12 : 0.0);
    }
    // body bob
    this.torso.position.y = 0.9 + Math.sin(time * 2) * 0.02 + (moving ? Math.abs(Math.sin(this._walk)) * 0.03 : 0);

    // tail sway
    this.tailSegs.forEach((seg, i) => {
      seg.rotation.y = Math.sin(time * 1.5 + i * 0.5) * 0.35;
      seg.rotation.x = Math.cos(time * 1.2 + i * 0.4) * 0.12 - 0.15;
    });

    // independent eye wander / aim
    this.eyes.forEach((eye, i) => {
      if (this._eyeTarget) {
        const local = this.head.worldToLocal(this._eyeTarget.clone());
        const yaw = Math.atan2(local.x, local.z);
        const pitch = Math.atan2(local.y, Math.hypot(local.x, local.z));
        eye.rotation.y += (yaw - eye.rotation.y) * Math.min(1, dt * 6);
        eye.rotation.x += (-pitch - eye.rotation.x) * Math.min(1, dt * 6);
      } else {
        eye.rotation.y = Math.sin(time * (i ? 1.3 : 0.9) + i) * 0.5;
        eye.rotation.x = Math.cos(time * (i ? 0.7 : 1.1)) * 0.25;
      }
    });

    // tongue strike animation (ease out then in)
    const T = this._tongue;
    if (T.active) {
      T.t += dt;
      const p = Math.min(1, T.t / T.dur);
      // triangle profile: 0 -> 1 -> 0
      const ext = p < 0.5 ? p / 0.5 : (1 - (p - 0.5) / 0.5);
      const eased = ext * ext * (3 - 2 * ext);
      const len = 0.4 + eased * T.reach;
      this._tongueBeam.scale.y = len;
      this._tongueBeam.position.z = len * 0.5;
      this._tongueTip.position.z = len;
      this.tongueMat.opacity = eased > 0.02 ? 0.95 : 0;
      if (p >= 1) { T.active = false; this.tongueMat.opacity = 0; this._tongueBeam.scale.y = 1; }
    }
  }
}
