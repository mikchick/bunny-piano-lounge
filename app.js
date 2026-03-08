/* ============================================================
 *  BUNNY'S DREAMWEAVER LOUNGE — app.js
 *  A dream-infused virtual jazz bar driven by real-time MIDI
 * ============================================================
 *
 *  HOW TO RUN
 *  ----------
 *  1. Open index.html in Chrome or Edge (Web MIDI needs these browsers).
 *  2. Click "Connect MIDI Piano" → allow MIDI access → play!
 *  3. If no hardware piano available, click "Use Virtual Keyboard"
 *     and play with your computer keyboard (A-; white keys, W/E/T/Y/U/O/P black keys).
 *
 *  KNOWN LIMITATIONS
 *  -----------------
 *  • Web MIDI API only works in Chromium-based browsers.
 *  • Audio context unlock requires the first user gesture.
 *  • Visuals use Three.js primitives only (no GLTF models).
 *  • No real backend — Claude AI calls are simulated (see generateHealingStory()).
 *  • Piano sound is synthesised (no real samples).
 *
 *  ADDING REAL CLAUDE AI
 *  ---------------------
 *  In generateHealingStory() replace the mock setTimeout with:
 *    const resp = await fetch('https://api.anthropic.com/v1/messages', {
 *      method: 'POST',
 *      headers: {
 *        'x-api-key': 'YOUR_API_KEY',
 *        'anthropic-version': '2023-06-01',
 *        'content-type': 'application/json',
 *      },
 *      body: JSON.stringify({
 *        model: 'claude-opus-4-6',
 *        max_tokens: 120,
 *        messages: [{ role: 'user', content:
 *          `A bar patron (${patron.name} the ${patron.species}) feels: "${patron.woe}".
 *           The pianist just played in a ${mood} mood. Write a 2-sentence poetic healing
 *           resolution for this patron.` }]
 *      })
 *    });
 *    const data = await resp.json();
 *    return data.content[0].text;
 *
 *  NEXT STEPS
 *  ----------
 *  • Real piano samples via Tone.Sampler + a CDN soundfont URL
 *  • GLTF bunny model via THREE.GLTFLoader
 *  • Post-processing: BloomPass for neon glow (THREE.EffectComposer)
 *  • Multiplayer viewing via Socket.io
 *  • Mobile touch support for virtual keyboard
 *  • More lucid dream stories + Claude-generated branch choices
 * ============================================================ */

'use strict';

// ============================================================
// CLAUDE AI CONFIG
// Set apiKey to your Anthropic API key to enable real healing
// stories generated live by Claude.
//
// ⚠️  Browser → Anthropic direct calls currently fail CORS.
//     Two easy options to make it work:
//     A) Run a tiny proxy:  npx cors-anywhere (localhost:8080)
//        then set proxyUrl to 'http://localhost:8080/'
//     B) Use a one-line Cloudflare Worker that forwards the
//        request with your key injected server-side.
//
// Get a key at: https://console.anthropic.com
// ============================================================
const CLAUDE_CONFIG = {
  apiKey:   '',                // ← paste your key here
  proxyUrl: '',                // ← optional CORS proxy prefix (see above)
  model:    'claude-haiku-4-5-20251001',
};

// ============================================================
// §1  CONFIGURATION
// ============================================================
const CFG = {
  STOP_SILENCE_MS:   11000,  // ms of silence before performance ends
  MOOD_WINDOW_MS:    5000,   // rolling window for mood analysis
  MAX_NOTE_HISTORY:  120,    // keep last N note events
  HEAL_SUSTAIN_MS:   3200,   // how long correct mood must hold to heal a patron
  BASE_SHARD_SCORE:  10,     // shards per 30-note threshold
  CLAP_PARTICLE_CNT: 80,     // number of confetti pieces
  LUCID_UNLOCK_SETS: 5,      // sets needed to unlock lucid mode
};

const MOOD_META = {
  neutral:     { icon: '🎵', label: 'Neutral',     color: '#a070ff' },
  happy:       { icon: '🌸', label: 'Joyful',      color: '#ffd700' },
  melancholic: { icon: '🌧️', label: 'Melancholic', color: '#40a0ff' },
  energetic:   { icon: '✨', label: 'Energetic',   color: '#ffffff' },
  atonal:      { icon: '🌀', label: 'Surreal',     color: '#c040ff' },
};

// ============================================================
// §2  GLOBAL STATE
// ============================================================
const STATE = {
  phase:         'start',   // start | playing | ended | shop | lucid
  mood:          'neutral',
  moodIntensity: 0,
  energy:        0,
  estimatedBPM:  0,         // smoothed notes-per-minute from recent hits
  noteHistory:   [],        // { note, velocity, time }
  activeNotes:   new Set(),
  dreamShards:   0,
  totalSets:     0,
  lucidUnlocked: false,
  stopTimer:     null,
  perfTimerInterval: null,
  currentSet: {
    startTime:     0,
    noteCount:     0,
    healedCount:   0,
    moodHistory:   [],   // { mood, time }
    score:         0,
  },
  customizations: {
    glowEars:        false,
    floatingHat:     false,
    scarf:           false,
    starryCeiling:   false,
    crystalKeys:     false,
    beachAnnex:      false,
  },
  patronHealTimers: {}, // patronId → timestamp when correct mood started
};

// ============================================================
// §3  THREE.JS GLOBALS
// ============================================================
let scene, camera, renderer, clock;
let animationId;
let t = 0; // accumulated time (seconds)

const SCENE = {
  bunny:      null,   // THREE.Group
  patrons:    [],     // array of { group, headMesh, bodyMesh, woeText }
  piano:      null,   // THREE.Group
  particles:  {},     // { dream, happy, melancholy, energy, atonal }
  lights:     {},     // { ambient, piano, window, bar, mood }
  windows:    [],     // window plane meshes (two)
  tables:     [],     // table groups (one per patron)
  hat:        null,   // optional floating hat mesh
  scarf:      null,   // optional scarf mesh
  starField:  null,   // ceiling star particles
  floorMesh:  null,
  wallMeshes: [],
  ceilingMesh: null,
};

// ============================================================
// §4  PATRON DEFINITIONS
// ============================================================
const PATRON_DATA = [
  {
    id: 0, name: 'Fern',  species: 'Fox',
    color: 0xe05010,
    woe: 'I feel so lost in this glittering city…',
    healedBy: 'happy',
    healStory: "Fern's lost streets bloomed into golden boulevards, every neon sign whispering: you were never truly alone.",
    pos: { x: -5.5, z: 1 },
  },
  {
    id: 1, name: 'Milo',  species: 'Deer',
    color: 0xb8a070,
    woe: 'My heart carries such weight tonight…',
    healedBy: 'melancholic',
    healStory: "Milo's grief was given a name and a melody, and it floated away like blue smoke toward the stars.",
    pos: { x: -4, z: 4 },
  },
  {
    id: 2, name: 'Luna',  species: 'Cat',
    color: 0x9060d0,
    woe: 'I have forgotten how to dream…',
    healedBy: 'energetic',
    healStory: "Luna's forgotten dreams burst back like a comet, trailing violet sparks through the corridors of sleep.",
    pos: { x: 5.5, z: 1 },
  },
  {
    id: 3, name: 'Coco',  species: 'Bear',
    color: 0x7a4020,
    woe: 'Everything feels beautifully wrong…',
    healedBy: 'atonal',
    healStory: 'Coco embraced the beautiful wrongness; in the dissonance they found a chord that was entirely their own.',
    pos: { x: 4, z: 4 },
  },
  {
    id: 4, name: 'Pip',   species: 'Bird',
    color: 0xd0c020,
    woe: 'Love slipped through my feathers like rain…',
    healedBy: 'happy',
    healStory: "Pip's rain became a warm spring shower; every drop that fell grew a tiny flower on the floor below.",
    pos: { x: 0, z: 6 },
  },
];

// ============================================================
// §5  SHOP ITEM DEFINITIONS
// ============================================================
const SHOP_ITEMS = [
  { id: 'glowEars',      name: '✨ Glowing Ears',     desc: "Bunny's ears emit a soft neon glow", cost: 20,  key: 'glowEars'       },
  { id: 'floatingHat',   name: '🎩 Floating Top Hat', desc: "A gentleman's hat drifts above Bunny", cost: 30, key: 'floatingHat'   },
  { id: 'scarf',         name: '🧣 Dream Scarf',       desc: 'A shimmering rainbow scarf', cost: 15, key: 'scarf'               },
  { id: 'starryCeiling', name: '🌌 Starry Ceiling',   desc: 'A galaxy of stars fills the ceiling', cost: 40, key: 'starryCeiling' },
  { id: 'crystalKeys',   name: '💎 Crystal Keys',     desc: 'Piano keys glow with inner light', cost: 25, key: 'crystalKeys'    },
  { id: 'beachAnnex',    name: '🏖️ Beach Jazz Annex',  desc: 'A new door reveals a sunset beach', cost: 60, key: 'beachAnnex'     },
];

// ============================================================
// §6  THREE.JS INITIALISATION
// ============================================================
function initThreeJS() {
  const canvas = document.getElementById('game-canvas');

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x080814);
  scene.fog = new THREE.FogExp2(0x0d0820, 0.025);

  camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 80);
  camera.position.set(0, 7.5, 13);
  camera.lookAt(0, 2.5, 0);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  clock = new THREE.Clock();

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}

// ============================================================
// §7  SCENE GEOMETRY — helpers
// ============================================================
function mkBox(w, h, d, color, x, y, z, ry = 0) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshLambertMaterial({ color })
  );
  m.position.set(x, y, z);
  m.rotation.y = ry;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function mkSphere(r, color, x, y, z, segs = 16) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(r, segs, segs),
    new THREE.MeshLambertMaterial({ color })
  );
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}
function mkCyl(rt, rb, h, color, x, y, z, rx = 0, rz = 0) {
  const m = new THREE.Mesh(
    new THREE.CylinderGeometry(rt, rb, h, 12),
    new THREE.MeshLambertMaterial({ color })
  );
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.rotation.z = rz;
  m.castShadow = true;
  return m;
}

