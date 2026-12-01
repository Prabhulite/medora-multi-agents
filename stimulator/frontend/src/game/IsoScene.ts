import Phaser from 'phaser';
import type { AgentState, HospitalMapData, Room, Tile } from '../types';

/** Isometric (2.5D "3D look") hospital renderer. The backend owns positions/timing in tile coordinates;
 * this scene projects tiles to isometric screen space and animates. */

const TW = 64; // tile width on screen
const TH = 32; // tile height on screen
const WALL_H = 30;

export const ROOM_ICON: Record<string, string> = {
  admin: '🛡️', records: '🗄️', lab: '🧪', radiology: '☢️', consult1: '🩺', consult2: '🩺', nursing: '💉', emergency: '🚑',
  entrance: '🚪', reception: '💁', waiting: '🪑', pharmacy: '💊', billing: '💳', ward: '🛏️',
};
const STATUS_COLOR: Record<string, number> = {
  AVAILABLE: 0x22c55e, BUSY: 0xf59e0b, WALKING: 0x3b82f6, WORKING: 0xa855f7, WAITING: 0x94a3b8,
  COMPLETED: 0x14b8a6, ERROR: 0xef4444, OFFLINE: 0x9ca3af,
};
const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
const HAIR = [0x2d1b0e, 0x4a2c17, 0x111111, 0x6b4423, 0x3b3024];
const TEXT_RES = 2;

function hashIdx(s: string, n: number) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % n; }
function shade(color: number, f: number) {
  const c = Phaser.Display.Color.IntegerToColor(color);
  const k = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return Phaser.Display.Color.GetColor(k(c.red), k(c.green), k(c.blue));
}
const hex = (s: string) => Phaser.Display.Color.HexStringToColor(s).color;

export function iso(x: number, y: number) { return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) }; }
const center = (t: Tile) => iso(t[0] + 0.5, t[1] + 0.5);

interface Sprite {
  c: Phaser.GameObjects.Container;
  body: Phaser.GameObjects.Container;
  legL: Phaser.GameObjects.Rectangle;
  legR: Phaser.GameObjects.Rectangle;
  ring: Phaser.GameObjects.Ellipse;
  badge: Phaser.GameObjects.Text;
  bubble?: Phaser.GameObjects.Container;
  bubbleTimer?: Phaser.Time.TimerEvent;
  chain?: Phaser.Tweens.TweenChain;
  walk?: Phaser.Tweens.Tween;
  pulse?: Phaser.Tweens.Tween;
  trail?: Phaser.GameObjects.Graphics;
  isPatient: boolean;
  status: string;
}

export interface SceneCallbacks {
  onSelectAgent: (id: string) => void;
  onSelectRoom: (id: string) => void;
  onReady?: () => void;
  onUserPan?: () => void;
}

export interface CctvRect { id: string; x: number; y: number; w: number; h: number }

export class IsoScene extends Phaser.Scene {
  private mapData!: HospitalMapData;
  private cb!: SceneCallbacks;
  private sprites = new Map<string, Sprite>();
  private serverPos = { x: 0, y: 0 };
  private leds: Phaser.GameObjects.Arc[] = [];
  private roomGlow!: Phaser.GameObjects.Graphics;
  private selection!: Phaser.GameObjects.Graphics;
  private selected: string | null = null;
  private following: string | null = null;
  private dragStart: { x: number; y: number; sx: number; sy: number } | null = null;
  private dragged = false;
  private cctvCams: Phaser.Cameras.Scene2D.Camera[] = [];
  private bounds = { x: 0, y: 0, w: 0, h: 0 };
  ready = false;

  constructor() { super('hospital'); }

  init(data: { map: HospitalMapData; callbacks: SceneCallbacks }) { this.mapData = data.map; this.cb = data.callbacks; }

  // =================================================================== world building
  create() {
    const { cols, rows } = this.mapData;
    const walk = this.baseGrid();
    const ground = this.add.graphics().setDepth(-10);
    // lawn around the building
    const pad = 6;
    this.diamond(ground, -pad, -pad, cols + pad * 2, rows + pad * 2, 0x7fb069);
    // street with lane markings
    const o = this.mapData.outside;
    this.diamond(ground, -pad, o.y0, cols + pad * 2, o.y1 - o.y0 + 3, 0x3f4652);
    for (let x = -pad; x < cols + pad; x += 3) this.diamond(ground, x, o.y1 + 1.4, 1.6, 0.18, 0xfacc15);
    for (let i = 0; i < 5; i++) this.diamond(ground, 2.4 + i * 0.7, o.y0, 0.4, 2, 0xf8fafc);

    // floors
    const floor = this.add.graphics().setDepth(-5);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (!walk[y][x] || (y >= o.y0 && y <= o.y1)) continue;
      const room = this.roomAt(x, y);
      let col = 0xeef2f7;
      if (room) {
        const base = hex(room.color);
        col = (x + y) % 2 ? base : shade(base, -0.05);
      } else if ((x + y) % 2) col = 0xe2e8f0;
      this.diamond(floor, x, y, 1, 1, col);
    }
    // doors (amber thresholds)
    for (const r of this.mapData.rooms) for (const [dx, dy] of r.doors) this.diamond(floor, dx + 0.1, dy + 0.1, 0.8, 0.8, 0xfcd34d);

