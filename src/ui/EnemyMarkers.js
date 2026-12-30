import * as THREE from 'three';

// Anchor to the visible head, not the capsule centre. A last-known radar
// contact is never sufficient to light someone up through a wall.
export class EnemyMarkers {
  constructor(root) {
    this.root = root;
    this.items = [];
    this.head = new THREE.Vector3();
    this.ndc = new THREE.Vector3();
  }

  reserve(count) {
    while (this.items.length < count) this.create();
  }

  create() {
    const el = document.createElement('div');
    el.className = 'hostile';
    el.hidden = true;
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<span></span><i></i>';
    this.root.append(el);
    const item = { el, label: el.firstElementChild, x: null, y: null };
    this.items.push(item);
    return item;
  }

  clear() {
    for (const { el } of this.items) if (!el.hidden) el.hidden = true;
  }

  update(actors, camera, bvh, scope, alpha = 1) {
    const { head, ndc } = this;
    const w = window.innerWidth, h = window.innerHeight;
    let count = 0, nearest = .23, focus = null;
    for (const actor of actors) {
      if (!actor.alive || !actor.mesh.visible) continue;
      actor.getEyePosition(head, alpha);
      ndc.copy(head).project(camera);
      if (ndc.z < -1 || ndc.z >= 1 || Math.abs(ndc.x) > .98 || Math.abs(ndc.y) > .98) continue;
      const distance = head.distanceTo(camera.position);
      if (distance > (scope ? 100 : 54) || bvh.occluded(camera.position, head)) continue;
      head.y += .19;
      ndc.copy(head).project(camera);
      const x = Math.round((ndc.x + 1) * w / 2), y = Math.round((1 - ndc.y) * h / 2) - 4;
      if (y < 16 || (scope && Math.hypot(x - w/2, y - h/2) > Math.min(w,h) * .40)) continue;
      const item = this.items[count++] ?? this.create();
      if (item.el.hidden) item.el.hidden = false;
      if (x !== item.x || y !== item.y) {
        item.el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
        item.x = x;
        item.y = y;
      }
      const offset = Math.abs(ndc.x * camera.aspect);
      if (offset < nearest && y > 48 && y > h * .14 && y < h * .76) {
        nearest = offset;
        focus = item;
        const text = actor.name + '  ·  ' + Math.round(distance) + ' m';
        if (item.label.textContent !== text) item.label.textContent = text;
      }
    }
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (i >= count && !item.el.hidden) item.el.hidden = true;
      if (item.label.hidden === (focus === item)) item.label.hidden = focus !== item;
    }
  }
}