// ============================================================
// §8  SCENE GEOMETRY — room
// ============================================================
function buildRoom() {
  // Floor — dark wood
  const floor = mkBox(28, 0.2, 28, 0x2a1a00, 0, -0.1, 0);
  floor.receiveShadow = true;
  scene.add(floor);
  SCENE.floorMesh = floor;

  // Back wall
  const bw = mkBox(28, 14, 0.3, 0x0f0520, 0, 7, -11);
  scene.add(bw);

  // Side walls
  const lw = mkBox(0.3, 14, 28, 0x0d0420, -11, 7, 0);
  const rw = mkBox(0.3, 14, 28, 0x0d0420,  11, 7, 0);
  scene.add(lw); scene.add(rw);

  // Ceiling
  const ceil = mkBox(28, 0.2, 28, 0x07040f, 0, 14, 0);
  ceil.receiveShadow = true;
  scene.add(ceil);
  SCENE.ceilingMesh = ceil;

  SCENE.wallMeshes = [bw, lw, rw];

  // Stage platform
  const stage = mkBox(11, 0.3, 7, 0x1f0e00, 0, 0.15, -7);
  scene.add(stage);

  // Stage trim / edge
  const stageEdge = mkBox(11, 0.06, 0.2, 0x4a2200, 0, 0.3, -3.5);
  scene.add(stageEdge);

  // Red curtains (left + right of stage)
  const curtL = mkBox(2.2, 9, 0.15, 0x3d001a, -5.5, 4.5, -10.9);
  const curtR = mkBox(2.2, 9, 0.15, 0x3d001a,  5.5, 4.5, -10.9);
  scene.add(curtL); scene.add(curtR);

  buildWindows();
  buildBar();
}

// ============================================================
// §9  SCENE GEOMETRY — windows
// ============================================================
function buildWindows() {
  // Two windows on the back wall — they change colour with mood
  const winMat = () => new THREE.MeshBasicMaterial({
    color: 0x1a2a6a, transparent: true, opacity: 0.85
  });

  // Window frame helper
  function mkWindow(x) {
    const g = new THREE.Group();
    // outer frame (dark)
    g.add(mkBox(3.8, 4.5, 0.12, 0x1a0a00, 0, 0, 0));
    // inner glass pane
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(3.0, 3.8),
      winMat()
    );
    pane.position.z = 0.07;
    g.add(pane);
    // window sill
    g.add(mkBox(4.0, 0.18, 0.28, 0x2a1400, 0, -2.35, 0.1));
    g.position.set(x, 6.2, -10.84);
    SCENE.windows.push(pane);
    return g;
  }
  scene.add(mkWindow(-4.5));
  scene.add(mkWindow( 4.5));
}

// ============================================================
// §10  SCENE GEOMETRY — bar counter
// ============================================================
function buildBar() {
  // Counter top
  scene.add(mkBox(2.5, 0.28, 9, 0x2a1200,  9.8, 3.5, -1));
  // Counter front face
  scene.add(mkBox(0.28, 3.5, 9, 0x1f0e00, 10.7, 1.75, -1));
  // Bar shelving on the wall
  for (let i = 0; i < 3; i++) {
    scene.add(mkBox(1.8, 0.14, 7, 0x3a1e00, 10.4, 5 + i * 1.4, -1.2));
  }
  // Bar stools (3)
  for (let i = 0; i < 3; i++) {
    const z = -3 + i * 2;
    scene.add(mkCyl(0.36, 0.36, 0.12, 0x3a2060,  9, 3.62, z));
    scene.add(mkCyl(0.06, 0.06, 3.5,  0x1a0e30,  9, 1.75, z));
    scene.add(mkCyl(0.38, 0.38, 0.08, 0x1a0e30,  9, 0,    z));
  }
  // Glowing bottles (purely decorative boxes)
  const bottleColors = [0xff3366, 0x33ddff, 0xffcc00, 0x44ff88];
  for (let i = 0; i < 4; i++) {
    const b = mkBox(0.28, 0.9, 0.28, bottleColors[i % 4], 10.3, 5.6 + i * 0.14, -4 + i * 1.3);
    b.material.emissive = new THREE.Color(bottleColors[i % 4]);
    b.material.emissiveIntensity = 0.25;
    scene.add(b);
  }
}

// ============================================================
// §11  SCENE GEOMETRY — grand piano
// ============================================================
function buildPiano() {
  const g = new THREE.Group();

  // Main body
  const body = mkBox(4.2, 1.6, 2.6, 0x0a0a0a, 0, 0, 0);
  body.material = new THREE.MeshLambertMaterial({ color: 0x0a0a0a });
  g.add(body);

  // Lid (open, angled)
  const lid = mkBox(4.2, 0.1, 2.6, 0x151515, 0, 0.85, 0);
  lid.rotation.x = -0.22;
  lid.position.z = -0.3;
  g.add(lid);

  // Lid support stick
  const stick = mkCyl(0.04, 0.04, 1.4, 0x303030, 1.6, 1.4, -0.9);
  stick.rotation.z = 0.28;
  g.add(stick);

  // Key area — white keys strip
  const keybed = mkBox(3.8, 0.14, 0.56, 0xddd0ff, 0, 0.87, 1.35);
  keybed.material = new THREE.MeshLambertMaterial({ color: 0xe8deff });
  g.add(keybed);
  SCENE.pianoKeys = keybed; // reference for crystal-keys upgrade

  // Black keys strip
  const bkeys = mkBox(3.5, 0.18, 0.32, 0x050510, 0, 0.97, 1.18);
  g.add(bkeys);

  // Keyboard fallboard (closed strip)
  const fallboard = mkBox(4.0, 0.5, 0.14, 0x121212, 0, 0.6, 1.5);
  g.add(fallboard);

  // Piano legs (3)
  [[-1.6, 0, -0.9], [1.6, 0, -0.9], [0, 0, 1.0]].forEach(([lx, , lz]) => {
    g.add(mkCyl(0.1, 0.1, 1.6, 0x0d0d0d, lx, -1.0, lz));
  });

  // Sheet music stand
  const stand = mkBox(1.8, 1.0, 0.06, 0x1a1a1a, 0, 1.6, 0.9);
  stand.rotation.x = 0.3;
  g.add(stand);
  // Music sheet
  const sheet = mkBox(1.6, 0.9, 0.02, 0xf0e8ff, 0, 1.62, 0.85);
  sheet.rotation.x = 0.3;
  g.add(sheet);

  g.position.set(0, 1.4, -7.2);
  scene.add(g);
  SCENE.piano = g;
}

// ============================================================
// §12  SCENE GEOMETRY — bunny character
// ============================================================
function buildBunny() {
  const g = new THREE.Group();
  const pink     = 0xffb3d9;
  const pinkLt   = 0xffd6ea;
  const pinkDeep = 0xff80aa;

  // Body
  const body = mkSphere(0.88, pink, 0, 1.1, 0);
  body.scale.y = 1.1;
  g.add(body);

  // Head
  const head = mkSphere(0.74, pink, 0, 2.5, 0);
  g.add(head);
  SCENE.bunnyHead = head;

  // Ears
  function mkEar(sx) {
    const eg = new THREE.Group();
    const outer = mkBox(0.26, 1.6, 0.18, pink, 0, 0, 0);
    const inner = mkBox(0.16, 1.3, 0.09, pinkLt, 0, 0, 0.06);
    eg.add(outer); eg.add(inner);
    eg.position.set(sx * 0.3, 3.65, 0);
    eg.rotation.z = sx * 0.08;
    return eg;
  }
  // Store ear outer-mesh refs so glowEars upgrade can target them directly
  const earGroupL = mkEar(-1);
  const earGroupR = mkEar( 1);
  g.add(earGroupL);
  g.add(earGroupR);
  SCENE.earMeshL = earGroupL.children[0]; // outer pink box
  SCENE.earMeshR = earGroupR.children[0];

  // Eyes
  const eyeL = mkSphere(0.1, 0x080820, -0.24, 2.58, 0.62, 10);
  const eyeR = mkSphere(0.1, 0x080820,  0.24, 2.58, 0.62, 10);
  // eye shine
  const shineL = mkSphere(0.035, 0xffffff, -0.21, 2.61, 0.7, 8);
  const shineR = mkSphere(0.035, 0xffffff,  0.27, 2.61, 0.7, 8);
  g.add(eyeL); g.add(eyeR);
  g.add(shineL); g.add(shineR);

  // Cheeks
  const ckL = mkSphere(0.26, 0xff6699, -0.34, 2.42, 0.56, 10);
  const ckR = mkSphere(0.26, 0xff6699,  0.34, 2.42, 0.56, 10);
  ckL.material.transparent = true; ckL.material.opacity = 0.4;
  ckR.material.transparent = true; ckR.material.opacity = 0.4;
  g.add(ckL); g.add(ckR);

  // Nose
  const nose = mkSphere(0.055, 0xcc3366, 0, 2.38, 0.7, 8);
  g.add(nose);

  // Tail
  const tail = mkSphere(0.28, 0xffffff, 0, 0.9, -0.82, 10);
  g.add(tail);

  // Arms (reaching toward piano keys)
  const armL = mkCyl(0.1, 0.1, 0.9, pink, -0.72, 1.7, 0.5);
  const armR = mkCyl(0.1, 0.1, 0.9, pink,  0.72, 1.7, 0.5);
  armL.rotation.x = -0.9; armL.rotation.z =  0.3;
  armR.rotation.x = -0.9; armR.rotation.z = -0.3;
  g.add(armL); g.add(armR);
  SCENE.armL = armL; SCENE.armR = armR;

  // Bow tie (decorative)
  const btL = mkBox(0.22, 0.14, 0.06, 0xd030ff, -0.16, 2.05, 0.72);
  const btR = mkBox(0.22, 0.14, 0.06, 0xd030ff,  0.16, 2.05, 0.72);
  const btC = mkSphere(0.08, 0xff60ff, 0, 2.05, 0.73, 6);
  g.add(btL); g.add(btR); g.add(btC);

  g.position.set(0, 0.3, -5.1);
  scene.add(g);
  SCENE.bunny = g;
}

