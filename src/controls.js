// controls.js — unified input: on-screen virtual joystick + action buttons for
// mobile, with a keyboard fallback (WASD / arrows / space / F / C) for desktop.
//
// Exposes a small state object the game loop reads each frame:
//   input.move   -> {x, y}  normalized [-1..1] (y+ = forward)
//   input.tongue -> edge-triggered flag (consumed by consumeTongue())
//   input.jump   -> edge-triggered flag (consumeJump())
//   input.camo   -> toggled boolean (held state)

export class Controls {
  constructor() {
    this.move = { x: 0, y: 0 };
    this._tongueQueued = false;
    this._jumpQueued = false;
    this.camo = false;

    this._initJoystick();
    this._initButtons();
    this._initKeyboard();
  }

  consumeTongue() { const v = this._tongueQueued; this._tongueQueued = false; return v; }
  consumeJump()   { const v = this._jumpQueued;   this._jumpQueued = false;   return v; }
  _fireTongue()   { this._tongueQueued = true; }
  _fireJump()     { this._jumpQueued = true; }
  _toggleCamo()   { this.camo = !this.camo; }

  _initJoystick() {
    const base = document.getElementById("joystick");
    const knob = document.getElementById("joystick-knob");
    if (!base) return;
    const R = 46; // max knob travel (px)
    let activeId = null;
    let cx = 0, cy = 0;

    const start = (id, x, y) => {
      activeId = id;
      const r = base.getBoundingClientRect();
      cx = r.left + r.width / 2;
      cy = r.top + r.height / 2;
      move(x, y);
    };
    const move = (x, y) => {
      let dx = x - cx, dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.move.x = dx / R;
      this.move.y = -dy / R; // screen-down is negative forward
    };
    const end = () => {
      activeId = null;
      knob.style.transform = "translate(0,0)";
      this.move.x = 0; this.move.y = 0;
    };

    base.addEventListener("touchstart", (e) => {
      const t = e.changedTouches[0];
      start(t.identifier, t.clientX, t.clientY);
      e.preventDefault();
    }, { passive: false });
    base.addEventListener("touchmove", (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === activeId) move(t.clientX, t.clientY);
      }
      e.preventDefault();
    }, { passive: false });
    const touchEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === activeId) end();
      }
    };
    base.addEventListener("touchend", touchEnd);
    base.addEventListener("touchcancel", touchEnd);

    // Mouse (desktop drag of the joystick)
    base.addEventListener("mousedown", (e) => { start("mouse", e.clientX, e.clientY); e.preventDefault(); });
    window.addEventListener("mousemove", (e) => { if (activeId === "mouse") move(e.clientX, e.clientY); });
    window.addEventListener("mouseup", () => { if (activeId === "mouse") end(); });
  }

  _bindTap(el, fn) {
    if (!el) return;
    el.addEventListener("touchstart", (e) => { fn(); e.preventDefault(); }, { passive: false });
    el.addEventListener("mousedown", (e) => { fn(); e.preventDefault(); });
  }

  _initButtons() {
    this._bindTap(document.getElementById("btn-tongue"), () => this._fireTongue());
    this._bindTap(document.getElementById("btn-jump"),   () => this._fireJump());
    this._bindTap(document.getElementById("btn-camo"),   () => this._toggleCamo());
  }

  _initKeyboard() {
    const keys = new Set();
    const sync = () => {
      let x = 0, y = 0;
      if (keys.has("a") || keys.has("arrowleft"))  x -= 1;
      if (keys.has("d") || keys.has("arrowright")) x += 1;
      if (keys.has("w") || keys.has("arrowup"))    y += 1;
      if (keys.has("s") || keys.has("arrowdown"))  y -= 1;
      const d = Math.hypot(x, y) || 1;
      this.move.x = x / d; this.move.y = y / d;
    };
    window.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (["arrowup","arrowdown","arrowleft","arrowright"," "].includes(e.key.toLowerCase?.() ? k : e.key)) e.preventDefault();
      if (k === " ") { this._fireJump(); return; }
      if (k === "f") { this._fireTongue(); return; }
      if (k === "c") { this._toggleCamo(); return; }
      if (!keys.has(k)) { keys.add(k); sync(); }
    });
    window.addEventListener("keyup", (e) => {
      keys.delete(e.key.toLowerCase());
      sync();
    });
  }
}
