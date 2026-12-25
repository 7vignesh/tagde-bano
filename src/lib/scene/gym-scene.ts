import * as THREE from "three";
import type { Gesture } from "@/lib/character/gestures";
import { FOV_DEG, frameCharacter } from "./framing";
import { NEUTRAL_FACE, blendFace, browAngle, targetFace, type Face } from "./face";
import { NEUTRAL, blendPose, targetPose, type Mood, type Pose } from "./poses";

/**
 * The gym and the character, built from primitives so nothing is downloaded.
 * Framework-free: GymStage.tsx owns the lifecycle and feeds in state.
 */

export interface SceneInput {
  mood: Mood;
  gesture: Gesture;
  /** 0..1 live loudness of the character's voice. */
  level: number;
}

export interface GymScene {
  update(input: SceneInput): void;
  /** `coveredBottom`: pixels at the bottom hidden by controls; the character is framed above them. */
  resize(width: number, height: number, coveredBottom?: number, coveredTop?: number): void;
  dispose(): void;
}

const SKIN = 0xc68642;
const SKIN_DARK = 0xa86b32;
const TANK = 0xff6b1a;
const SHORTS = 0x1f2a44;
const HAIR = 0x1a1110;
const SHOE = 0xf5f5f5;

function mat(color: number, roughness = 0.7, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, cast = true) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Text drawn to a canvas, for the wall poster. */
function textTexture(lines: string[], bg: string, fg: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = fg;
  g.textAlign = "center";
  g.textBaseline = "middle";
  lines.forEach((line, i) => {
    g.font = i === 0 ? "bold 76px system-ui, sans-serif" : "bold 40px system-ui, sans-serif";
    g.fillText(line, c.width / 2, 92 + i * 92);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildGym(scene: THREE.Scene) {
  const floor = mesh(new THREE.PlaneGeometry(14, 10), mat(0x2b2b30, 0.95), false);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Rubber mat under the character.
  const rubber = mesh(new THREE.BoxGeometry(2.6, 0.02, 2), mat(0x16161a, 1), false);
  rubber.position.set(0, 0.01, 0.2);
  scene.add(rubber);

  const wallMat = mat(0x3a3f4b, 0.9);
  const back = mesh(new THREE.PlaneGeometry(14, 6), wallMat, false);
  back.position.set(0, 3, -3.5);
  scene.add(back);
  const stripe = mesh(new THREE.PlaneGeometry(14, 0.35), mat(TANK, 0.6), false);
  stripe.position.set(0, 1.25, -3.49);
  scene.add(stripe);
  const side = mesh(new THREE.PlaneGeometry(10, 6), wallMat, false);
  side.position.set(-5, 3, 1.5);
  side.rotation.y = Math.PI / 2;
  scene.add(side);

  // Wall mirror.
  const mirror = mesh(
    new THREE.PlaneGeometry(3.2, 1.8),
    new THREE.MeshStandardMaterial({ color: 0x9fb4c7, roughness: 0.05, metalness: 0.9 }),
    false,
  );
  mirror.position.set(-1.4, 2.2, -3.48);
  scene.add(mirror);

  const poster = mesh(
    new THREE.PlaneGeometry(1.8, 0.9),
    new THREE.MeshBasicMaterial({
      map: textTexture(["NO EXCUSES", "sirf reps, bhai"], "#ff6b1a", "#14141a"),
    }),
    false,
  );
  poster.position.set(2.3, 2.4, -3.48);
  scene.add(poster);

  const iron = mat(0x2a2a2e, 0.35, 0.8);
  const chrome = mat(0xc9ccd1, 0.25, 0.9);

  // Dumbbell rack on the right.
  const rack = new THREE.Group();
  const shelf = mesh(new THREE.BoxGeometry(2.2, 0.08, 0.5), iron);
  shelf.position.y = 0.55;
  rack.add(shelf);
  for (const x of [-1, 1]) {
    const leg = mesh(new THREE.BoxGeometry(0.08, 0.55, 0.45), iron);
    leg.position.set(x, 0.27, 0);
    rack.add(leg);
  }
  for (let i = 0; i < 5; i++) {
    const size = 0.09 + i * 0.012;
    const db = new THREE.Group();
    const bar = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.32, 8), chrome);
    bar.rotation.z = Math.PI / 2;
    db.add(bar);
    for (const s of [-1, 1]) {
      const plate = mesh(new THREE.CylinderGeometry(size, size, 0.07, 14), iron);
      plate.rotation.z = Math.PI / 2;
      plate.position.x = s * 0.14;
      db.add(plate);
    }
    db.position.set(-0.8 + i * 0.4, 0.6 + size, 0);
    rack.add(db);
  }
  rack.position.set(3.1, 0, -2.6);
  scene.add(rack);

  // Squat rack with a loaded barbell on the left.
  const squat = new THREE.Group();
  for (const x of [-0.75, 0.75])
    for (const z of [-0.3, 0.3]) {
      const post = mesh(new THREE.BoxGeometry(0.08, 2.3, 0.08), iron);
      post.position.set(x, 1.15, z);
      squat.add(post);
    }
  const topBar = mesh(new THREE.BoxGeometry(1.6, 0.08, 0.08), iron);
  topBar.position.set(0, 2.3, -0.3);
  squat.add(topBar);
  const barbell = mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.1, 10), chrome);
  barbell.rotation.z = Math.PI / 2;
  barbell.position.set(0, 1.4, 0.3);
  squat.add(barbell);
  for (const s of [-1, 1])
    for (const k of [0, 1]) {
      const plate = mesh(
        new THREE.CylinderGeometry(0.3 - k * 0.07, 0.3 - k * 0.07, 0.05, 24),
        mat(k ? TANK : 0x1b1b1f, 0.5),
      );
      plate.rotation.z = Math.PI / 2;
      plate.position.set(s * (0.88 + k * 0.06), 1.4, 0.3);
      squat.add(plate);
    }
  squat.position.set(-3.1, 0, -2.2);
  squat.rotation.y = 0.35;
  scene.add(squat);

  // Bench in front of the squat rack.
  const bench = new THREE.Group();
  const pad = mesh(new THREE.BoxGeometry(0.4, 0.1, 1.3), mat(0x7a1f1f, 0.6));
  pad.position.y = 0.45;
  bench.add(pad);
  const stand = mesh(new THREE.BoxGeometry(0.08, 0.4, 0.9), iron);
  stand.position.y = 0.2;
  bench.add(stand);
  bench.position.set(-2.4, 0, -0.4);
  bench.rotation.y = 0.35;
  scene.add(bench);

  // Kettlebells on the floor.
  for (const [x, z, c] of [
    [1.9, -0.6, 0x2e7d32],
    [2.3, -0.4, 0xf9a825],
  ] as const) {
    const kb = new THREE.Group();
    const ball = mesh(new THREE.SphereGeometry(0.17, 16, 12), mat(c, 0.6));
    ball.position.y = 0.17;
    kb.add(ball);
    const handle = mesh(new THREE.TorusGeometry(0.1, 0.022, 8, 16, Math.PI), iron);
    handle.position.y = 0.32;
    kb.add(handle);
    kb.position.set(x, 0, z);
    scene.add(kb);
  }
}