// ============================================================
// §13  SCENE GEOMETRY — patrons
// ============================================================
function buildPatrons() {
  PATRON_DATA.forEach((pd) => {
    const g = new THREE.Group();

    // Chair (simple cube)
    g.add(mkBox(0.9, 0.9, 0.9, 0x160830, 0, 0.45, 0));
    g.add(mkBox(0.9, 1.6, 0.12, 0x160830, 0, 1.25, -0.44));

    // Body
    const body = mkBox(0.72, 1.3, 0.5, pd.color, 0, 1.45, 0);
    g.add(body);

    // Head
    const head = mkSphere(0.45, pd.color, 0, 2.4, 0);
    g.add(head);

    // Eyes (small black spheres)
    g.add(mkSphere(0.07, 0x080820, -0.14, 2.45, 0.38, 8));
    g.add(mkSphere(0.07, 0x080820,  0.14, 2.45, 0.38, 8));

    // Species-specific detail
    if (pd.species === 'Fox') {
      // pointy ears
      g.add(mkBox(0.18, 0.5, 0.14, pd.color, -0.22, 2.92, 0));
      g.add(mkBox(0.18, 0.5, 0.14, pd.color,  0.22, 2.92, 0));
    } else if (pd.species === 'Cat') {
      // small pointy ears
      g.add(mkBox(0.14, 0.36, 0.1, pd.color, -0.22, 2.88, 0));
      g.add(mkBox(0.14, 0.36, 0.1, pd.color,  0.22, 2.88, 0));
    } else if (pd.species === 'Bird') {
      // beak
      g.add(mkBox(0.14, 0.1, 0.22, 0xe0c000, 0, 2.38, 0.4));
    } else if (pd.species === 'Deer') {
      // antler stubs
      g.add(mkBox(0.08, 0.6, 0.08, 0xc09050, -0.26, 2.97, 0));
      g.add(mkBox(0.08, 0.6, 0.08, 0xc09050,  0.26, 2.97, 0));
    }

    // Table
    const tg = new THREE.Group();
    tg.add(mkCyl(0.9, 0.9, 0.1, 0x2a1800, 0, 0, 0)); // top
    tg.add(mkCyl(0.06, 0.06, 2.8, 0x1a1000, 0, -1.45, 0)); // leg
    tg.add(mkCyl(0.5, 0.5, 0.08, 0x1a1000, 0, -2.94, 0)); // base
    tg.position.set(pd.pos.x, 2.92, pd.pos.z - 1.1);
    scene.add(tg);
    SCENE.tables.push(tg);

    // Drink on table (decorative)
    const drinkC = [0xff4488, 0x40c0ff, 0xffcc00, 0x40ff88, 0xff8844];
    const dk = mkCyl(0.14, 0.1, 0.5, drinkC[pd.id % drinkC.length], 0.4, 0.3, 0);
    dk.material.transparent = true; dk.material.opacity = 0.75;
    tg.add(dk);

    g.position.set(pd.pos.x, 0, pd.pos.z);
    scene.add(g);

    // Create speech bubble DOM element
    const bubble = document.createElement('div');
    bubble.className = 'speech-bubble';
    bubble.id = `bubble-${pd.id}`;
    document.getElementById('patron-container').appendChild(bubble);

    SCENE.patrons.push({
      group:    g,
      headMesh: head,
      table:    tg,
      bubble,
      data:     pd,
      healed:   false,
      speaking: false,
      woeTimeout: null,
    });
  });

  // Schedule woe bubbles to appear periodically
  SCENE.patrons.forEach((p, i) => {
    p.woeTimeout = setTimeout(() => showPatronWoe(i), 4000 + i * 3200);
  });
}

// ============================================================
// §14  SCENE GEOMETRY — lighting
// ============================================================
function buildLighting() {
  // Ambient — dim, purple-toned
  const amb = new THREE.AmbientLight(0x20103a, 0.7);
  scene.add(amb);
  SCENE.lights.ambient = amb;

  // Piano spotlight
  const pianoSpot = new THREE.PointLight(0xffa060, 2.2, 16);
  pianoSpot.position.set(0, 9, -6);
  pianoSpot.castShadow = true;
  pianoSpot.shadow.mapSize.width  = 512;
  pianoSpot.shadow.mapSize.height = 512;
  scene.add(pianoSpot);
  SCENE.lights.piano = pianoSpot;

  // Bar light
  const barLight = new THREE.PointLight(0xff8030, 0.9, 11);
  barLight.position.set(9.5, 5.5, -1);
  scene.add(barLight);
  SCENE.lights.bar = barLight;

  // Ceiling fill lights
  const ceilL = new THREE.PointLight(0x6040a0, 0.7, 14);
  ceilL.position.set(-4, 11, 1);
  scene.add(ceilL);
  SCENE.lights.ceilL = ceilL;

  const ceilR = new THREE.PointLight(0x6040a0, 0.7, 14);
  ceilR.position.set(4, 11, 1);
  scene.add(ceilR);
  SCENE.lights.ceilR = ceilR;

  // Window mood light
  const winGlow = new THREE.PointLight(0x4060ff, 0.6, 10);
  winGlow.position.set(0, 5.5, -10);
  scene.add(winGlow);
  SCENE.lights.window = winGlow;

  // Moving mood light — follows bunny loosely
  const moodLight = new THREE.PointLight(0xff80ff, 0.5, 8);
  moodLight.position.set(0, 5, -5);
  scene.add(moodLight);
  SCENE.lights.mood = moodLight;

  // Disco light — sweeps the room at high BPM, off by default
  const discoLight = new THREE.PointLight(0xff0000, 0, 22);
  discoLight.position.set(0, 10.5, -2);
  scene.add(discoLight);
  SCENE.lights.disco = discoLight;
}

// ============================================================
// §15  PARTICLE SYSTEMS
// ============================================================
function buildParticles() {
  function mkParticles(count, color, size, opacity) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3); // velocity buffer stored in userData
    for (let i = 0; i < count; i++) {
      pos[i*3]   = (Math.random() - 0.5) * 22;
      pos[i*3+1] = Math.random() * 14;
      pos[i*3+2] = (Math.random() - 0.5) * 22;
      vel[i*3]   = (Math.random() - 0.5) * 0.02;
      vel[i*3+1] = (Math.random() * 0.03) + 0.005;
      vel[i*3+2] = (Math.random() - 0.5) * 0.02;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity,
      depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.userData.vel = vel;
    pts.userData.count = count;
    return pts;
  }

  // Always-on dream particles (purple/blue, slow float)
  SCENE.particles.dream = mkParticles(280, 0x9060ff, 0.09, 0.28);
  SCENE.particles.dream.userData.downward = false;
  scene.add(SCENE.particles.dream);

  // Happy — warm petal shower
  SCENE.particles.happy = mkParticles(350, 0xffaacc, 0.12, 0);
  scene.add(SCENE.particles.happy);

  // Melancholy — rain (downward, blue)
  SCENE.particles.melancholy = mkParticles(400, 0x40a0ff, 0.06, 0);
  SCENE.particles.melancholy.userData.downward = true;
  for (let i = 0; i < 400; i++) {
    SCENE.particles.melancholy.userData.vel[i*3+1] = -0.08 - Math.random() * 0.06;
  }
  scene.add(SCENE.particles.melancholy);

  // Energy — fast sparkle burst
  SCENE.particles.energy = mkParticles(300, 0xffffaa, 0.1, 0);
  for (let i = 0; i < 300; i++) {
    SCENE.particles.energy.userData.vel[i*3]   *= 4;
    SCENE.particles.energy.userData.vel[i*3+1] *= 4;
    SCENE.particles.energy.userData.vel[i*3+2] *= 4;
  }
  scene.add(SCENE.particles.energy);

  // Atonal — sickly green-purple swirl
  SCENE.particles.atonal = mkParticles(250, 0xaa00ff, 0.1, 0);
  SCENE.particles.atonal.userData.swirl = true;
  scene.add(SCENE.particles.atonal);

  // Optional — ceiling star field (activated by upgrade)
  SCENE.particles.stars = mkParticles(500, 0xffffff, 0.06, 0);
  SCENE.particles.stars.userData.isStars = true;
  for (let i = 0; i < 500; i++) {
    const sp = SCENE.particles.stars.geometry.attributes.position;
    sp.setY(i, 12.5 + Math.random() * 0.8); // near ceiling
    sp.setX(i, (Math.random() - 0.5) * 22);
    sp.setZ(i, (Math.random() - 0.5) * 22);
    SCENE.particles.stars.userData.vel[i*3]   = 0;
    SCENE.particles.stars.userData.vel[i*3+1] = 0;
    SCENE.particles.stars.userData.vel[i*3+2] = 0;
  }
  SCENE.particles.stars.geometry.attributes.position.needsUpdate = true;
  scene.add(SCENE.particles.stars);
  SCENE.starField = SCENE.particles.stars;
}

