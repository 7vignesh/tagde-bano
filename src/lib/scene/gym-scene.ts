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

const SKIN = 0xad6948;
const SKIN_DARK = 0x8f5038;
const TANK = 0x40504a;
const SHORTS = 0x242322;
const HAIR = 0x211815;
const SHOE = 0xc7b7a2;
const WALL = 0x242722;

function mat(color: number, roughness = 0.7, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, cast = true) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Revolve a smoothed silhouette around the vertical axis. */
function sculpt(profile: [number, number][], depth = 1) {
  const points = profile.map(([radius, height]) => new THREE.Vector3(radius, height, 0));
  const contour = new THREE.CatmullRomCurve3(points).getPoints(36);
  const geometry = new THREE.LatheGeometry(
    contour.map(({ x, y }) => new THREE.Vector2(Math.max(0, x), y)),
    36,
  );
  geometry.scale(1, 1, depth);
  return geometry;
}

function buildGym(scene: THREE.Scene) {
  const floor = mesh(new THREE.PlaneGeometry(14, 10), mat(0x2b2b30, 0.95), false);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Rubber mat under the character.
  const rubber = mesh(new THREE.BoxGeometry(2.6, 0.02, 2), mat(0x16161a, 1), false);
  rubber.position.set(0, 0.01, 0.2);
  scene.add(rubber);

  const wallMat = mat(WALL, 0.9);
  const back = mesh(new THREE.PlaneGeometry(14, 6), wallMat, false);
  back.position.set(0, 3, -3.5);
  scene.add(back);
  const side = mesh(new THREE.PlaneGeometry(10, 6), wallMat, false);
  side.position.set(-5, 3, 1.5);
  side.rotation.y = Math.PI / 2;
  scene.add(side);

  const panelMat = mat(0x31352f, 0.87);
  for (let i = -5; i <= 5; i++) {
    const panel = mesh(new THREE.BoxGeometry(1.13, 3.7, 0.07), panelMat, false);
    panel.position.set(i * 1.18, 1.85, -3.45);
    scene.add(panel);
  }
  const fixtureMat = new THREE.MeshBasicMaterial({ color: 0xffbf83 });
  for (const x of [-1.95, 1.95]) {
    const fixture = mesh(new THREE.BoxGeometry(0.035, 1.7, 0.04), fixtureMat, false);
    fixture.position.set(x, 2.15, -3.37);
    scene.add(fixture);
    const spill = new THREE.PointLight(0xff9e62, 7, 3.2);
    spill.position.set(x, 2.25, -3.05);
    scene.add(spill);
  }

  const iron = mat(0x303237, 0.48, 0.45);
  const chrome = mat(0xa3a9a7, 0.38, 0.55);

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
  rack.position.set(2.5, 0, -2.4);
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
  squat.position.set(-2.45, 0, -2.1);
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
    [1.9, -0.6, 0x374543],
    [2.3, -0.4, 0xbc854b],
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
const MOUTH_W = 0.145;
/** Eye centre offset from the midline, and eye radius. Cartoon-sized so they read on a phone. */
const EYE_X = 0.086;
const EYE_R = 0.039;
const MOUTH_Y = 0.105;
const TEETH_H = 0.011;
const MOUTH_SEGMENTS = 12;

/** Original stylized lifter. Pivots sit at anatomical joints. */
function buildCharacter(): Rig {
  const skin = mat(SKIN, 0.55);
  const skinDark = mat(SKIN_DARK, 0.6);
  const tank = mat(TANK, 0.75);
  const shorts = mat(SHORTS, 0.8);
  const hair = mat(HAIR, 0.9);
  const shoe = mat(SHOE, 0.6);
  const dark = new THREE.MeshBasicMaterial({ color: 0x111111 });
  const white = new THREE.MeshBasicMaterial({ color: 0xf1e2d2 });
  const trim = mat(0xa89473, 0.83);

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
  const chest = mesh(
    sculpt(
      [
        [0, 0.02],
        [0.24, 0.03],
        [0.285, 0.16],
        [0.35, 0.33],
        [0.422, 0.53],
        [0.41, 0.63],
        [0.3, 0.71],
        [0.15, 0.75],
        [0, 0.75],
      ],
      0.64,
    ),
    tank,
  );
  torso.add(chest);
  const neckline = new THREE.CatmullRomCurve3(
    [
      [-0.154, 0.729, 0.12],
      [-0.089, 0.702, 0.191],
      [0, 0.687, 0.222],
      [0.089, 0.702, 0.191],
      [0.154, 0.729, 0.12],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  );
  const collar = mesh(new THREE.TubeGeometry(neckline, 24, 0.007, 6, false), trim);
  torso.add(collar);
  const neck = mesh(
    sculpt(
      [
        [0.22, 0.67],
        [0.16, 0.73],
        [0.105, 0.81],
        [0.112, 0.93],
      ],
      0.91,
    ),
    skin,
  );
  torso.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.86;
  torso.add(head);
  const skullGeometry = sculpt(
    [
      [0, -0.018],
      [0.113, 0.008],
      [0.176, 0.058],
      [0.204, 0.13],
      [0.223, 0.22],
      [0.218, 0.31],
      [0.183, 0.394],
      [0.1, 0.437],
      [0, 0.452],
    ],
    0.96,
  );
  const headPositions = skullGeometry.attributes.position;
  const beardColor = new THREE.Color(0x3d2a23);
  const complexion = new THREE.Color(SKIN);
  const cheek = new THREE.Color(0xb26a4c);
  const surfaceColor = new THREE.Color();
  const faceColors = [];
  for (let i = 0; i < headPositions.count; i++) {
    const x = headPositions.getX(i);
    const y = headPositions.getY(i);
    const z = headPositions.getZ(i);
    const cheekWeight = Math.exp(
      -(((Math.abs(x) - 0.135) / 0.052) ** 2 + ((y - 0.17) / 0.05) ** 2),
    );
    const beardLine = 0.079 + 0.12 * THREE.MathUtils.smoothstep(Math.abs(x), 0.075, 0.21);
    const stubble =
      (1 - THREE.MathUtils.smoothstep(y, beardLine - 0.014, beardLine + 0.014)) *
      THREE.MathUtils.smoothstep(z, -0.05, 0.03);
    surfaceColor.copy(complexion).lerp(cheek, cheekWeight).lerp(beardColor, stubble);
    faceColors.push(surfaceColor.r, surfaceColor.g, surfaceColor.b);
  }
  skullGeometry.setAttribute("color", new THREE.Float32BufferAttribute(faceColors, 3));
  head.add(
    mesh(skullGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66 })),
  );
  const nose = mesh(
    sculpt(
      [
        [0, 0],
        [0.031, 0.008],
        [0.039, 0.025],
        [0.024, 0.05],
        [0.018, 0.088],
        [0, 0.105],
      ],
      0.86,
    ),
    skin,
  );
  nose.rotation.x = -0.32;
  nose.position.set(0, 0.131, 0.195);
  head.add(nose);
  const hairTop = mesh(
    new THREE.SphereGeometry(0.228, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2.05),
    hair,
  );
  hairTop.position.y = 0.273;
  hairTop.scale.set(1, 0.84, 1.02);
  hairTop.rotation.x = -0.23;
  head.add(hairTop);
  const quiffGeometry = new THREE.SphereGeometry(1, 48, 24);
  const quiffVertices = quiffGeometry.attributes.position;
  for (let i = 0; i < quiffVertices.count; i++) {
    const x = quiffVertices.getX(i);
    const y = quiffVertices.getY(i);
    const z = quiffVertices.getZ(i);
    const crest = y * (0.069 + Math.max(0, z) * 0.029);
    quiffVertices.setXYZ(i, x * 0.211 - y * 0.044, crest + x * 0.027, z * 0.171);
  }
  quiffGeometry.computeVertexNormals();
  const quiff = mesh(quiffGeometry, mat(0x29201b, 0.58));
  quiff.position.set(-0.014, 0.408, 0.04);
  head.add(quiff);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.05, 10, 8), skinDark);
    ear.scale.set(0.5, 1, 0.8);
    ear.position.set(s * 0.23, 0.17, 0);
    head.add(ear);
  }
  const stud = mesh(new THREE.SphereGeometry(0.011, 12, 8), mat(0xbe8952, 0.31, 0.38));
  stud.position.set(-0.236, 0.142, 0.04);
  head.add(stud);
  const pupils: THREE.Mesh[] = [];
  const lids: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(EYE_R, 20, 14), white);
    eye.scale.set(1.18, 0.68, 0.55);
    eye.position.set(s * EYE_X, 0.215, 0.203);
    head.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.02, 14, 10), dark);
    pupil.scale.z = 0.5;
    pupil.position.set(s * EYE_X, 0.215, 0.224);
    // Catchlight: a tiny white dot keeps the eyes lively.
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.005, 8, 6), white);
    glint.position.set(0.009, 0.01, 0.012);
    pupil.add(glint);
    head.add(pupil);
    pupils.push(pupil);
    // Upper lid: a skin hemisphere over the eye, pivoting from the top.
    const lid = new THREE.Mesh(
      new THREE.SphereGeometry(EYE_R + 0.005, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      skin,
    );
    lid.scale.set(1.12, 0.8, 0.61);
    lid.position.set(s * EYE_X, 0.216, 0.204);
    lid.rotation.x = -0.15;
    head.add(lid);
    lids.push(lid);
  }
  const brows = [-1, 1].map((s) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * EYE_X, 0.269, 0.215);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.059, 20, 12), hair);
    b.scale.set(1, 0.24, 0.35);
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
  mouth.position.set(0, MOUTH_Y, 0.217);
  head.add(mouth);
  const teethGeo = new THREE.PlaneGeometry(MOUTH_W * 0.62, TEETH_H, 8, 1);
  const teethBase = new Float32Array(teethGeo.attributes.position.array);
  const teeth = new THREE.Mesh(teethGeo, white);
  teeth.position.set(0, MOUTH_Y, 0.219);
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
    shoulder.position.set(side * 0.405, 0.594, 0);
    torso.add(shoulder);
    const upper = mesh(
      sculpt(
        [
          [0, -0.44],
          [0.081, -0.4],
          [0.099, -0.31],
          [0.136, -0.19],
          [0.153, -0.055],
          [0.134, 0.032],
          [0.073, 0.089],
          [0, 0.104],
        ],
        0.92,
      ),
      skin,
    );
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -0.4;
    shoulder.add(elbow);
    const fore = mesh(
      sculpt(
        [
          [0, -0.34],
          [0.054, -0.31],
          [0.065, -0.24],
          [0.093, -0.115],
          [0.097, -0.045],
          [0.071, 0.03],
          [0, 0.055],
        ],
        0.88,
      ),
      skin,
    );
    elbow.add(fore);
    const wrist = mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.063, 24), trim);
    wrist.position.y = -0.3;
    elbow.add(wrist);
    const fist = mesh(new THREE.SphereGeometry(0.084, 24, 16), skin);
    fist.scale.set(0.88, 1.05, 0.72);
    fist.position.y = -0.38;
    elbow.add(fist);
    const thumb = mesh(new THREE.SphereGeometry(0.038, 16, 12), skin);
    thumb.scale.set(0.78, 1.32, 1);
    thumb.position.set(-side * 0.049, -0.362, 0.046);
    elbow.add(thumb);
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
    b.position.y = 0.269 + raise * 0.016 + open * 0.006;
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
  scene.background = new THREE.Color(WALL);
  scene.fog = new THREE.Fog(WALL, 7, 14);

  const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 50);
  camera.position.set(0, 1.45, 5.2);
  camera.lookAt(0, 0.95, 0);

  scene.add(new THREE.HemisphereLight(0xe4e7db, 0x594237, 1.35));
  const key = new THREE.DirectionalLight(0xffe0b9, 2.4);
  key.position.set(-2.5, 4.1, 3.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3;
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -1;
  scene.add(key);
  const rim = new THREE.PointLight(0xffa769, 16, 6);
  rim.position.set(1.7, 2.85, -0.95);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xd9e9e4, 0.75);
  fill.position.set(3, 2, 4);
  scene.add(fill);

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
