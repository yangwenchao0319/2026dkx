import * as THREE from 'three';

// 带版本号，避免手机浏览器/微信继续使用旧版本的彩蛋图片缓存
const STOCKING_URL = './images/dkx/stocking.png?v=2';
const POP_PHOTO_URL = './images/dkx/pop-photo.jpg?v=6';
const POP_DURATION = 0.75;
const HOLD_DURATION = 4.2;
const RETREAT_DURATION = 0.5;
const STOCKING_SCALE = { x: 2.6, y: 3.2 };
const POP_PHOTO_HEIGHT = 6.0;
const POP_PHOTO_BRIGHTNESS = 1.55; // 场景后处理曝光约 0.92 会压暗，正向补偿

const easeOutBack = (t) => {
  const c = 2.0;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

const _worldPos = new THREE.Vector3();

/**
 * 圣诞袜彩蛋：树旁挂一只圣诞袜，点击后指定照片从袜口弹出，停留数秒后缩回。
 */
export class StockingSurprise {
  constructor({ scene, canvas, camera, onPop }) {
    this.scene = scene;
    this.canvas = canvas;
    this.camera = camera;
    this.onPop = onPop || (() => {});
    this.ready = false;
    this.state = 'hidden'; // hidden -> idle -> pop -> hold -> retreat
    this.animT = 0;
    this.spawnT = 0;
    this.swayPhase = Math.random() * Math.PI * 2;
    this._hover = false;
    this._lastHoverCheck = 0;
    this._downPos = null;

    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);

    this.stocking = new THREE.Sprite(this._spriteMat());
    this.stocking.position.set(5.3, 2.15, 0.9);
    this.stocking.scale.set(0.001, 0.001, 1);
    this.baby = new THREE.Sprite(this._spriteMat());
    this.baby.center.set(0.5, 0.12);
    this.baby.visible = false;
    this.baby.position.set(4.9, 3.05, 1.25);
    this.baby.scale.set(0.001, 0.001, 1);
    this.baby.material.color.setScalar(POP_PHOTO_BRIGHTNESS);
    this._popW = POP_PHOTO_HEIGHT * 0.72;
    this._popH = POP_PHOTO_HEIGHT;
    this._popOffset = new THREE.Vector3(); // 窄屏下弹出照片向右让位的世界坐标偏移
    this.group.add(this.stocking, this.baby);

    const loader = new THREE.TextureLoader();
    // 测试等无 DOM 环境下跳过贴图载入
    if (typeof document !== 'undefined' && typeof document.createElementNS === 'function') {
      // 两张贴图独立载入：手机网络抖动时弹出照片失败也不能连带袜子一起消失
      this._loadTex(loader, STOCKING_URL)
        .then((stockTex) => {
          this.stocking.material.map = stockTex;
          this.stocking.scale.set(STOCKING_SCALE.x, STOCKING_SCALE.y, 1);
          this.ready = true;
        })
        .catch((err) => console.warn('圣诞袜贴图载入失败:', err));

      this._loadTex(loader, POP_PHOTO_URL)
        .then((popTex) => {
          this.baby.material.map = popTex;
          // 按弹出图片的实际宽高比设置精灵尺寸，避免拉伸变形
          const img = popTex.image;
          const aspect = img && img.width ? img.width / img.height : 0.72;
          this._popW = POP_PHOTO_HEIGHT * aspect;
          this._popH = POP_PHOTO_HEIGHT;
          this.baby.scale.set(this._popW, this._popH, 1);
        })
        .catch((err) => console.warn('圣诞袜照片贴图载入失败:', err));
    }

    this._interactive = Boolean(canvas && typeof canvas.addEventListener === 'function');
    this._onPointerDown = (e) => {
      this._downPos = { x: e.clientX, y: e.clientY };
    };
    this._onPointerUp = (e) => {
      if (!this._downPos) return;
      const moved = Math.hypot(e.clientX - this._downPos.x, e.clientY - this._downPos.y);
      this._downPos = null;
      if (moved > 7) return;
      if (this.group.visible && this._hitSprite(e.clientX, e.clientY, this.stocking)) {
        this.toggle();
      }
    };
    this._onPointerMove = (e) => {
      const now = performance.now();
      if (now - this._lastHoverCheck < 120) return;
      this._lastHoverCheck = now;
      const hit = this.group.visible && this._hitSprite(e.clientX, e.clientY, this.stocking);
      if (hit !== this._hover) {
        this._hover = hit;
        this.canvas.style.cursor = hit ? 'pointer' : '';
      }
    };
    if (this._interactive) {
      canvas.addEventListener('pointerdown', this._onPointerDown);
      canvas.addEventListener('pointerup', this._onPointerUp);
      canvas.addEventListener('pointermove', this._onPointerMove);
    }
  }

  _spriteMat() {
    return new THREE.SpriteMaterial({
      transparent: true,
      toneMapped: false,
      depthWrite: false,
      opacity: 1,
    });
  }

  _loadTex(loader, url) {
    return new Promise((resolve, reject) => {
      loader.load(
        url,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.anisotropy = Math.min(8, 4);
          resolve(tex);
        },
        undefined,
        reject
      );
    });
  }

  _hitSprite(clientX, clientY, sprite) {
    // 屏幕空间命中测试：把精灵中心与半宽高投影到屏幕像素，判断点击是否落在矩形内
    // （THREE.Sprite 的 Raycaster 射线检测在本场景后处理管线下不可靠，故不用 Raycaster）
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;

    const world = sprite.getWorldPosition(_worldPos);
    const center = world.clone().project(this.camera);
    if (center.z < -1 || center.z > 1) return false;

    const corner = world.clone();
    // 用精灵当前实际尺寸（随视口自适应缩放），保证命中区与显示一致
    corner.x += sprite.scale.x / 2;
    corner.y -= sprite.scale.y / 2;
    const cornerNdc = corner.project(this.camera);

    const cx = rect.left + (center.x * 0.5 + 0.5) * rect.width;
    const cy = rect.top + (1 - (center.y * 0.5 + 0.5)) * rect.height;
    const halfW = Math.abs((cornerNdc.x - center.x) * 0.5 * rect.width);
    const halfH = Math.abs((center.y - cornerNdc.y) * 0.5 * rect.height);

    const tolerance = 1.3;
    return (
      Math.abs(clientX - cx) <= halfW * tolerance &&
      Math.abs(clientY - cy) <= halfH * tolerance
    );
  }

  toggle() {
    if (this.state === 'idle') {
      this.state = 'pop';
      this.animT = 0;
      this.onPop();
    } else if (this.state === 'hold') {
      this.state = 'retreat';
      this.animT = 0;
    }
  }

  update(dt, elapsed, reveal) {
    if (!this.ready) return;
    this._syncVisibility(reveal);
    if (!this.group.visible) return;
    this._layoutForViewport();

    // 出现时的缓入
    if (this.spawnT < 1) this.spawnT = Math.min(1, this.spawnT + dt / 0.6);
    const spawn = 0.7 + 0.3 * easeOutBack(this.spawnT);
    const sway = Math.sin(elapsed * 1.35 + this.swayPhase) * 0.055;
    this.stocking.material.rotation = sway;
    this.stocking.scale.set(
      STOCKING_SCALE.x * spawn * this._sf,
      STOCKING_SCALE.y * spawn * this._sf * (1 + Math.sin(elapsed * 2.1 + this.swayPhase) * 0.018),
      1
    );

    const mouthY = this.stocking.position.y + STOCKING_SCALE.y * 0.42;
    const rise = 2.35;

    if (this.state === 'pop') {
      this.animT += dt / POP_DURATION;
      const k = Math.min(1, this.animT);
      const e = easeOutBack(k);
      this.baby.visible = true;
      this.baby.material.opacity = Math.min(1, k * 1.6);
      this.baby.position.y = mouthY + e * rise;
      this.baby.position.x = this.stocking.position.x + this._popOffset.x * e + Math.sin(elapsed * 5) * 0.05 * (1 - k);
      const s = this._popW * Math.min(1, k * 1.2);
      this.baby.scale.set(s, s * this._popH / this._popW, 1);
      if (k >= 1) {
        this.state = 'hold';
        this.animT = 0;
      }
    } else if (this.state === 'hold') {
      this.animT += dt;
      this.baby.material.opacity = 1;
      this.baby.position.y = mouthY + rise + Math.sin(elapsed * 2.6) * 0.09;
      if (this.animT >= HOLD_DURATION) {
        this.state = 'retreat';
        this.animT = 0;
      }
    } else if (this.state === 'retreat') {
      this.animT += dt / RETREAT_DURATION;
      const k = Math.min(1, this.animT);
      const e = 1 - (1 - k) * (1 - k);
      this.baby.material.opacity = 1 - k;
      this.baby.position.y = mouthY + rise * (1 - e);
      const s = this._popW * (1 - k * 0.9);
      this.baby.scale.set(s, s * this._popH / this._popW, 1);
      if (k >= 1) {
        this.baby.visible = false;
        this.state = 'idle';
      }
    }
  }

  // 相机持续绕树自转，竖屏手机横向视野只有约 ±11°：
  // 世界坐标里的袜子会被转到画面边缘甚至画外，看起来就像“没有袜子”。
  // 因此窄屏下按相机当前朝向把袜子钉在树旁的固定屏幕位置，任何旋转角度下都完整可见、可点。
  _layoutForViewport() {
    const cam = this.camera;
    const a = cam.aspect || 1;
    if (a >= 1.05) {
      this.stocking.position.set(5.3, 2.15, 0.9);
      this._sf = 1;
      this._popOffset.set(0, 0, 0);
      this.baby.position.z = this.stocking.position.z;
      return;
    }
    cam.updateMatrixWorld();
    const depth = 22;
    const halfH = Math.tan((cam.fov * Math.PI) / 360) * depth;
    const halfW = halfH * a;
    this.stocking.position
      .set(-0.55 * halfW, -0.26 * halfH, -depth)
      .applyMatrix4(cam.matrixWorld);
    this._sf = 0.62;
    // 照片是方图，弹在袜子正上方会超出左边界，所以弹出时沿屏幕右方向让位到画面中间
    this._popOffset
      .set(1, 0, 0)
      .applyQuaternion(cam.quaternion)
      .multiplyScalar(0.45 * halfW);
    // 弹出照片跟随袜子的深度，否则钉在相机空间后照片会脱节跑到别处
    this.baby.position.z = this.stocking.position.z + this._popOffset.z;
  }

  _syncVisibility(reveal) {
    const next = Boolean(reveal);
    if (next === this.group.visible) return;
    this.group.visible = next;
    if (next) {
      this.spawnT = 0;
      if (this.state === 'hidden') this.state = 'idle';
    }
  }

  dispose() {
    if (this._interactive) {
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointerup', this._onPointerUp);
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
    }
    if (this._hover) this.canvas.style.cursor = '';
    this.scene?.remove?.(this.group);
    for (const sprite of [this.stocking, this.baby]) {
      sprite.material.map?.dispose?.();
      sprite.material.dispose();
    }
  }
}