// ============================================================
// §16  PARTICLE ANIMATION TICK
// ============================================================
function tickParticles(dt) {
  const moodTarget = {
    dream:      0.28,
    happy:      (STATE.mood === 'happy')       ? 0.72 : 0,
    melancholy: (STATE.mood === 'melancholic') ? 0.68 : 0,
    energy:     (STATE.mood === 'energetic')   ? 0.8  : 0,
    atonal:     (STATE.mood === 'atonal')      ? 0.7  : 0,
    stars:      STATE.customizations.starryCeiling ? 0.55 : 0,
  };

  Object.entries(SCENE.particles).forEach(([key, pts]) => {
    if (!pts) return;
    const target  = moodTarget[key] ?? 0;
    const current = pts.material.opacity;
    pts.material.opacity += (target - current) * dt * 2.5;

    if (pts.material.opacity < 0.01) return; // skip computation if invisible

    const pos   = pts.geometry.attributes.position;
    const vel   = pts.userData.vel;
    const count = pts.userData.count;

    for (let i = 0; i < count; i++) {
      let px = pos.getX(i) + vel[i*3]   * dt * 60;
      let py = pos.getY(i) + vel[i*3+1] * dt * 60;
      let pz = pos.getZ(i) + vel[i*3+2] * dt * 60;

      // Swirl for atonal
      if (pts.userData.swirl) {
        const angle = t * 0.8 + i * 0.3;
        px += Math.cos(angle) * 0.012;
        pz += Math.sin(angle) * 0.012;
      }

      // Rain wraps at bottom, others wrap at top/bounds
      if (pts.userData.downward) {
        if (py < -1) py = 14;
      } else {
        if (!pts.userData.isStars) {
          if (py > 14)  py = -1;
          if (px > 11)  px = -11;
          if (px < -11) px =  11;
          if (pz > 11)  pz = -11;
          if (pz < -11) pz =  11;
        }
      }

      pos.setXYZ(i, px, py, pz);
    }
    pos.needsUpdate = true;
  });
}

// ============================================================
// §17  MIDI SETUP
// ============================================================
let _midiAccess = null; // keep reference for hot-plug detection

async function connectMIDI() {
  const statusEl = document.getElementById('midi-status');
  statusEl.textContent = '🔌 Requesting MIDI access…';

  if (!navigator.requestMIDIAccess) {
    statusEl.textContent = '❌ Web MIDI not supported. Use Chrome/Edge or try Virtual Keyboard.';
    return;
  }

  try {
    // Request access once (or reuse existing)
    if (!_midiAccess) {
      _midiAccess = await navigator.requestMIDIAccess({ sysex: false });

      // Register hot-plug listener FIRST so plugging in later auto-connects
      _midiAccess.onstatechange = (e) => {
        if (e.port.type === 'input' && e.port.state === 'connected') {
          e.port.onmidimessage = onMIDIMessage;
          statusEl.textContent = `✅ Connected: ${e.port.name}`;
          startGame();
        }
      };
    }

    const inputs = Array.from(_midiAccess.inputs.values());
    const allPorts = [..._midiAccess.inputs.values(), ..._midiAccess.outputs.values()];
    console.log('[MIDI] Ports visible to Chrome:', allPorts.map(p => `${p.type} "${p.name}" (${p.state})`));

    if (inputs.length === 0) {
      const portInfo = allPorts.length
        ? 'Chrome sees: ' + allPorts.map(p => `"${p.name}" (${p.state})`).join(', ') + '.'
        : 'Chrome sees NO MIDI ports at all.';
      statusEl.innerHTML =
        '⚠️ No MIDI inputs found. ' + portInfo + '<br>' +
        'Try unplugging and replugging the USB, then ' +
        '<a href="#" onclick="connectMIDI();return false;" style="color:#ffb3d9">retry</a>.';
      return;
    }

    // Connect all currently visible inputs
    inputs.forEach(input => { input.onmidimessage = onMIDIMessage; });
    statusEl.textContent = `✅ Connected: ${inputs[0].name}`;

    // Short delay then start the game
    setTimeout(() => startGame(), 600);

  } catch (err) {
    statusEl.textContent = `❌ MIDI access denied: ${err.message}. Check browser site settings.`;
  }
}

function onMIDIMessage(event) {
  const [status, note, velocity] = event.data;
  const type = status & 0xf0;

  if (type === 0x90 && velocity > 0) {
    handleNoteOn(note, velocity);
  } else if (type === 0x80 || (type === 0x90 && velocity === 0)) {
    handleNoteOff(note);
  }
}

// ============================================================
// §18  NOTE HANDLING
// ============================================================
function handleNoteOn(note, velocity) {
  STATE.activeNotes.add(note);
  STATE.noteHistory.push({ note, velocity, time: performance.now() });
  if (STATE.noteHistory.length > CFG.MAX_NOTE_HISTORY) STATE.noteHistory.shift();

  playNote(note, velocity);

  // Auto-start performance if not already going
  if (STATE.phase === 'start' || STATE.phase === 'ended') {
    beginPerformance();
  }

  // Reset the silence timer
  if (STATE.stopTimer) { clearTimeout(STATE.stopTimer); STATE.stopTimer = null; }

  // Update musical analysis
  analyzeMood();
  updateMoodUI();
  checkPatronHealing();

  // Increment current set
  if (STATE.phase === 'playing') STATE.currentSet.noteCount++;

  // Animate a piano key press (visual feedback)
  animateKeyPress(note, velocity);
}

function handleNoteOff(note) {
  STATE.activeNotes.delete(note);
  stopNote(note);

  if (STATE.phase === 'playing' && STATE.activeNotes.size === 0) {
    STATE.stopTimer = setTimeout(endPerformance, CFG.STOP_SILENCE_MS);
  }
}

// ============================================================
// §19  TONE.JS AUDIO
// ============================================================
let piano, reverb, dist;

function initAudio() {
  reverb = new Tone.Reverb({ decay: 2.8, preDelay: 0.06, wet: 0.45 }).toDestination();
  const delay = new Tone.FeedbackDelay('8n', 0.12);
  delay.wet.value = 0.15;
  delay.connect(reverb);

  piano = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle8' },
    envelope: {
      attack:  0.008,
      decay:   0.7,
      sustain: 0.22,
      release: 2.2,
    },
    volume: -9,
  });
  piano.connect(delay);
  piano.connect(reverb);

  // Subtle ambient drone synth
  const drone = new Tone.Synth({
    oscillator: { type: 'sine' },
    envelope: { attack: 3, decay: 1, sustain: 1, release: 4 },
    volume: -28,
  }).toDestination();
  drone.triggerAttackRelease('A2', '8m', Tone.now());

  // Start the ambient jazz backing loop
  startJazzLoop();
}

// ============================================================
// §19b  AMBIENT JAZZ BACKING LOOP
//   C-minor jazz cycle: Cm7 → Fm7 → Bb7 → Ebmaj7
//   Plays softly under the player's own piano part.
//   Volume duck when the player is active (handled per-frame).
// ============================================================
let jazzSynth = null;
let jazzChordIdx = 0;

const JAZZ_CHORDS = [
  ['C3','Eb3','G3','Bb3'],   // Cm7
  ['F2','Ab2','C3','Eb3'],   // Fm7
  ['Bb2','D3','F3','Ab3'],   // Bb7
  ['Eb3','G3','Bb3','D4'],   // Ebmaj7
];

// Each mood shifts the voicing colour slightly
const JAZZ_MOOD_VOLUME = {
  neutral:     -22,
  happy:       -20,
  melancholic: -19,
  energetic:   -24,  // quieter so it doesn't fight fast playing
  atonal:      -26,
};

function startJazzLoop() {
  jazzSynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'sine4' },   // warm, hollow pad-like tone
    envelope: { attack: 0.35, decay: 1.2, sustain: 0.5, release: 2.0 },
    volume: -22,
  });
  const jazzReverb = new Tone.Reverb({ decay: 4, wet: 0.6 }).toDestination();
  jazzSynth.connect(jazzReverb);

  Tone.Transport.bpm.value = 72;

  // Schedule one chord every 2 bars (= 2 * 4 beats at 72bpm ≈ 6.7 s per chord)
  Tone.Transport.scheduleRepeat((time) => {
    const chord = JAZZ_CHORDS[jazzChordIdx % JAZZ_CHORDS.length];
    jazzChordIdx++;
    // Hold each chord for almost the full 2-bar window
    jazzSynth.triggerAttackRelease(chord, '7n.', time, 0.5);
  }, '2m');

  Tone.Transport.start();
}

function playNote(midiNote, velocity) {
  if (!piano) return; // audio not yet initialised
  Tone.start(); // resume AudioContext if suspended (no-op after first call)
  const freq = Tone.Frequency(midiNote, 'midi').toFrequency();
  piano.triggerAttack(freq, Tone.now(), velocity / 127);
}

function stopNote(midiNote) {
  if (!piano) return;
  const freq = Tone.Frequency(midiNote, 'midi').toFrequency();
  piano.triggerRelease(freq, Tone.now() + 0.08);
}

// ============================================================
// §20  MUSIC ANALYSIS — mood detection
// ============================================================
function getRecentNotes(ms) {
  const cutoff = performance.now() - ms;
  return STATE.noteHistory.filter(n => n.time > cutoff);
}

function estimateBPM() {
  // Use a tight 1.5 s window so BPM drops to 0 almost immediately when playing slows
  const recent = getRecentNotes(1500);
  if (recent.length < 4) return 0;   // fewer than 4 hits in 1.5 s → not fast
  let total = 0;
  for (let i = 1; i < recent.length; i++) total += recent[i].time - recent[i - 1].time;
  return 60000 / (total / (recent.length - 1));
}