interface Rig {
  root: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  face: FaceRig;
  shoulders: { left: THREE.Group; right: THREE.Group };
  elbows: { left: THREE.Group; right: THREE.Group };
  hipsJ: { left: THREE.Group; right: THREE.Group };
  knees: { left: THREE.Group; right: THREE.Group };
}

interface FaceRig {
  brows: THREE.Group[];
  /** Upper eyelids (skin-coloured caps), scaled down to close. */
  lids: THREE.Mesh[];
  pupils: THREE.Mesh[];
  mouth: THREE.Mesh;
  /** Lower lip line, bent by smile. */
  mouthGeo: THREE.BufferGeometry;
  mouthBase: Float32Array;
  teeth: THREE.Mesh;
  teethGeo: THREE.BufferGeometry;
  teethBase: Float32Array;
}

/** Mouth: a flat ribbon whose vertices are bent into a smile or frown per frame. */
const MOUTH_W = 0.15;
/** Eye centre offset from the midline, and eye radius. Cartoon-sized so they read on a phone. */
const EYE_X = 0.092;
const EYE_R = 0.052;
const MOUTH_Y = 0.105;
const TEETH_H = 0.011;
const MOUTH_SEGMENTS = 12;

/** Chunky cartoon gym bro. Pivots sit at joints so poses are plain rotations. */
function buildCharacter(): Rig {
  const skin = mat(SKIN, 0.55);
  const skinDark = mat(SKIN_DARK, 0.6);
  const tank = mat(TANK, 0.75);
  const shorts = mat(SHORTS, 0.8);
  const hair = mat(HAIR, 0.9);
  const shoe = mat(SHOE, 0.6);
  const dark = new THREE.MeshBasicMaterial({ color: 0x111111 });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const root = new THREE.Group();
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  root.add(hips);

  const pelvis = mesh(new THREE.CapsuleGeometry(0.24, 0.12, 6, 14), shorts);
  pelvis.scale.set(1.25, 0.8, 0.85);
  hips.add(pelvis);

  const torso = new THREE.Group();
  torso.position.y = 0.12;
  hips.add(torso);
  // V-taper: wide chest, narrower waist.
  const chest = mesh(new THREE.CylinderGeometry(0.42, 0.28, 0.56, 40), tank);
  chest.position.y = 0.33;
  chest.scale.z = 0.62;
  torso.add(chest);
  const pecs = mesh(new THREE.SphereGeometry(0.4, 40, 24), skin);
  pecs.scale.set(1.08, 0.42, 0.6);
  pecs.position.set(0, 0.66, 0.02);
  torso.add(pecs);
  const traps = mesh(new THREE.SphereGeometry(0.2, 14, 10), skin);
  traps.scale.set(1.9, 0.55, 0.9);
  traps.position.y = 0.72;
  torso.add(traps);
  // Gold chain.
  const chain = mesh(new THREE.TorusGeometry(0.135, 0.02, 10, 40), mat(0xffc107, 0.25, 1));
  chain.position.set(0, 0.79, 0.025);
  chain.rotation.x = Math.PI / 2 - 0.35;
  torso.add(chain);

  const neck = mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.14, 12), skin);
  neck.position.y = 0.8;
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.86;
  torso.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.24, 24, 18), skin);
  skull.scale.set(0.95, 1.08, 0.98);
  skull.position.y = 0.2;
  head.add(skull);
  const jaw = mesh(new THREE.SphereGeometry(0.2, 40, 24), skin);
  jaw.scale.set(0.97, 0.52, 0.88);
  jaw.position.set(0, 0.08, 0.03);
  head.add(jaw);
  const hairTop = mesh(
    new THREE.SphereGeometry(0.245, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2.8),
    hair,
  );
  hairTop.position.y = 0.24;
  hairTop.scale.set(1, 1.05, 1.02);
  head.add(hairTop);
  // Headband.
  const band = mesh(new THREE.TorusGeometry(0.224, 0.024, 12, 48), mat(0xd32f2f, 0.6));
  band.position.y = 0.352;
  band.scale.set(1, 1.03, 1);
  band.rotation.x = Math.PI / 2;
  head.add(band);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.05, 10, 8), skinDark);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(s * 0.23, 0.17, 0);
    head.add(ear);
  }
  const pupils: THREE.Mesh[] = [];
  const lids: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 20, 14), white);
    eye.scale.set(1, 1.1, 0.55);
    eye.position.set(s * EYE_X, 0.215, 0.214);
    head.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), dark);
    pupil.scale.z = 0.5;
    pupil.position.set(s * EYE_X, 0.215, 0.24);
    // Catchlight: a tiny white dot keeps the eyes lively.
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), white);
    glint.position.set(0.009, 0.01, 0.012);
    pupil.add(glint);
    head.add(pupil);
    pupils.push(pupil);
    // Upper lid: a skin hemisphere over the eye, pivoting from the top.
    const lid = new THREE.Mesh(
      new THREE.SphereGeometry(EYE_R + 0.005, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      skin,
    );
    lid.scale.set(1, 1.15, 0.62);
    lid.position.set(s * EYE_X, 0.217, 0.214);
    lid.rotation.x = -0.15;
    head.add(lid);
    lids.push(lid);
  }
  const brows = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * EYE_X, 0.29, 0.232);
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.08, 4, 8), hair);
    b.rotation.z = Math.PI / 2;
    pivot.add(b);
    head.add(pivot);
    return pivot;
  });
  const mouthGeo = new THREE.PlaneGeometry(MOUTH_W, 0.03, MOUTH_SEGMENTS, 1);
  const mouthBase = new Float32Array(mouthGeo.attributes.position.array);
  const mouth = new THREE.Mesh(
    mouthGeo,
    new THREE.MeshBasicMaterial({ color: 0x5c1418, side: THREE.DoubleSide }),
  );
  mouth.position.set(0, MOUTH_Y, 0.226);
  head.add(mouth);
  const teethGeo = new THREE.PlaneGeometry(MOUTH_W * 0.62, TEETH_H, 8, 1);
  const teethBase = new Float32Array(teethGeo.attributes.position.array);
  const teeth = new THREE.Mesh(teethGeo, white);
  teeth.position.set(0, MOUTH_Y, 0.228);
  head.add(teeth);
  const face: FaceRig = {
    brows,
    lids,
    pupils,
    mouth,
    mouthGeo,
    mouthBase,
    teeth,
    teethGeo,
    teethBase,
  };

  function arm(side: 1 | -1) {
    const shoulder = new THREE.Group();
    shoulder.rotation.order = "ZYX";
    shoulder.position.set(side * 0.46, 0.62, 0);
    torso.add(shoulder);
    const delt = mesh(new THREE.SphereGeometry(0.15, 14, 10), skin);
    shoulder.add(delt);
    const upper = mesh(new THREE.CapsuleGeometry(0.11, 0.26, 6, 12), skin);
    upper.position.y = -0.2;
    shoulder.add(upper);
    const bicep = mesh(new THREE.SphereGeometry(0.1, 12, 10), skin);
    bicep.scale.set(1, 1.3, 1);
    bicep.position.set(0, -0.2, 0.05);
    shoulder.add(bicep);
    const elbow = new THREE.Group();
    elbow.position.y = -0.4;
    shoulder.add(elbow);
    const fore = mesh(new THREE.CapsuleGeometry(0.085, 0.24, 6, 12), skin);
    fore.position.y = -0.17;
    elbow.add(fore);
    const wrist = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 12), mat(0xffffff, 0.8));
    wrist.position.y = -0.3;
    elbow.add(wrist);
    const fist = mesh(new THREE.SphereGeometry(0.09, 12, 10), skin);
    fist.position.y = -0.38;
    elbow.add(fist);
    return { shoulder, elbow };
  }
  const left = arm(-1);
  const right = arm(1);

  function leg(side: 1 | -1) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.16, -0.05, 0);
    hips.add(hip);
    const thigh = mesh(new THREE.CapsuleGeometry(0.13, 0.26, 6, 12), shorts);
    thigh.position.y = -0.2;
    hip.add(thigh);
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    const shin = mesh(new THREE.CapsuleGeometry(0.1, 0.28, 6, 12), skin);
    shin.position.y = -0.2;
    knee.add(shin);
    const foot = mesh(new THREE.BoxGeometry(0.17, 0.1, 0.3), shoe);
    foot.position.set(0, -0.42, 0.06);
    knee.add(foot);
    return { hip, knee };
  }
  const leftLeg = leg(-1);
  const rightLeg = leg(1);

  return {
    root,
    hips,
    torso,
    head,
    face,
    shoulders: { left: left.shoulder, right: right.shoulder },
    elbows: { left: left.elbow, right: right.elbow },
    hipsJ: { left: leftLeg.hip, right: rightLeg.hip },
    knees: { left: leftLeg.knee, right: rightLeg.knee },
  };
}