    // walls, grouped by diagonal for correct depth
    const byDiag = new Map<number, Phaser.GameObjects.Graphics>();
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (walk[y][x] || (y >= o.y0 && y <= o.y1)) continue;
      const d = x + y;
      let g = byDiag.get(d);
      if (!g) { g = this.add.graphics().setDepth((d + 2) * (TH / 2)); byDiag.set(d, g); }
      this.box(g, x, y, 1, 1, WALL_H, 0xcbd5e1, 0x94a3b8, 0x64748b);
    }
    // furniture
    for (const r of this.mapData.rooms) for (const f of r.furniture) this.furniture(f, r);
    this.trees();
    // signs
    for (const r of this.mapData.rooms) this.sign(r);

    this.roomGlow = this.add.graphics().setDepth(-4);
    this.selection = this.add.graphics().setDepth(-3);
    const tl = iso(0, rows + pad); const tr = iso(cols + pad, 0);
    this.bounds = { x: tl.x - 80, y: iso(0, 0).y - 160, w: tr.x - tl.x + 160, h: iso(cols, rows + 4).y - iso(0, 0).y + 260 };
    this.setupCamera();
    this.time.addEvent({ delay: 400, loop: true, callback: () => this.leds.forEach((l) => l.setFillStyle(Math.random() > 0.35 ? 0x22c55e : 0x065f46)) });
    this.ready = true;
    this.cb.onReady?.();
  }

  private baseGrid() {
    const { cols, rows } = this.mapData;
    const walk: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = Math.max(0, y0); y <= Math.min(rows - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(cols - 1, x1); x++) walk[y][x] = true;
    };
    const c = this.mapData.corridor; const o = this.mapData.outside;
    fill(c.x0, c.y0, c.x1, c.y1); fill(o.x0, o.y0, o.x1, o.y1);
    for (const r of this.mapData.rooms) fill(r.x0 + 1, r.y0 + 1, r.x1 - 1, r.y1 - 1);
    for (const r of this.mapData.rooms) for (const [dx, dy] of r.doors) walk[dy][dx] = true;
    return walk;
  }

  private roomAt(x: number, y: number): Room | undefined {
    return this.mapData.rooms.find((r) => x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1);
  }

  private diamond(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, color: number, alpha = 1) {
    const a = iso(x, y), b = iso(x + w, y), c = iso(x + w, y + h), d = iso(x, y + h);
    g.fillStyle(color, alpha).fillPoints([a, b, c, d] as Phaser.Types.Math.Vector2Like[], true);
  }

  /** Isometric box: top, left (south-west) and right (south-east) faces. */
  private box(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, hgt: number, top: number, left: number, right: number) {
    const up = (p: { x: number; y: number }) => ({ x: p.x, y: p.y - hgt });
    const A = iso(x, y), B = iso(x + w, y), C = iso(x + w, y + h), D = iso(x, y + h);
    g.fillStyle(left).fillPoints([D, C, up(C), up(D)] as Phaser.Types.Math.Vector2Like[], true);
    g.fillStyle(right).fillPoints([B, C, up(C), up(B)] as Phaser.Types.Math.Vector2Like[], true);
    g.fillStyle(top).fillPoints([up(A), up(B), up(C), up(D)] as Phaser.Types.Math.Vector2Like[], true);
    g.lineStyle(1, shade(left, -0.25), 0.5).strokePoints([up(A), up(B), up(C), up(D)] as Phaser.Types.Math.Vector2Like[], true);
  }

  private furniture(f: { kind: string; x: number; y: number; w: number; h: number }, r: Room) {
    const depth = (f.x + f.w + f.y + f.h) * (TH / 2) - 2;
    const g = this.add.graphics().setDepth(depth);
    const B = (x: number, y: number, w: number, h: number, hgt: number, col: number) => this.box(g, x, y, w, h, hgt, col, shade(col, -0.2), shade(col, -0.35));
    const topCenter = (x: number, y: number, hgt: number) => { const p = iso(x, y); return { x: p.x, y: p.y - hgt }; };
    switch (f.kind) {
      case 'desk': case 'counter': {
        const col = f.kind === 'counter' ? 0xe7c89a : 0xb7834f;
        B(f.x + 0.05, f.y + 0.05, f.w - 0.1, f.h - 0.1, 16, col);
        for (let i = 0; i < Math.max(1, Math.floor(f.w / 2.5)); i++) {
          const mx = f.x + (f.w / (Math.floor(f.w / 2.5) + 1)) * (i + 1) - 0.25;
          this.box(g, mx, f.y + 0.15, 0.5, 0.15, 30, 0x1e293b, 0x0f172a, 0x111827);
          const s = topCenter(mx + 0.25, f.y + 0.22, 26);
          g.fillStyle(0x38bdf8).fillRect(s.x - 9, s.y - 2, 18, 9);
        }
        break;
      }
      case 'bed': {
        B(f.x + 0.1, f.y + 0.1, f.w - 0.2, f.h - 0.2, 12, 0xf8fafc);
        this.box(g, f.x + 0.2, f.y + 0.15, f.w - 0.4, 0.7, 18, 0xe0f2fe, 0xbae6fd, 0x93c5fd);
        this.box(g, f.x + 0.12, f.y + f.h * 0.45, f.w - 0.24, f.h * 0.5, 14, r.id === 'emergency' ? 0xfca5a5 : 0x93c5fd,
          r.id === 'emergency' ? 0xf87171 : 0x60a5fa, r.id === 'emergency' ? 0xef4444 : 0x3b82f6);
        break;
      }
      case 'shelf': {
        B(f.x, f.y, f.w, f.h, 44, 0x78716c);
        const cols = [0xef4444, 0x3b82f6, 0xf59e0b, 0x10b981, 0x8b5cf6, 0xec4899];
        for (let i = 0; i < f.w * 3; i++) {
          const p = iso(f.x + 0.15 + i / 3, f.y + f.h);
          g.fillStyle(cols[i % cols.length]).fillRect(p.x - 3, p.y - 38 - (i % 2) * 2, 5, 14).fillRect(p.x - 3, p.y - 20, 5, 12);
        }
        break;
      }
      case 'bench': {
        B(f.x, f.y, f.w, f.h, 20, 0xe2e8f0);
        for (let i = 0; i < f.w; i++) {
          const p = topCenter(f.x + i + 0.5, f.y + 0.5, 20);
          g.fillStyle([0x60a5fa, 0xf472b6, 0x34d399, 0xfbbf24][i % 4]).fillCircle(p.x, p.y - 6, 5).fillRect(p.x - 2, p.y - 14, 4, 8);
        }
        break;
      }
      case 'scanner': {
        B(f.x, f.y, f.w, f.h, 26, 0xe5e7eb);
        const p = topCenter(f.x + f.w / 2, f.y + f.h / 2, 26);
        g.fillStyle(0x7c3aed).fillEllipse(p.x, p.y - 14, 70, 56);
        g.fillStyle(0x1e1b4b).fillEllipse(p.x, p.y - 14, 30, 24);
        break;
      }
      case 'seats': {
        for (let i = 0; i < f.w; i++) {
          this.box(g, f.x + i + 0.12, f.y + 0.1, 0.76, 0.8, 10, 0x22c55e, 0x16a34a, 0x15803d);
          this.box(g, f.x + i + 0.12, f.y + 0.1, 0.76, 0.2, 24, 0x4ade80, 0x16a34a, 0x15803d);
        }
        break;
      }
      case 'sofa': B(f.x, f.y, f.w, f.h, 14, 0x14b8a6); this.box(g, f.x, f.y, f.w, 0.3, 26, 0x2dd4bf, 0x0d9488, 0x0f766e); break;
      case 'table': B(f.x, f.y, f.w, f.h, 14, 0xb45309); break;
      case 'server': {
        B(f.x, f.y, f.w, f.h, 58, 0x111827);
        for (let i = 0; i < f.w * 2; i++) for (let j = 0; j < 5; j++) {
          const p = iso(f.x + 0.25 + i / 2, f.y + f.h);
          this.leds.push(this.add.circle(p.x, p.y - 10 - j * 9, 2.2, 0x22c55e).setDepth(depth + 1));
        }
        const p = topCenter(f.x + f.w / 2, f.y + f.h / 2, 58);
        this.serverPos = { x: p.x, y: p.y };
        this.add.text(p.x, p.y - 18, '🖥️ HMS API', { fontSize: '14px', color: '#111827', fontStyle: 'bold', backgroundColor: '#fde68a', padding: { x: 6, y: 3 } })
          .setOrigin(0.5).setDepth(900000).setResolution(TEXT_RES);
        break;
      }
      case 'chair': B(f.x + 0.2, f.y + 0.2, 0.6, 0.6, 10, 0x8b6b43); break;
      case 'mat': this.diamond(g, f.x, f.y, f.w, f.h, 0xc4b5a0); break;
      default: B(f.x, f.y, f.w, f.h, 12, 0x9ca3af);
    }
  }

  private trees() {
    const { cols } = this.mapData;
    const spots: [number, number][] = [[-3, 4], [-3, 14], [-3, 28], [-3, 38], [cols + 2, 6], [cols + 2, 18], [cols + 2, 30], [12, -3], [32, -3], [52, -3], [66, -3]];
    for (const [x, y] of spots) {
      const p = iso(x, y);
      const g = this.add.graphics().setDepth(p.y + 10);
      g.fillStyle(0x000000, 0.2).fillEllipse(p.x + 8, p.y + 6, 46, 18);
      g.fillStyle(0x6b4423).fillRect(p.x - 4, p.y - 26, 8, 28);
      g.fillStyle(0x2f6b3a).fillCircle(p.x, p.y - 44, 24);
      g.fillStyle(0x3f8a4a).fillCircle(p.x - 9, p.y - 52, 15).fillCircle(p.x + 10, p.y - 48, 14);
      g.fillStyle(0x6fbf73).fillCircle(p.x - 10, p.y - 58, 6);
    }
  }

  private sign(r: Room) {
    const p = iso((r.x0 + r.x1 + 1) / 2, (r.y0 + r.y1 + 1) / 2);
    const t = this.add.text(p.x, p.y - 70, `${ROOM_ICON[r.id] ?? ''} ${r.name}`, {
      fontSize: '20px', color: '#0f172a', fontStyle: 'bold', backgroundColor: '#ffffffe6', padding: { x: 10, y: 5 },
    }).setOrigin(0.5).setDepth(800000).setResolution(TEXT_RES).setAlpha(0.95);
    t.setStroke(hex(r.color) ? '#ffffff' : '#ffffff', 0);
    const bar = this.add.rectangle(p.x, p.y - 70 + t.height / 2 + 1, t.width, 4, shade(hex(r.color), -0.35)).setDepth(800000);
    void bar;
  }

  private setupCamera() {
    const cam = this.cameras.main;
    cam.setBackgroundColor('#7fb069');
    const b = this.bounds;
    cam.setBounds(b.x - b.w, b.y - b.h, b.w * 3, b.h * 3);
    const fit = () => {
      if (this.following || this.cctvCams.length) return;
      cam.setZoom(Math.min(this.scale.width / b.w, this.scale.height / b.h));
      cam.centerOn(b.x + b.w / 2, b.y + b.h / 2);
    };
    fit();
    this.scale.on('resize', fit);
    this.events.on('fit-view', fit);
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (this.cctvCams.length) return;
      const before = cam.getWorldPoint(p.x, p.y);
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.88 : 1.14), 0.15, 3));
      const after = cam.getWorldPoint(p.x, p.y);
      if (!this.following) { cam.scrollX += before.x - after.x; cam.scrollY += before.y - after.y; }
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => { this.dragStart = { x: p.x, y: p.y, sx: cam.scrollX, sy: cam.scrollY }; this.dragged = false; });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!this.dragStart || !p.isDown || this.cctvCams.length) return;
      const dx = p.x - this.dragStart.x; const dy = p.y - this.dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 5 && !this.dragged) {
        this.dragged = true;
        if (this.following) { this.following = null; cam.stopFollow(); }
        this.cb.onUserPan?.();
      }
      cam.scrollX = this.dragStart.sx - dx / cam.zoom; cam.scrollY = this.dragStart.sy - dy / cam.zoom;
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      const wasDrag = this.dragged;
      this.dragStart = null;
      if (wasDrag || this.cctvCams.length) return;
      const hit = this.input.hitTestPointer(p);
      if (hit.length) return; // an agent handled it
      const w = cam.getWorldPoint(p.x, p.y);
      const tx = (w.y / (TH / 2) + w.x / (TW / 2)) / 2; const ty = (w.y / (TH / 2) - w.x / (TW / 2)) / 2;
      const room = this.roomAt(Math.floor(tx), Math.floor(ty));
      if (room) this.cb.onSelectRoom(room.id);
    });
  }

  // =================================================================== characters
  private character(a: AgentState): Sprite {
    const uniform = hex(a.color);
    const skin = SKIN[hashIdx(a.id + a.name, SKIN.length)];
    const hair = HAIR[hashIdx(a.name, HAIR.length)];
    const whiteCoat = a.role === 'doctor' || a.role === 'emergency' || a.role === 'lab';
    const coat = a.is_patient ? 0x93c5fd : a.role === 'superadmin' ? 0x1f2937 : whiteCoat ? 0xffffff : uniform;
    const female = a.gender === 'female';

    const shadow = this.add.ellipse(0, 0, 38, 15, 0x000000, 0.25);
    const ring = this.add.ellipse(0, 0, 46, 19).setStrokeStyle(3, STATUS_COLOR[a.status] ?? 0x9ca3af).setFillStyle(0xffffff, 0);
    const pants = a.is_patient ? 0x64748b : a.role === 'superadmin' ? 0x111827 : shade(uniform, -0.35);
    const legL = this.add.rectangle(-6, -10, 8, 22, pants).setOrigin(0.5, 0);
    const legR = this.add.rectangle(6, -10, 8, 22, pants).setOrigin(0.5, 0);
    const g = this.add.graphics();
    g.fillStyle(0x1f2937).fillEllipse(-6, 12, 11, 6).fillEllipse(6, 12, 11, 6); // shoes
    g.fillStyle(coat).fillRoundedRect(-14, -44, 28, female && !whiteCoat ? 40 : 36, 9); // torso
    if (whiteCoat) {
      g.lineStyle(1.5, 0xcbd5e1).strokeRoundedRect(-14, -44, 28, 36, 9);
      g.fillStyle(uniform).fillTriangle(-6, -44, 6, -44, 0, -30);
      g.lineStyle(2, 0x334155).beginPath(); g.arc(0, -36, 8, 0.2, Math.PI - 0.2); g.strokePath(); // stethoscope
      g.fillStyle(0x334155).fillCircle(5, -28, 2.5);
    }
    if (a.role === 'superadmin') { g.fillStyle(0xffffff).fillTriangle(-4, -44, 4, -44, 0, -36); g.fillStyle(0xdc2626).fillRect(-1.5, -40, 3, 12); }
    if (a.is_patient) { g.fillStyle(0xffffff).fillRect(-14, -26, 28, 3); g.fillStyle(0xef4444).fillRect(-17, -20, 5, 3); } // gown + ID band
    g.fillStyle(coat).fillRoundedRect(-21, -42, 8, 26, 4).fillRoundedRect(13, -42, 8, 26, 4); // arms
    g.fillStyle(skin).fillCircle(-17, -14, 4).fillCircle(17, -14, 4); // hands
    if (a.role === 'receptionist' || a.role === 'billing') { g.fillStyle(0xfde68a).fillRect(14, -24, 9, 12); } // clipboard
    g.fillStyle(skin).fillRect(-4, -50, 8, 7).fillCircle(0, -60, 13); // neck + head
    g.fillStyle(hair);
    g.beginPath(); g.slice(0, -62, 14, Math.PI, 0, false); g.fillPath();
    if (female) g.fillRoundedRect(-14, -62, 6, 20, 3).fillRoundedRect(8, -62, 6, 20, 3);
    g.fillStyle(0x1e293b).fillCircle(-5, -59, 1.8).fillCircle(5, -59, 1.8);
    g.lineStyle(1.5, 0x7c2d12).beginPath(); g.arc(0, -55, 4, 0.3, Math.PI - 0.3); g.strokePath();
    if (a.role === 'nurse' || a.role === 'ward') {
      g.fillStyle(0xffffff).fillRoundedRect(-10, -78, 20, 8, 2);
      g.fillStyle(0xef4444).fillRect(-1.5, -77, 3, 6).fillRect(-3.5, -75, 7, 2.4);
    }
    if (a.role === 'emergency') g.fillStyle(0xef4444).fillCircle(10, -72, 4);
    const body = this.add.container(0, 0, [g]);

    const label = a.is_patient ? `🤒 ${a.name}` : a.name.replace(/\s*\(.*\)/, '');
    const nameText = this.add.text(0, -100, label, { fontSize: '15px', color: '#ffffff', fontStyle: 'bold' }).setOrigin(0.5).setResolution(TEXT_RES);
    const nameBg = this.add.graphics();
    const w = nameText.width + 20;
    nameBg.fillStyle(a.is_patient ? 0xdc2626 : a.role === 'superadmin' ? 0x111827 : uniform, 0.95).fillRoundedRect(-w / 2, -112, w, 24, 12);
    nameBg.lineStyle(2, 0xffffff, 0.9).strokeRoundedRect(-w / 2, -112, w, 24, 12);
    const badge = this.add.text(w / 2 + 2, -112, '', { fontSize: '13px', color: '#111827', backgroundColor: '#fef08a', padding: { x: 4, y: 2 } })
      .setOrigin(0, 0.5).setResolution(TEXT_RES).setVisible(false);
    const c = this.add.container(0, 0, [shadow, ring, legL, legR, body, nameBg, nameText, badge]).setSize(54, 110);
    c.setInteractive(new Phaser.Geom.Rectangle(-27, -110, 54, 125), Phaser.Geom.Rectangle.Contains);
    c.input!.cursor = 'pointer';
    c.on('pointerover', () => this.tweens.add({ targets: body, scale: 1.12, duration: 120 }));
    c.on('pointerout', () => this.tweens.add({ targets: body, scale: 1, duration: 120 }));
    c.on('pointerup', () => { if (!this.dragged) this.cb.onSelectAgent(a.id); });
    this.tweens.add({ targets: body, scaleY: 1.025, duration: 900 + hashIdx(a.id, 400), yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    const s: Sprite = { c, body, legL, legR, ring, badge, isPatient: a.is_patient, status: a.status };
    this.sprites.set(a.id, s);
    return s;
  }

  syncAgents(agents: AgentState[]) {
    if (!this.ready) return;
    const ids = new Set(agents.map((a) => a.id));
    for (const [id] of this.sprites) if (!ids.has(id)) this.removeAgent(id);
    for (const a of agents) {
      const s = this.sprites.get(a.id) ?? this.character(a);
      if (!s.chain || !s.chain.isPlaying()) { const p = center(a.position); s.c.setPosition(p.x, p.y); }
      s.ring.setStrokeStyle(3, STATUS_COLOR[a.status] ?? 0x9ca3af);
      if (a.status === 'WORKING' && !s.pulse) s.pulse = this.tweens.add({ targets: s.ring, scaleX: 1.45, scaleY: 1.45, alpha: 0.35, duration: 650, yoyo: true, repeat: -1 });
      else if (a.status !== 'WORKING' && s.pulse) { s.pulse.stop(); s.pulse = undefined; s.ring.setScale(1).setAlpha(1); }
      s.status = a.status;
      s.c.setAlpha(a.status === 'OFFLINE' ? 0.5 : 1);
      if (a.is_patient) s.badge.setText(a.doc_count ? `📄 ${a.doc_count}` : '').setVisible(a.doc_count > 0);
      else s.badge.setText(a.brain === 'ai' ? '🧠 AI' : '').setVisible(a.brain === 'ai');
    }
  }

  removeAgent(id: string) {
    const s = this.sprites.get(id);
    if (!s) return;
    s.chain?.stop(); s.trail?.destroy();
    this.tweens.add({ targets: s.c, alpha: 0, duration: 400, onComplete: () => s.c.destroy() });
    this.sprites.delete(id);
  }

  moveAgent(id: string, path: Tile[], durationMs: number) {
    const s = this.sprites.get(id);
    if (!s || path.length < 2) return;
    s.chain?.stop();
    const pts = path.map(center);
    s.c.setPosition(pts[0].x, pts[0].y);
    const segs = pts.slice(1).map((to, i) => ({ to, len: Math.abs(path[i + 1][0] - path[i][0]) + Math.abs(path[i + 1][1] - path[i][1]) }));
    const total = segs.reduce((n, x) => n + x.len, 0) || 1;
    s.trail?.destroy();
    const trail = this.add.graphics().setDepth(-3);
    const col = s.isPatient ? 0xef4444 : 0x2563eb;
    const draw = (from: number) => {
      trail.clear();
      for (let i = Math.max(1, from); i < pts.length; i++) {
        const a = i === from ? { x: s.c.x, y: s.c.y } : pts[i - 1]; const b = pts[i];
        const d = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
        for (let k = 0; k < d; k += 14) trail.fillStyle(col, 0.55).fillEllipse(a.x + ((b.x - a.x) * k) / d, a.y + ((b.y - a.y) * k) / d, 6, 3);
      }
      const end = pts[pts.length - 1];
      trail.lineStyle(3, col, 0.8).strokeEllipse(end.x, end.y, 34, 15);
    };
    draw(1); s.trail = trail;
    s.walk?.stop();
    s.walk = this.tweens.add({ targets: s.legL, angle: { from: -22, to: 22 }, duration: 180, yoyo: true, repeat: -1,
      onUpdate: () => s.legR.setAngle(-s.legL.angle) });
    let seg = 0;
    s.chain = this.tweens.chain({
      targets: s.c,
      tweens: segs.map((sg) => ({
        x: sg.to.x, y: sg.to.y, duration: Math.max(1, (durationMs * sg.len) / total), ease: 'Linear',
        onStart: () => { seg += 1; const dx = sg.to.x - s.c.x; if (Math.abs(dx) > 1) s.body.setScale(dx < 0 ? -1 : 1, 1); },
        onUpdate: () => draw(seg),
      })),
      onComplete: () => { s.walk?.stop(); s.legL.setAngle(0); s.legR.setAngle(0); s.body.setScale(1); trail.destroy(); },
    });
  }

  // =================================================================== effects
  say(id: string, text: string, ai = false) {
    const s = this.sprites.get(id);
    if (!s) return;
    s.bubble?.destroy(); s.bubbleTimer?.remove();
    const t = this.add.text(0, 0, (ai ? '✨ ' : '') + text, { fontSize: '16px', color: '#0f172a', wordWrap: { width: 300 }, lineSpacing: 3 })
      .setOrigin(0.5, 1).setResolution(TEXT_RES);
    const w = t.width + 24; const h = t.height + 16;
    const g = this.add.graphics();
    g.fillStyle(0x0f172a, 0.18).fillRoundedRect(-w / 2 + 3, -h + 4, w, h, 14);
    g.fillStyle(ai ? 0xf5f3ff : 0xffffff).fillRoundedRect(-w / 2, -h, w, h, 14);
    g.lineStyle(2.5, ai ? 0x8b5cf6 : s.isPatient ? 0xef4444 : 0x64748b).strokeRoundedRect(-w / 2, -h, w, h, 14);
    g.fillStyle(ai ? 0xf5f3ff : 0xffffff).fillTriangle(-9, -1, 9, -1, 0, 12);
    t.setPosition(0, -8);
    const bubble = this.add.container(0, -120, [g, t]).setScale(0.3).setAlpha(0);
    s.c.add(bubble);
    s.c.setData('speaking', true);
    this.tweens.add({ targets: bubble, scale: 1, alpha: 1, duration: 200, ease: 'Back.easeOut' });
    s.bubble = bubble;
    s.bubbleTimer = this.time.delayedCall(Math.max(3000, 1800 + text.length * 45), () => {
      this.tweens.add({ targets: bubble, alpha: 0, duration: 300, onComplete: () => { bubble.destroy(); s.c.setData('speaking', false); } });
    });
  }

  apiPacket(agentId: string | null, ok: boolean) {
    const s = agentId ? this.sprites.get(agentId) : undefined;
    const from = s ? { x: s.c.x, y: s.c.y - 60 } : this.serverPos;
    const dot = this.add.circle(from.x, from.y, 6, 0x38bdf8).setDepth(950000);
    const glow = this.add.circle(from.x, from.y, 13, 0x38bdf8, 0.3).setDepth(949999);
    this.tweens.add({
      targets: [dot, glow], x: this.serverPos.x, y: this.serverPos.y, duration: 500, ease: 'Sine.easeInOut',
      onComplete: () => {
        const c = ok ? 0x22c55e : 0xef4444;
        dot.setFillStyle(c); glow.setFillStyle(c, 0.35);
        this.leds.forEach((l) => l.setFillStyle(c));
        this.tweens.add({ targets: [dot, glow], x: s ? s.c.x : from.x, y: s ? s.c.y - 60 : from.y, duration: 500, ease: 'Sine.easeInOut',
          onComplete: () => { dot.destroy(); glow.destroy(); } });
      },
    });
  }

  handDocument(fromId: string, toId: string, icon: string, title: string) {
    const a = this.sprites.get(fromId); const b = this.sprites.get(toId);
    if (!b) return;
    const start = a ? { x: a.c.x, y: a.c.y - 50 } : { x: b.c.x, y: b.c.y - 140 };
    const doc = this.add.text(start.x, start.y, icon, { fontSize: '34px' }).setOrigin(0.5).setDepth(960000).setResolution(TEXT_RES);
    this.tweens.add({ targets: doc, x: b.c.x, y: b.c.y - 60, duration: 700, ease: 'Quad.easeInOut',
      onUpdate: (tw) => doc.setScale(1 + Math.sin(tw.progress * Math.PI) * 0.6),
      onComplete: () => {
        doc.destroy();
        const t = this.add.text(b.c.x, b.c.y - 150, `📄 +1  ${title}`, { fontSize: '16px', fontStyle: 'bold', color: '#ffffff', backgroundColor: '#0f766e', padding: { x: 8, y: 4 } })
          .setOrigin(0.5).setDepth(960000).setResolution(TEXT_RES);
        this.tweens.add({ targets: t, y: t.y - 40, alpha: 0, duration: 1800, ease: 'Cubic.easeOut', onComplete: () => t.destroy() });
      } });
  }

  popResult(agentId: string, status: string) {
    const s = this.sprites.get(agentId);
    if (!s) return;
    const good = status === 'PASS';
    const t = this.add.text(s.c.x, s.c.y - 135, good ? '✓ PASS' : status === 'BLOCKED' ? '⛔ BLOCKED' : '✗ FAIL', {
      fontSize: '20px', fontStyle: 'bold', color: '#ffffff', backgroundColor: good ? '#16a34a' : status === 'BLOCKED' ? '#d97706' : '#dc2626', padding: { x: 8, y: 4 },
    }).setOrigin(0.5).setDepth(970000).setResolution(TEXT_RES);
    this.tweens.add({ targets: t, y: t.y - 50, alpha: 0, duration: 1700, ease: 'Cubic.easeOut', onComplete: () => t.destroy() });
    if (good) for (let i = 0; i < 14; i++) {
      const p = this.add.circle(s.c.x, s.c.y - 70, 4, [0x22c55e, 0xfacc15, 0x38bdf8, 0xf472b6][i % 4]).setDepth(969000);
      const ang = (Math.PI * 2 * i) / 14;
      this.tweens.add({ targets: p, x: p.x + Math.cos(ang) * 50, y: p.y + Math.sin(ang) * 40 - 20, alpha: 0, duration: 800, onComplete: () => p.destroy() });
    }
    else this.cameras.main.shake(200, 0.003);
  }

  highlightRooms(ids: string[]) {
    this.roomGlow.clear();
    for (const id of ids) {
      const r = this.mapData.rooms.find((x) => x.id === id);
      if (!r) continue;
      this.diamond(this.roomGlow, r.x0 + 1, r.y0 + 1, r.x1 - r.x0 - 1, r.y1 - r.y0 - 1, 0x3b82f6, 0.12);
      const A = iso(r.x0 + 1, r.y0 + 1), B = iso(r.x1, r.y0 + 1), C = iso(r.x1, r.y1), D = iso(r.x0 + 1, r.y1);
      this.roomGlow.lineStyle(5, 0x3b82f6, 0.85).strokePoints([A, B, C, D] as Phaser.Types.Math.Vector2Like[], true);
    }
  }

  selectAgent(id: string | null) { this.selected = id; }

  follow(id: string | null) {
    const cam = this.cameras.main;
    this.following = id;
    const s = id ? this.sprites.get(id) : undefined;
    if (s) { cam.startFollow(s.c, true, 0.06, 0.06, 0, 40); this.tweens.add({ targets: cam, zoom: Math.max(cam.zoom, 0.9), duration: 700 }); }
    else { cam.stopFollow(); this.events.emit('fit-view'); }
  }

  /** Close-up camera that follows someone without changing the "following" selection (used by auto camera). */
  focus(id: string | null) {
    if (this.cctvCams.length) return;
    const s = id ? this.sprites.get(id) : undefined;
    if (!s) return;
    this.following = id;
    const cam = this.cameras.main;
    cam.startFollow(s.c, true, 0.05, 0.05, 0, 40);
    if (cam.zoom < 0.85) this.tweens.add({ targets: cam, zoom: 0.9, duration: 900, ease: 'Sine.easeInOut' });
  }

  hasSprite(id: string) { return this.sprites.has(id); }

  fitView() { this.follow(null); this.events.emit('fit-view'); }
  setSpeed(speed: number) { this.tweens.timeScale = speed; }
  setPaused(paused: boolean) { if (paused) this.tweens.pauseAll(); else this.tweens.resumeAll(); }

  /** CCTV wall: one camera per agent, laid out by the React page. */
  setCctv(rects: CctvRect[]) {
    this.cctvCams.forEach((c) => this.cameras.remove(c));
    this.cctvCams = [];
    this.cameras.main.setVisible(rects.length === 0);
    for (const r of rects) {
      const s = this.sprites.get(r.id);
      const cam = this.cameras.add(r.x, r.y, r.w, r.h).setZoom(Math.min(1.6, r.h / 260)).setBackgroundColor('#0b1220');
      if (s) cam.startFollow(s.c, true, 0.1, 0.1, 0, 40);
      this.cctvCams.push(cam);
    }
  }

  update() {
    for (const s of this.sprites.values()) s.c.setDepth(s.c.y + (s.c.getData('speaking') ? 400000 : 0));
    this.selection.clear();
    const s = this.selected ? this.sprites.get(this.selected) : undefined;
    if (s) this.selection.lineStyle(4, 0x2563eb, 0.9).strokeEllipse(s.c.x, s.c.y, 62, 26);
  }
}