function analyzeMood() {
  const recent = getRecentNotes(CFG.MOOD_WINDOW_MS);

  if (recent.length < 2) { STATE.mood = 'neutral'; STATE.energy = 0; STATE.moodIntensity = 0; return; }

  // Energy: notes-per-second in window
  const windowSec = Math.min(CFG.MOOD_WINDOW_MS, (performance.now() - recent[0].time) + 1) / 1000;
  STATE.energy = Math.min(1, recent.length / (windowSec * 5));

  // Pitch classes
  const classes = recent.map(n => n.note % 12);

  // Count dissonant intervals in successive notes
  let dissonant = 0;
  for (let i = 1; i < classes.length; i++) {
    const iv = Math.abs(classes[i] - classes[i-1]);
    const ivMod = iv > 6 ? 12 - iv : iv; // fold to 0-6
    if (ivMod === 1 || ivMod === 2 || ivMod === 6) dissonant++;
  }
  const dissonanceRatio = dissonant / (classes.length - 1);

  // Count how many pitch classes fit best into major vs minor
  // We check all 12 transpositions and pick the best-fit scale
  const majorScale = [0,2,4,5,7,9,11];
  const minorScale = [0,2,3,5,7,8,10];

  let bestMajor = 0, bestMinor = 0;
  for (let root = 0; root < 12; root++) {
    let mj = 0, mn = 0;
    for (const pc of classes) {
      const rel = (pc - root + 12) % 12;
      if (majorScale.includes(rel)) mj++;
      if (minorScale.includes(rel)) mn++;
    }
    if (mj > bestMajor) bestMajor = mj;
    if (mn > bestMinor) bestMinor = mn;
  }

  const majorRatio = bestMajor / classes.length;
  const minorRatio = bestMinor / classes.length;

  // Determine mood
  if (dissonanceRatio > 0.42) {
    STATE.mood = 'atonal';
  } else if (STATE.energy > 0.65) {
    STATE.mood = 'energetic';
  } else if (majorRatio >= minorRatio && majorRatio > 0.55) {
    STATE.mood = 'happy';
  } else if (minorRatio > majorRatio && minorRatio > 0.52) {
    STATE.mood = 'melancholic';
  } else {
    STATE.mood = 'neutral';
  }

  STATE.moodIntensity = Math.min(1, recent.length / 18);

  // Record mood history for scoring
  if (STATE.phase === 'playing') {
    STATE.currentSet.moodHistory.push({ mood: STATE.mood, time: performance.now() });
  }
}

// ============================================================
// §21  VISUAL REACTIVITY — update scene from mood
// ============================================================
const TARGET_COLORS = {
  neutral:     { ambient: 0x20103a, piano: 0xffa060, window: 0x2030aa, fog: 0x0d0820 },
  happy:       { ambient: 0x3a2a00, piano: 0xffe080, window: 0xffbb44, fog: 0x120a00 },
  melancholic: { ambient: 0x081828, piano: 0x60a0ff, window: 0x1040aa, fog: 0x030c18 },
  energetic:   { ambient: 0x2a1a00, piano: 0xffffff, window: 0xccffff, fog: 0x100800 },
  atonal:      { ambient: 0x1a0030, piano: 0x9020ff, window: 0x8800aa, fog: 0x0a0015 },
};

function lerpColor(a, b, t) {
  const ca = new THREE.Color(a), cb = new THREE.Color(b);
  return ca.lerp(cb, t);
}

function updateVisuals(dt) {
  if (!SCENE.lights.ambient) return;
  const tgt = TARGET_COLORS[STATE.mood] || TARGET_COLORS.neutral;
  const spd = dt * 1.2;

  // Smooth lighting transitions
  SCENE.lights.ambient.color.lerp(new THREE.Color(tgt.ambient), spd);
  SCENE.lights.piano.color.lerp(new THREE.Color(tgt.piano), spd);
  SCENE.lights.window.color.lerp(new THREE.Color(tgt.window), spd);
  SCENE.lights.mood.color.lerp(new THREE.Color(tgt.piano), spd * 0.8);

  // Window pane colour
  SCENE.windows.forEach(pane => {
    pane.material.color.lerp(new THREE.Color(tgt.window), spd * 0.8);
    pane.material.emissive = pane.material.color.clone().multiplyScalar(0.15);
  });

  // Fog colour
  scene.fog.color.lerp(new THREE.Color(tgt.fog), spd * 0.6);

  // Mood light intensity
  SCENE.lights.mood.intensity += (STATE.moodIntensity * 0.8 - SCENE.lights.mood.intensity) * spd;

  // Glowing ears upgrade — neon pink pulse on the ear outer meshes + a small point light
  if (STATE.customizations.glowEars && SCENE.earMeshL) {
    const glow = 0.22 + Math.sin(t * 2.8) * 0.13;
    SCENE.earMeshL.material.emissive      = new THREE.Color(0xff60cc);
    SCENE.earMeshL.material.emissiveIntensity = glow;
    SCENE.earMeshR.material.emissive      = new THREE.Color(0xff60cc);
    SCENE.earMeshR.material.emissiveIntensity = glow;
    // Spawn the ear glow point light once
    if (!SCENE.lights.earGlow) {
      SCENE.lights.earGlow = new THREE.PointLight(0xff60cc, 0.8, 4.5);
      SCENE.lights.earGlow.position.set(0, 4.3, -5.1);
      scene.add(SCENE.lights.earGlow);
    }
    SCENE.lights.earGlow.intensity = glow * 1.0;
  }

  // Crystal keys upgrade — keys shift colour with the mood and pulse on note hits
  if (SCENE.pianoKeys && STATE.customizations.crystalKeys) {
    SCENE.pianoKeys.material.emissive = new THREE.Color(tgt.piano);
    SCENE.pianoKeys.material.emissiveIntensity =
      (0.22 + Math.sin(t * 2.2) * 0.1) * (1 + STATE.energy * 0.5);
  }

  // ---- Disco mode: driven purely by how fast keys are being hit right now ----
  const DISCO_ON  = 120;
  const DISCO_MAX = 175;
  // Re-measure every frame so it falls to 0 the moment playing slows down
  STATE.estimatedBPM = estimateBPM();
  const discoStr = Math.max(0, Math.min(1,
    (STATE.estimatedBPM - DISCO_ON) / (DISCO_MAX - DISCO_ON)));

  if (SCENE.lights.disco) {
    SCENE.lights.disco.intensity += (discoStr * 4.0 - SCENE.lights.disco.intensity) * dt * 2.5;

    if (discoStr > 0.01) {
      // Hue cycles faster as BPM rises
      const hueSpeed = 0.25 + discoStr * 1.8;
      const hue = (t * hueSpeed) % 1;
      SCENE.lights.disco.color.setHSL(hue, 1, 0.5);

      // Ceiling fill lights strobe complementary colours on opposite phase
      const flash = Math.sin(t * (4 + discoStr * 6)) > 0;
      SCENE.lights.ceilL.color.setHSL(flash ? hue : (hue + 0.5) % 1, 1, 0.5);
      SCENE.lights.ceilR.color.setHSL(flash ? (hue + 0.5) % 1 : hue, 1, 0.5);
      SCENE.lights.ceilL.intensity = 0.7 + discoStr * 2.0;
      SCENE.lights.ceilR.intensity = 0.7 + discoStr * 2.0;

      // Ambient breathes with a slow complementary hue shift
      SCENE.lights.ambient.color.setHSL((hue + 0.33) % 1, 0.7, 0.06 + discoStr * 0.07);

      // Windows flash too
      SCENE.windows.forEach(pane => {
        pane.material.color.setHSL((hue + 0.15) % 1, 1, 0.4);
      });
    } else {
      // Fade ceiling lights back to resting purple
      SCENE.lights.ceilL.color.lerp(new THREE.Color(0x6040a0), dt * 2);
      SCENE.lights.ceilR.color.lerp(new THREE.Color(0x6040a0), dt * 2);
      SCENE.lights.ceilL.intensity += (0.7 - SCENE.lights.ceilL.intensity) * dt * 2;
      SCENE.lights.ceilR.intensity += (0.7 - SCENE.lights.ceilR.intensity) * dt * 2;
    }
  }
  // -----------------------------------------------------------------
}

// ============================================================
// §22  BUNNY ANIMATION
// ============================================================
function animateBunny(dt) {
  if (!SCENE.bunny) return;
  const playing = STATE.activeNotes.size > 0 && STATE.phase === 'playing';
  const speed   = playing ? (1 + STATE.energy * 3) : 0.6;

  // Body sway
  SCENE.bunny.rotation.y = Math.sin(t * speed) * 0.07;
  SCENE.bunnyHead.rotation.z = Math.sin(t * speed * 1.1) * 0.04;

  // Breathing (idle)
  const breathe = 1 + Math.sin(t * 1.4) * 0.015;
  SCENE.bunny.children[0].scale.y = breathe;

  // Arm animation — plays faster with more notes
  if (SCENE.armL) {
    const play = playing ? Math.sin(t * speed * 2 + 0.5) * 0.25 : 0;
    SCENE.armL.rotation.x = -0.9 + play;
    SCENE.armR.rotation.x = -0.9 - play;
  }

  // Floating hat (upgrade)
  if (SCENE.hat) {
    SCENE.hat.position.y = 4.4 + Math.sin(t * 1.8) * 0.12;
    SCENE.hat.rotation.y += dt * 0.4;
  }
}

// ============================================================
// §23  ATONAL MODE — wobble furniture
// ============================================================
function animateAtonalEffects(dt) {
  if (STATE.mood !== 'atonal') {
    // Restore tables/chairs smoothly
    SCENE.tables.forEach(tg => {
      tg.rotation.z += (0 - tg.rotation.z) * dt * 2;
      tg.rotation.x += (0 - tg.rotation.x) * dt * 2;
    });
    return;
  }
  SCENE.tables.forEach((tg, i) => {
    tg.rotation.z = Math.sin(t * 1.6 + i * 1.1) * 0.07;
    tg.rotation.x = Math.sin(t * 1.2 + i * 0.7) * 0.05;
    tg.position.y = 0 + Math.sin(t * 2.2 + i * 0.9) * 0.08;
  });
  // Warp piano slightly
  if (SCENE.piano) {
    SCENE.piano.rotation.z = Math.sin(t * 0.9) * 0.015;
  }
}