function applyPose(rig: Rig, p: Pose) {
  // Knees bend backwards and the thighs swing forward by half as much, which keeps the feet planted.
  rig.hips.position.y = 0.95 + p.bodyY;
  rig.torso.rotation.x = p.torsoX;
  rig.head.rotation.set(p.headX, p.headY, p.headZ);
  rig.shoulders.left.rotation.set(-p.leftShoulderX, -p.leftTwist, -p.leftShoulderZ);
  rig.shoulders.right.rotation.set(-p.rightShoulderX, p.rightTwist, p.rightShoulderZ);
  rig.elbows.left.rotation.x = -p.leftElbow;
  rig.elbows.right.rotation.x = -p.rightElbow;
  for (const s of ["left", "right"] as const) {
    rig.hipsJ[s].rotation.x = -p.knee * 0.55;
    rig.knees[s].rotation.x = p.knee;
  }
}

/**
 * Applies the expression plus lip-sync. `open` (0..1) is the speech level.
 * The mouth is a ribbon: smile bends its corners up, opening stretches it
 * vertically, and teeth show on a grin.
 */
function applyFace(f: FaceRig, e: Face, open: number) {
  const sides = [-1, 1] as const;
  f.brows.forEach((b, i) => {
    const raise = i === 0 ? e.browL : e.browR;
    b.position.y = 0.29 + raise * 0.014 + open * 0.006;
    // Tilt: inner end down for determination, up for worry.
    b.rotation.z = browAngle(sides[i], e.browTilt);
  });
  f.lids.forEach((lid) => {
    // Closed lids drop over the eye; open lids tuck up out of sight.
    const closed = Math.min(1, Math.max(0, e.lid));
    lid.rotation.x = -0.15 - (1 - closed) * 1.25;
  });
  f.pupils.forEach((p, i) => {
    p.position.x = sides[i] * EYE_X + e.gazeX * 0.016;
    p.position.y = 0.215 + e.gazeY * 0.016;
  });
  const opening = Math.min(1, open + e.jaw);
  const stretch = 1 + Math.max(0, e.smile) * 0.12 - opening * 0.08;
  // u: -1..1 across the mouth. Smile bends the corners up, a frown bends them down.
  const curve = (u: number) => e.smile * 0.028 * u * u;
  const height = (u: number) => 0.004 + opening * 0.045 * (1 - u * u * 0.6);
  const sag = opening * 0.01;

  const pos = f.mouthGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = f.mouthBase[i * 3];
    const top = f.mouthBase[i * 3 + 1] > 0;
    const u = x / (MOUTH_W / 2);
    pos.setY(i, curve(u) + (top ? height(u) / 2 : -height(u) / 2 - sag));
    pos.setX(i, x * stretch);
  }
  pos.needsUpdate = true;

  // Teeth hang from the upper lip and never take more than half the opening.
  const showTeeth = e.smile > 0.5 && opening > 0.15;
  f.teeth.visible = showTeeth;
  if (showTeeth) {
    const tp = f.teethGeo.attributes.position;
    for (let i = 0; i < tp.count; i++) {
      const x = f.teethBase[i * 3];
      const top = f.teethBase[i * 3 + 1] > 0;
      const u = x / (MOUTH_W / 2);
      const lip = curve(u) + height(u) / 2 - 0.0008;
      const h = Math.min(TEETH_H, height(u) * 0.5);
      tp.setY(i, top ? lip : lip - h);
      tp.setX(i, x * stretch);
    }
    tp.needsUpdate = true;
  }
}