// ============================================================
// §24  PATRON SPEECH BUBBLES — 3D→2D projection
// ============================================================
function showPatronWoe(index) {
  const p = SCENE.patrons[index];
  if (!p || p.healed) return;
  p.speaking = true;
  p.bubble.textContent = p.data.woe;
  p.bubble.classList.add('visible');
  p.bubble.classList.remove('healed');

  // Hide after a while and re-schedule
  if (p.woeTimeout) clearTimeout(p.woeTimeout);
  p.woeTimeout = setTimeout(() => {
    if (!p.healed) {
      p.bubble.classList.remove('visible');
      p.speaking = false;
      p.woeTimeout = setTimeout(() => showPatronWoe(index), 8000 + index * 2500);
    }
  }, 6500);
}

function updateBubblePositions() {
  SCENE.patrons.forEach((p) => {
    if (!p.bubble || !p.headMesh) return;

    const worldPos = new THREE.Vector3();
    p.headMesh.getWorldPosition(worldPos);
    worldPos.y += 0.9;

    const proj = worldPos.project(camera);
    if (proj.z > 1) { p.bubble.style.opacity = '0'; return; }

    const sx = (proj.x *  0.5 + 0.5) * renderer.domElement.clientWidth;
    const sy = (proj.y * -0.5 + 0.5) * renderer.domElement.clientHeight;

    p.bubble.style.left = sx + 'px';
    p.bubble.style.top  = sy + 'px';
  });
}

// ============================================================
// §25  PATRON HEALING LOGIC
// ============================================================
function checkPatronHealing() {
  if (STATE.phase !== 'playing') return;

  SCENE.patrons.forEach((p) => {
    if (p.healed) return;
    const needsMood = p.data.healedBy;

    if (STATE.mood === needsMood) {
      if (!STATE.patronHealTimers[p.data.id]) {
        STATE.patronHealTimers[p.data.id] = performance.now();
      } else if (performance.now() - STATE.patronHealTimers[p.data.id] > CFG.HEAL_SUSTAIN_MS) {
        healPatron(p);
      }
    } else {
      delete STATE.patronHealTimers[p.data.id];
    }
  });
}

async function healPatron(p) {
  p.healed = true;
  STATE.currentSet.healedCount++;
  earnShards(5);

  // Visual healing effect — flash the patron green
  p.group.traverse(child => {
    if (child.isMesh) {
      const origColor = child.material.color.clone();
      child.material.emissive = new THREE.Color(0x00ff88);
      child.material.emissiveIntensity = 1.2;
      setTimeout(() => {
        child.material.emissive.set(0x000000);
        child.material.emissiveIntensity = 0;
      }, 700);
    }
  });

  // Show healing story
  const story = await generateHealingStory(p.data, STATE.mood);
  p.bubble.textContent = story;
  p.bubble.classList.add('visible', 'healed');

  // Clear woe timers
  if (p.woeTimeout) clearTimeout(p.woeTimeout);

  // Spawn bonus particles above patron
  spawnHealBurst(p.group.position.clone().add(new THREE.Vector3(0, 3, 0)));
}

// ============================================================
// §26  CLAUDE AI INTEGRATION
//   If CLAUDE_CONFIG.apiKey is set, calls the Anthropic API for
//   a freshly generated, contextual healing story.
//   Falls back gracefully to the pre-written story on any error.
// ============================================================
async function generateHealingStory(patronData, mood) {
  if (CLAUDE_CONFIG.apiKey) {
    try {
      const endpoint = `${CLAUDE_CONFIG.proxyUrl}https://api.anthropic.com/v1/messages`;
      const prompt =
        `You are writing flavour text for a dreamy jazz-bar video game. ` +
        `A bar patron named ${patronData.name} the ${patronData.species} has the woe: ` +
        `"${patronData.woe}". The pianist just played in a ${mood} mood and healed them. ` +
        `Write exactly 1–2 sentences of poetic, surreal healing resolution in the second person ` +
        `("${patronData.name}'s …" or "The music …"). Be lyrical and dreamlike. No quotation marks.`;

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-api-key':         CLAUDE_CONFIG.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type':      'application/json',
        },
        body: JSON.stringify({
          model:      CLAUDE_CONFIG.model,
          max_tokens: 120,
          messages:   [{ role: 'user', content: prompt }],
        }),
      });

      if (resp.ok) {
        const data = await resp.json();
        return data.content[0].text.trim();
      }
      console.warn('Claude API returned', resp.status, '— using fallback story');
    } catch (err) {
      console.warn('Claude API fetch failed:', err.message, '— using fallback story');
    }
  }

  // Fallback: pre-written story with a short simulated "thinking" delay
  return new Promise((resolve) => setTimeout(() => resolve(patronData.healStory), 420));
}

// ============================================================
// §27  HEAL PARTICLE BURST
// ============================================================
function spawnHealBurst(pos) {
  const geo   = new THREE.BufferGeometry();
  const count = 40;
  const positions = new Float32Array(count * 3);
  const velocities = [];
  for (let i = 0; i < count; i++) {
    positions[i*3]   = pos.x;
    positions[i*3+1] = pos.y;
    positions[i*3+2] = pos.z;
    velocities.push(
      (Math.random() - 0.5) * 0.14,
      Math.random() * 0.12 + 0.04,
      (Math.random() - 0.5) * 0.14,
    );
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({ color: 0x80ffcc, size: 0.16, transparent: true, opacity: 1 });
  const burst = new THREE.Points(geo, mat);
  scene.add(burst);

  let life = 0;
  const tick = () => {
    life += 0.022;
    const p = burst.geometry.attributes.position;
    for (let i = 0; i < count; i++) {
      p.setX(i, p.getX(i) + velocities[i*3]);
      p.setY(i, p.getY(i) + velocities[i*3+1]);
      p.setZ(i, p.getZ(i) + velocities[i*3+2]);
      velocities[i*3+1] -= 0.002;
    }
    p.needsUpdate = true;
    burst.material.opacity = 1 - life;
    if (life < 1) requestAnimationFrame(tick);
    else scene.remove(burst);
  };
  tick();
}

// ============================================================
// §28  PERFORMANCE LIFECYCLE
// ============================================================
function beginPerformance() {
  STATE.phase = 'playing';
  STATE.currentSet = { startTime: performance.now(), noteCount: 0, healedCount: 0, moodHistory: [], score: 0 };
  STATE.patronHealTimers = {};

  document.getElementById('timer-card').style.display = 'flex';

  STATE.perfTimerInterval = setInterval(() => {
    const elapsed = Math.floor((performance.now() - STATE.currentSet.startTime) / 1000);
    const m = Math.floor(elapsed / 60), s = elapsed % 60;
    document.getElementById('timer-text').textContent = `${m}:${s.toString().padStart(2, '0')}`;
  }, 500);
}

function endPerformance() {
  if (STATE.phase !== 'playing') return;
  STATE.phase = 'ended';
  STATE.activeNotes.clear();

  clearInterval(STATE.perfTimerInterval);
  document.getElementById('timer-card').style.display = 'none';

  // Compute score
  const dur  = (performance.now() - STATE.currentSet.startTime) / 1000;
  const variety = countMoodVariety();
  const score    = Math.floor(dur * 1.2 + STATE.currentSet.noteCount * 0.8 + variety * 15 + STATE.currentSet.healedCount * 20);
  const shards   = Math.floor(score / 25) + STATE.currentSet.healedCount * 5;

  STATE.currentSet.score = score;
  STATE.totalSets++;
  earnShards(shards);

  // Play applause
  playApplause(score);

  // Show result overlay
  showClapOverlay(score, shards);

  // Check lucid mode
  if (STATE.totalSets >= CFG.LUCID_UNLOCK_SETS && !STATE.lucidUnlocked) {
    STATE.lucidUnlocked = true;
    localStorage.setItem('lucidUnlocked', '1');
    setTimeout(showLucidPanel, 3500);
  }

  saveProgress();
}

function countMoodVariety() {
  const moods = new Set(STATE.currentSet.moodHistory.map(m => m.mood));
  return moods.size;
}

// ============================================================
// §29  CLAP / APPLAUSE
// ============================================================
function playApplause(score) {
  Tone.start();
  const intensity = Math.min(1, score / 120);
  const count = Math.floor(intensity * 12) + 4;
  // Synthesise applause as white-noise bursts, then dispose each synth to prevent memory leaks
  for (let i = 0; i < count; i++) {
    const fireDelay = Math.random() * 2.2;
    const n = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.005, decay: 0.06 + Math.random() * 0.1, sustain: 0, release: 0.1 },
      volume: -18 + intensity * 8,
    }).toDestination();
    n.triggerAttackRelease('16n', Tone.now() + fireDelay);
    // Dispose 500 ms after the sound has finished to free WebAudio nodes
    setTimeout(() => n.dispose(), (fireDelay + 0.5) * 1000);
  }
}

function showClapOverlay(score, shards) {
  const intensity = Math.min(1, score / 120);
  const clapCount = Math.floor(intensity * 6) + 3;
  document.getElementById('clap-animation').textContent = '👏'.repeat(clapCount);
  document.getElementById('perf-score-val').textContent  = score;
  document.getElementById('perf-notes-val').textContent  = STATE.currentSet.noteCount;
  document.getElementById('perf-healed-val').textContent = `${STATE.currentSet.healedCount} / ${PATRON_DATA.length}`;
  document.getElementById('perf-shards-val').textContent = `+${shards} 💎`;
  document.getElementById('clap-overlay').style.display  = 'flex';
}

// ============================================================
// §30  DREAM SHARD REWARDS
// ============================================================
function earnShards(n) {
  STATE.dreamShards += n;
  updateShardUI();
  animateShardPop();
  saveProgress();
}

function animateShardPop() {
  const el = document.getElementById('shard-count');
  el.classList.remove('shard-pop');
  void el.offsetWidth; // force reflow
  el.classList.add('shard-pop');
}

function updateShardUI() {
  document.getElementById('shard-count').textContent    = STATE.dreamShards;
  document.getElementById('shop-shard-count').textContent = STATE.dreamShards;
}

// ============================================================
// §31  SHOP
// ============================================================
function openShop() {
  buildShopUI();
  document.getElementById('shop-panel').style.display = 'flex';
  document.getElementById('clap-overlay').style.display = 'none';
}
function closeShop() { document.getElementById('shop-panel').style.display = 'none'; }

function buildShopUI() {
  updateShardUI();
  const grid = document.getElementById('shop-items-grid');
  grid.innerHTML = '';

  SHOP_ITEMS.forEach(item => {
    const owned = STATE.customizations[item.key];
    const afford = STATE.dreamShards >= item.cost;
    const div = document.createElement('div');
    div.className = 'shop-item' + (owned ? ' owned' : (!afford ? ' cant-afford' : ''));
    div.innerHTML = `
      <div class="shop-item-name">${item.name}</div>
      <div class="shop-item-desc">${item.desc}</div>
      <div class="shop-item-cost">${owned ? '<span class="shop-item-owned">✓ Owned</span>' : item.cost + ' 💎'}</div>
    `;
    if (!owned && afford) {
      div.onclick = () => purchaseItem(item);
    }
    grid.appendChild(div);
  });
}

function purchaseItem(item) {
  if (STATE.dreamShards < item.cost) return;
  STATE.dreamShards -= item.cost;
  STATE.customizations[item.key] = true;
  applyCustomization(item.key);
  updateShardUI();
  buildShopUI();
  saveProgress();
}

function applyCustomization(key) {
  // ── Floating Top Hat ──────────────────────────────────────
  if (key === 'floatingHat' && !SCENE.hat) {
    const hg = new THREE.Group();
    hg.add(mkCyl(0.38, 0.38, 0.7,  0x1a0030, 0, 0.35, 0));  // crown
    hg.add(mkCyl(0.28, 0.28, 0.58, 0x0d0020, 0, 0.82, 0));  // crown top
    hg.add(mkBox(0.9,  0.08, 0.9,  0x1a0030, 0, 0,    0));  // brim
    // A small ribbon
    hg.add(mkBox(0.6, 0.1, 0.58, 0xff4488, 0, 0.36, 0));
    hg.position.set(0, 4.4, -5.1);
    scene.add(hg);
    SCENE.hat = hg;
  }

  // ── Dream Scarf ───────────────────────────────────────────
  if (key === 'scarf' && !SCENE.scarf) {
    const sg = new THREE.Group();
    // Neck wrap
    sg.add(mkCyl(0.36, 0.36, 0.2,  0xff4488, 0,    2.0,  0));
    // Hanging tail
    sg.add(mkBox(0.12, 0.65, 0.12, 0xdd2266, -0.3, 1.62, 0.38));
    // Stripe accents
    sg.add(mkBox(0.13, 0.08, 0.13, 0xffaacc, -0.3, 1.85, 0.38));
    sg.add(mkBox(0.13, 0.08, 0.13, 0xffaacc, -0.3, 1.55, 0.38));
    sg.position.set(0, 0.3, -5.1);
    scene.add(sg);
    SCENE.scarf = sg;
  }

  // ── Starry Ceiling ────────────────────────────────────────
  // The tickParticles() function already reads STATE.customizations.starryCeiling
  // to set target opacity — nothing extra needed here. The shimmer is handled in
  // the animate() loop. We just ensure the star field was created (it is, in buildParticles).

  // ── Crystal Piano Keys ────────────────────────────────────
  // updateVisuals() handles the emissive every frame once the flag is true.
  // Pre-seed emissive so the first frame isn't black.
  if (key === 'crystalKeys' && SCENE.pianoKeys) {
    SCENE.pianoKeys.material.emissive = new THREE.Color(0xffa060);
    SCENE.pianoKeys.material.emissiveIntensity = 0.22;
  }

  // ── Beach Jazz Annex ──────────────────────────────────────
  if (key === 'beachAnnex') buildBeachAnnex();
}

// ============================================================
// §31b  BEACH JAZZ ANNEX
//   A door opens in the left wall revealing a stylised sunset
//   beach — sky / ocean / sand planes + a glowing sun sphere.
// ============================================================
function buildBeachAnnex() {
  if (SCENE.beachBuilt) return;
  SCENE.beachBuilt = true;

  const dx = -10.85, dz = -3; // door centre

  // Door frame — two pillars + lintel
  scene.add(mkBox(0.38, 4.6, 0.38, 0x5a3a00, dx, 2.3, dz - 1.55));
  scene.add(mkBox(0.38, 4.6, 0.38, 0x5a3a00, dx, 2.3, dz + 1.55));
  scene.add(mkBox(0.38, 0.38, 3.5, 0x5a3a00, dx, 4.75, dz));

  // "Portal" planes just inside the wall — sunset sky / ocean / sand
  function portal(h, cy, color, opacity = 1) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(3.0, h),
      new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity })
    );
    m.rotation.y = Math.PI / 2;
    m.position.set(dx - 0.02, cy, dz);
    scene.add(m);
  }
  portal(2.2, 3.5,  0xf87040);          // sunset sky (warm orange)
  portal(1.2, 1.55, 0x2060cc, 0.88);   // ocean (deep blue)
  portal(0.9, 0.25, 0xd4a862);          // sand

  // Sun
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xffee44 })
  );
  sun.position.set(dx - 0.04, 3.85, dz - 0.6);
  scene.add(sun);
  SCENE.beachSun = sun;

  // Simple palm silhouette — trunk + leaf blob
  [[dz - 1.1, 0.9], [dz + 1.0, -0.7]].forEach(([pz, tilt]) => {
    const trunk = mkCyl(0.1, 0.14, 2.6, 0x7a5020, dx - 0.06, 1.3, pz);
    trunk.rotation.z = tilt * 0.18;
    scene.add(trunk);
    const leaves = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 10, 6),
      new THREE.MeshBasicMaterial({ color: 0x1a7a30 })
    );
    leaves.scale.set(1.4, 0.6, 1.0);
    leaves.position.set(dx - 0.06 + tilt * 0.35, 2.75, pz);
    scene.add(leaves);
  });

  // Warm point light to spill beach glow into the bar
  const beachLight = new THREE.PointLight(0xff9040, 1.2, 11);
  beachLight.position.set(-9, 3.8, dz);
  scene.add(beachLight);
  SCENE.lights.beach = beachLight;

  // Animate the sun position slowly (handled in animate loop)
  SCENE.beachBuilt = true;
}

// ============================================================
// §32  LUCID DREAM MODE
// ============================================================
const LUCID_STORIES = [
  {
    story: "Once you were a lonely street musician, playing for empty alleyways and pigeons. Now you've filled a hundred hearts with dreams. What would you like to rewrite about your past?",
    choices: [
      'I was always surrounded by music and love.',
      'I found my first friend in a neon-lit rainstorm.',
      'The pigeons were my truest audience all along.',
    ],
    outcomes: [
      'The lounge shimmers — warm gold floods every corner. Bunny smiles wider than before.',
      'A rainy window reveals a beloved face, watching from outside, always having been there.',
      'Hundreds of pigeons appear above, perched on every chandelier, cooing approval.',
    ],
  },
  {
    story: 'The patrons whisper that you arrived in a dream-taxi with no memory of the ride. The driver left a note: "Find out why you play." What is your answer?',
    choices: [
      'I play to chase a sound I heard only once, in a dream.',
      'I play because silence hurts more than any wrong note.',
      "I play to turn other people's grief into light.",
    ],
    outcomes: [
      "A faint melody drifts from behind the bar — the very sound you've been chasing.",
      'The room hushes completely, and in that silence you finally feel at peace.',
      'Every patron glows briefly like a small sun, healed all at once.',
    ],
  },
];

function showLucidPanel() {
  const data = LUCID_STORIES[STATE.totalSets % LUCID_STORIES.length];
  document.getElementById('lucid-story-text').textContent = data.story;

  const choicesEl = document.getElementById('lucid-choices');
  choicesEl.innerHTML = '';
  data.choices.forEach((c, i) => {
    const btn = document.createElement('button');
    btn.className = 'lucid-choice';
    btn.textContent = `"${c}"`;
    btn.onclick = () => {
      document.getElementById('lucid-story-text').textContent = data.outcomes[i];
      choicesEl.innerHTML = '';
      applyLucidVisualEffect(i);
    };
    choicesEl.appendChild(btn);
  });

  document.getElementById('lucid-panel').style.display = 'flex';
}

function applyLucidVisualEffect(choiceIndex) {
  // Brief scene flash based on choice
  const colors = [0xffd700, 0x40a0ff, 0xffffff];
  SCENE.lights.mood.color.set(colors[choiceIndex]);
  SCENE.lights.mood.intensity = 4;
  setTimeout(() => { SCENE.lights.mood.intensity = 0.5; }, 1200);
}

function closeLucidPanel() { document.getElementById('lucid-panel').style.display = 'none'; }

// ============================================================
// §33  VIRTUAL KEYBOARD
// ============================================================
let vkOctave = 4;

const WHITE_NOTES  = [0,2,4,5,7,9,11,12,14]; // C D E F G A B C D (relative semitones)
const BLACK_NOTES  = [1,3,-1,6,8,10,-1,13];   // C# D# — F# G# A# — C# (-1=no black key)
const WHITE_KEYS   = ['A','S','D','F','G','H','J','K','L'];
const BLACK_KEYS   = ['W','E','','T','Y','U','','O','P'];