export function createGymScene(canvas: HTMLCanvasElement, reducedMotion: boolean): GymScene {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "low-power",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1d2028);
  scene.fog = new THREE.Fog(0x1d2028, 7, 14);

  const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 50);
  camera.position.set(0, 1.45, 5.2);
  camera.lookAt(0, 0.95, 0);

  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2a1a, 1.1));
  const key = new THREE.DirectionalLight(0xfff1dd, 2.2);
  key.position.set(2.5, 5, 3.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -1;
  scene.add(key);
  const rim = new THREE.PointLight(0xff8a3d, 6, 8);
  rim.position.set(-2.5, 2.8, -1.5);
  scene.add(rim);

  buildGym(scene);
  const rig = buildCharacter();
  rig.root.position.set(0, 0, 0.2);
  scene.add(rig.root);

  let input: SceneInput = { mood: "idle", gesture: "talk", level: 0 };
  let pose: Pose = NEUTRAL;
  let face: Face = NEUTRAL_FACE;
  let gestureStart = 0;
  let lastGesture: Gesture = input.gesture;
  let lastMood: Mood = input.mood;
  const timer = new THREE.Timer();
  timer.connect(document);
  let elapsed = 0;

  function frame() {
    timer.update();
    const dt = timer.getDelta();
    elapsed += dt;
    // Restart the gesture cycle when a new reply starts so it opens with its key move.
    if (input.gesture !== lastGesture || (input.mood === "speaking" && lastMood !== "speaking")) {
      gestureStart = elapsed;
    }
    lastGesture = input.gesture;
    lastMood = input.mood;
    const t = reducedMotion ? 0.3 : elapsed - gestureStart;
    const target = targetPose(input.mood, input.gesture, t, input.level);
    pose = reducedMotion ? target : blendPose(pose, target, dt, 9);
    applyPose(rig, pose);
    // The face uses wall-clock time so blinks keep their rhythm across gestures.
    face = blendFace(face, targetFace(input.mood, input.gesture, elapsed, reducedMotion), dt);
    applyFace(rig.face, face, pose.mouth);
    // Keep facing the user, with a slight turn while thinking.
    const turn = input.mood === "thinking" ? 0.25 : 0;
    rig.root.rotation.y += (turn - rig.root.rotation.y) * Math.min(1, dt * 4);
    renderer.render(scene, camera);
  }
  renderer.setAnimationLoop(frame);

  return {
    update(next) {
      input = next;
    },
    resize(width, height, coveredBottom = 0, coveredTop = 0) {
      if (width <= 0 || height <= 0) return;
      renderer.setSize(width, height, false);
      const f = frameCharacter(width, height, coveredBottom, coveredTop);
      // Fog follows the camera, so pulling back for a phone does not wash out the back wall.
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = f.distance + 3;
        scene.fog.far = f.distance + 11;
      }
      camera.aspect = f.aspect;
      camera.position.set(...f.position);
      camera.lookAt(...f.target);
      if (f.viewOffset) camera.setViewOffset(...f.viewOffset);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    },
    dispose() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const m = o.material as THREE.Material & { map?: THREE.Texture | null };
          m.map?.dispose();
          m.dispose();
        }
      });
      renderer.dispose();
    },
  };
}