function buildVirtualKeyboard() {
  const container = document.getElementById('keyboard-keys');
  container.innerHTML = '';

  const baseNote = (vkOctave) * 12;

  WHITE_NOTES.forEach((semitone, i) => {
    const key = document.createElement('div');
    key.className = 'piano-key white-key';
    key.dataset.note = baseNote + semitone;
    key.dataset.key  = WHITE_KEYS[i];
    key.innerHTML    = `<span class="key-label">${WHITE_KEYS[i]}</span>`;
    key.addEventListener('mousedown', (e) => { e.preventDefault(); handleNoteOn(+key.dataset.note, 90); });
    key.addEventListener('mouseup',   ()  => handleNoteOff(+key.dataset.note));
    key.addEventListener('mouseleave',()  => handleNoteOff(+key.dataset.note));
    container.appendChild(key);
  });

  // Black keys (positioned absolutely over white keys)
  const blackOffsets = [24, 63, -1, 141, 180, 219, -1, 297, 336]; // px from left
  BLACK_KEYS.forEach((kchar, i) => {
    if (!kchar) return;
    const semitone = BLACK_NOTES[i];
    if (semitone < 0) return;
    const key = document.createElement('div');
    key.className = 'piano-key black-key';
    key.dataset.note = baseNote + semitone;
    key.dataset.key  = kchar;
    // Each white key occupies 38px + 2px margin = 40px pitch.
    // Black key (24px wide) sits centred over the right edge of white key i:
    //   left = i * 40 + (38 + 1) - 12  =  i * 40 + 27
    key.style.left   = (i * 40 + 27) + 'px';
    key.innerHTML    = `<span class="key-label">${kchar}</span>`;
    key.addEventListener('mousedown', (e) => { e.preventDefault(); handleNoteOn(+key.dataset.note, 85); });
    key.addEventListener('mouseup',   ()  => handleNoteOff(+key.dataset.note));
    key.addEventListener('mouseleave',()  => handleNoteOff(+key.dataset.note));
    container.appendChild(key);
  });

  document.getElementById('octave-display').textContent = `Octave: ${vkOctave}`;
}

function shiftOctave(dir) {
  vkOctave = Math.max(2, Math.min(7, vkOctave + dir));
  buildVirtualKeyboard();
}

// Keyboard key → MIDI note mapping
const KB_WHITE = { a:0,s:2,d:4,f:5,g:7,h:9,j:11,k:12,l:14,';':16 };
const KB_BLACK = { w:1,e:3,t:6,y:8,u:10,o:13,p:15 };

function initKeyboardInput() {
  const heldKeys = new Set();

  document.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (['INPUT','TEXTAREA'].includes(document.activeElement.tagName)) return;
    const k = e.key.toLowerCase();
    if (heldKeys.has(k)) return;
    heldKeys.add(k);

    let semitone = KB_WHITE[k] ?? KB_BLACK[k];
    if (semitone === undefined) return;
    const note = vkOctave * 12 + semitone;

    handleNoteOn(note, 88);
    // Visual feedback on keyboard
    document.querySelectorAll(`[data-key="${k.toUpperCase()}"]`)
      .forEach(el => el.classList.add('active'));
  });

  document.addEventListener('keyup', (e) => {
    const k = e.key.toLowerCase();
    heldKeys.delete(k);
    let semitone = KB_WHITE[k] ?? KB_BLACK[k];
    if (semitone === undefined) return;
    const note = vkOctave * 12 + semitone;
    handleNoteOff(note);
    document.querySelectorAll(`[data-key="${k.toUpperCase()}"]`)
      .forEach(el => el.classList.remove('active'));
  });
}

// ============================================================
// §34  PIANO KEY PRESS VISUAL FEEDBACK (3D)
// ============================================================
function animateKeyPress(note, velocity) {
  if (!SCENE.piano) return;
  // Flash the keybed briefly
  const keybed = SCENE.pianoKeys;
  if (!keybed) return;
  const origColor = keybed.material.color.clone();
  keybed.material.color.lerp(new THREE.Color(0xffffff), 0.4);
  setTimeout(() => {
    if (keybed.material) keybed.material.color.copy(origColor);
  }, 80);
}

// ============================================================
// §35  HUD — mood display update
// ============================================================
function updateMoodUI() {
  const meta = MOOD_META[STATE.mood] || MOOD_META.neutral;
  document.getElementById('mood-icon').textContent = meta.icon;
  document.getElementById('mood-text').textContent = meta.label;

  const card = document.getElementById('mood-card');
  card.className = `hud-card mood-${STATE.mood}`;
}

// ============================================================
// §36  MAIN ANIMATION LOOP
// ============================================================
function animate() {
  animationId = requestAnimationFrame(animate);
  const dt = clock.getDelta();
  t += dt;

  tickParticles(dt);
  animateBunny(dt);
  animateAtonalEffects(dt);
  updateVisuals(dt);
  updateBubblePositions();

  // Gently rotate the mood ceiling light
  if (SCENE.lights.mood) {
    SCENE.lights.mood.position.x = Math.sin(t * 0.5) * 4;
    SCENE.lights.mood.position.z = -5 + Math.cos(t * 0.4) * 2;
  }

  // Jazz backing volume — duck when player is actively playing
  if (jazzSynth) {
    const targetDb = STATE.activeNotes.size > 0
      ? (JAZZ_MOOD_VOLUME[STATE.mood] ?? -22) - 6   // duck 6 dB while playing
      : (JAZZ_MOOD_VOLUME[STATE.mood] ?? -22);
    jazzSynth.volume.value += (targetDb - jazzSynth.volume.value) * dt * 1.5;
  }

  // Starry ceiling twinkle — modulate point size so stars shimmer
  if (STATE.customizations.starryCeiling && SCENE.starField) {
    SCENE.starField.material.size = 0.055 + Math.sin(t * 1.5) * 0.016 + Math.sin(t * 3.7) * 0.009;
  }

  // Beach sun gentle drift when annex is active
  if (SCENE.beachSun) {
    SCENE.beachSun.position.y = 3.85 + Math.sin(t * 0.25) * 0.12;
  }
  // Beach light flicker tied to mood energy
  if (SCENE.lights.beach) {
    SCENE.lights.beach.intensity = 1.2 + Math.sin(t * 1.1) * 0.15 * STATE.energy;
  }

  // Disco light sweeps the ceiling in a wide arc
  if (SCENE.lights.disco && SCENE.lights.disco.intensity > 0.05) {
    const sweepSpeed = 1.2 + (STATE.estimatedBPM / 120) * 1.4;
    SCENE.lights.disco.position.x = Math.sin(t * sweepSpeed) * 6;
    SCENE.lights.disco.position.z = -3 + Math.cos(t * sweepSpeed * 0.7) * 4;
  }

  // Slow camera micro-movement for liveliness
  camera.position.x = Math.sin(t * 0.15) * 0.3;
  camera.position.y = 7.5 + Math.sin(t * 0.22) * 0.2;
  camera.lookAt(Math.sin(t * 0.1) * 0.2, 2.5, 0);

  renderer.render(scene, camera);
}

// ============================================================
// §37  PERSISTENCE — localStorage
// ============================================================
function saveProgress() {
  localStorage.setItem('dreamShards',   JSON.stringify(STATE.dreamShards));
  localStorage.setItem('customizations',JSON.stringify(STATE.customizations));
  localStorage.setItem('totalSets',     JSON.stringify(STATE.totalSets));
  localStorage.setItem('lucidUnlocked', JSON.stringify(STATE.lucidUnlocked));
}

function loadProgress() {
  try {
    const shards = localStorage.getItem('dreamShards');
    const customs = localStorage.getItem('customizations');
    const sets   = localStorage.getItem('totalSets');
    const lucid  = localStorage.getItem('lucidUnlocked');

    if (shards)  STATE.dreamShards    = JSON.parse(shards);
    if (customs) STATE.customizations = { ...STATE.customizations, ...JSON.parse(customs) };
    if (sets)    STATE.totalSets      = JSON.parse(sets);
    if (lucid)   STATE.lucidUnlocked  = JSON.parse(lucid);
  } catch (e) { /* ignore malformed saved data */ }
}

// ============================================================
// §38  GAME FLOW HELPERS
// ============================================================
let audioReady = false;

function startGame() {
  document.getElementById('start-screen').style.display  = 'none';
  document.getElementById('game-container').style.display = 'block';
  updateShardUI();

  // Initialise audio NOW — we are inside a user-gesture handler, so
  // Chrome will allow the AudioContext to start immediately.
  if (!audioReady) {
    audioReady = true;
    try {
      initAudio();
    } catch (err) {
      console.warn('Audio init failed (visuals still work):', err);
    }
  }

  // Apply any purchased customizations
  Object.keys(STATE.customizations).forEach(k => {
    if (STATE.customizations[k]) applyCustomization(k);
  });
}

function goToStartScreen() {
  if (STATE.phase === 'playing') endPerformance();
  document.getElementById('clap-overlay').style.display = 'none';
  document.getElementById('shop-panel').style.display   = 'none';
  document.getElementById('game-container').style.display = 'none';
  document.getElementById('start-screen').style.display  = '';
}

function useVirtualKeyboard() {
  document.getElementById('virtual-keyboard').style.display = 'block';
  buildVirtualKeyboard();
  startGame();
}

function continueAfterSet() {
  document.getElementById('clap-overlay').style.display = 'none';
  // Reset patron healing for a new set
  SCENE.patrons.forEach((p, i) => {
    p.healed   = false;
    p.speaking = false;
    p.bubble.classList.remove('visible', 'healed');
    if (p.woeTimeout) clearTimeout(p.woeTimeout);
    p.woeTimeout = setTimeout(() => showPatronWoe(i), 3000 + i * 2200);
  });
  STATE.phase = 'ended'; // will restart on next note
}

// ============================================================
// §39  INITIALISE EVERYTHING
// ============================================================
function init() {
  loadProgress();

  // Show saved shards on start screen
  if (STATE.dreamShards > 0) {
    document.getElementById('saved-shards-display').textContent =
      `💎 Saved: ${STATE.dreamShards} Dream Shards`;
  }

  // Three.js scene
  initThreeJS();
  buildRoom();
  buildPiano();
  buildBunny();
  buildPatrons();
  buildLighting();
  buildParticles();

  // NOTE: audio is initialised lazily in startGame() after a user gesture,
  // because Chrome requires user interaction before AudioContext can run.

  // Keyboard input (always active, even with MIDI)
  initKeyboardInput();

  // Start render loop
  animate();
}

// Kick off on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
