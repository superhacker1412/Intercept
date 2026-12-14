// Self-contained Web Audio engine. No recording, sample pack, worker file or
// network dependency. The same signal generator runs in the worklet, the
// compatibility callback and the offline tests.

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, Number.isFinite(v) ? v : 0));
const zones = {
  // early reflection, field noise, bird density, air exposure
  city:   [.15, .15, .19, .92],
  bridge: [.07, .05, .07, 1.25],
  park:   [.04, 1, 1, 1],
  port:   [.12, .36, .31, 1.08],
  tunnel: [.86, 0, 0, .61]
};

/** Calculate line-of-sight Doppler and constant-power pan in road coordinates. */
export function passVoice(p, car) {
  const dx = car.x - p.x;
  const dz = car.s - p.s;
  const d = Math.sqrt(dx * dx + dz * dz + 1.8);
  const closing = ((p.speed - car.speed) * dz + (p.vx || 0) * dx) / d;
  const pitch = 343 / (343 - clamp(closing, -155, 155));
  const pan = clamp(dx * 1.18 / d, -.98, .98);
  const volume = Math.min(1, 5 / d) * clamp((75 - d) / 56);
  const velocity = clamp(Math.abs(car.speed) / 40, .05, 1.7);
  return {
    left: volume * Math.sqrt(1 - pan), right: volume * Math.sqrt(1 + pan),
    hz: (49 + 31 * velocity) * pitch,
    air: (.15 + .8 * velocity + .86 * clamp(Math.abs(p.speed - car.speed) / 42)) * pitch
  };
}

// Voices keep the same oscillator phase and pan as their car overtakes. Sorting
// simply by distance every tick makes the left and right channels jump.
class SpatialFrame {
  constructor() {
    this.ids = [null, null, null, null];
    this.near = [];
    this.dist = [];
    this.frame = new Float32Array(36);
  }
  read(p, cars = []) {
    const f = this.frame;
    f[0] = clamp(p.rpm || 900, 550, 10500);
    f[1] = clamp(p.throttle);
    f[2] = clamp(Math.abs(p.speed), 0, 150);
    f[3] = clamp(p.brake);
    f[4] = clamp(p.slip);
    f[5] = clamp(p.accel / 12, -1, 1);
    f[6] = p.gear || 0;
    f[7] = clamp(p.impact);
    f[8] = clamp(p.joint);
    f[9] = clamp(p.wet ?? p.wetness);
    const z = zones[p.biome] || zones.city;
    f[10] = z[0]; f[11] = z[1]; f[12] = z[2]; f[13] = z[3];
    f[30] = clamp(p.rain);
    f[31] = clamp(p.thunder);
    f[32] = p.biome === 'tunnel' ? 1 : 0;
    f[33] = clamp(p.boost);
    f[34] = clamp(p.drift);
    f[35] = clamp(p.driftAngle / .48, -1, 1);

    const { ids, near, dist } = this;
    near.length = dist.length = 0;
    for (const c of cars) {
      if (!c || c.active === false) continue;
      let d = (c.x - p.x) ** 2 + (c.s - p.s) ** 2;
      if (!(d < 75 * 75)) continue;
      if (ids.includes(c)) d *= .84;
      let k = near.length;
      if (k === 4 && d >= dist[3]) continue;
      while (k > 0 && d < dist[k - 1]) {
        if (k < 4) { near[k] = near[k - 1]; dist[k] = dist[k - 1]; }
        k--;
      }
      near[k] = c; dist[k] = d;
    }
    for (let i = 0; i < ids.length; i++) if (!near.includes(ids[i])) ids[i] = null;
    for (const c of near) if (!ids.includes(c)) ids[ids.indexOf(null)] = c;
    for (let i = 0; i < ids.length; i++) {
      const car = ids[i], n = 14 + i * 4;
      if (!car) {
        f[n] = f[n + 1] = 0;
        continue;
      }
      const v = passVoice(p, car);
      f[n] = v.left;
      f[n + 1] = v.right;
      f[n + 2] = v.hz * [1, .89, 1.43, 1.11][i];
      f[n + 3] = v.air;
    }
    return f;
  }
}

// Passed by value to an AudioWorklet. Keep the factory free of module bindings.
export function makeDriveSignal(rate) {
  const tau = Math.PI * 2;
  const size = 2048, mask = size - 1;
  const sin = Float32Array.from({ length: size }, (_, i) => Math.sin(i * tau / size));
  const hz = size / rate;
  const decay = t => Math.exp(-1 / (rate * t));
  const pole = f => 1 - Math.exp(-tau * f / rate);
  const sat = x => x / (1 + Math.abs(x));
  const cap = x => Math.min(1, Math.max(0, x));
  let rng = 0x46a291fb;
  function noise() {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
    return rng / 2147483648;
  }
  function low(f) {
    let y = 0;
    const b = pole(f);
    return x => y += b * (x - y);
  }
  // Constant-peak bandpass. Resonances in Hertz remain fixed as pitch rises.
  function resonance(f, q) {
    const a = Math.sin(tau * f / rate) / (2 * q);
    const b = a / (1 + a), c = 2 * Math.cos(tau * f / rate) / (1 + a), d = (a - 1) / (1 + a);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => {
      const y = b * (x - x2) + c * y1 + d * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      return y;
    };
  }

  // Crank-angle spectra in revolutions, not seconds. Six ignitions per turn,
  // with third-order bank pulses and asymmetric collector lengths. The table
  // covers the low engine orders. Valve opening and turbulence add the rasp.
  function wave(partials) {
    const table = new Float32Array(size);
    for (const [order, level, phase] of partials) {
      const offset = phase * size | 0;
      for (let j = 0; j < size; j++) table[j] += sin[(j * order + offset) & mask] * level;
    }
    return table;
  }
  // Successive intake/exhaust resonances. Keyframe order weights separately
  // instead of transposing a single buzz through the whole rev range.
  const orders = [1,2,3,4,5,6,7,8,9,10,12,15,16,18,20,21,24,27,30,33,36,45];
  const phases = [.19,.75,.13,.36,.6,.18,.2,.61,.76,.1,.7,.25,.8,.46,.7,.57,.87,.14,.38,.98,.54,.1];
  const banks = [
    [.27,.37,1,.44,.23,.58,.11,.08,.26,.23,.35,.18,.07,.22,.07,.11,.07,.11,.08,.05,.05,.03],
    [.19,.31,.54,.25,.32,.92,.17,.1,.24,.1,.38,.5,.1,.19,.07,.12,.08,.13,.1,.05,.06,.02],
    [.26,.3,.79,.72,.75,.57,.16,.17,.34,.21,.5,.19,.1,.14,.07,.09,.09,.08,.06,.11,.03,.02],
    [.32,.38,.45,.76,.35,.97,.11,.14,.32,.28,.27,.39,.16,.1,.28,.09,.25,.11,.06,.13,.05,.01],
    [.41,.44,.69,.76,.48,.56,.22,.39,.41,.21,.19,.33,.12,.18,.21,.07,.11,.14,.09,.03,.02,.01],
    [.45,.57,.82,.43,.61,.8,.25,.41,.26,.3,.12,.29,.07,.23,.14,.11,.1,.05,.1,.03,.01,0],
    [.32,.71,.56,.81,.33,.85,.11,.32,.52,.21,.4,.22,.12,.11,.18,.08,.14,.04,.03,.06,.01,0],
    [.3,.51,.68,.42,.53,.89,.19,.18,.32,.3,.4,.17,.16,.13,.12,.1,.07,.04,.06,.03,.04,0],
    [.31,.44,.79,.32,.52,.94,.13,.2,.4,.21,.25,.33,.07,.18,.09,.07,.07,.09,.05,.03,.01,0],
    [.33,.47,.76,.42,.46,.81,.15,.23,.43,.18,.24,.23,.13,.13,.12,.09,.05,.09,.04,.02,.01,0]
  ].map((w,j) => wave(orders.map((o,i) => [o,w[i],phases[i] + .071 * Math.sin(i*1.71 + j*1.34)])));
  const trafficWave = wave([[1,1,.05],[2,.6,.86],[3,.42,.5],[5,.2,.18],[6,.14,.3],[8,.12,.3]]);
  const cylinder = [1.05, .78, 1.19, .9, 1.09, .73, .97, .85, 1.23, .77, 1.19, .89];
  let phase = 0, cyl = 0, next = 0, offset = 0, pulse = 0, exNoise = 0;
  let rpm = 910, load = 0, flutter = 0, speed = 0;
  let gear = 0, lastThrottle = 0, shift = 0, pop = 0, overrun = 0, blip = 0;
  let joint = 0, rearDelay = 0, rearJoint = 0, impact = 0, prevHit = 0, prevJoint = 0;
  let chirp = 0, birdPan = 0, birdDelay = .6, notes = 0, sweep = 0, birdHz = 2800;
  let windL = 0, windR = 0, squeal = 0;
  let field = 0, air = 1, reverb = 0, orbit = 0, traction = 0;
  // Aventador 6.5 L: a low exhaust chest, open intake at high load,
  // and a prominent sixth engine order locked to the crankshaft.
  const motorBody = resonance(134,1.35), chamber = resonance(286,2.1);
  const manifold = resonance(646,2.5), induction = resonance(1290,1.9);
  const metallic = resonance(2460,2.3), breath = low(4100), valve = low(5500);
  const dc = low(33), popBass = resonance(93,1.75), clatter = resonance(480,2.8);
  const pressure = low(1320), foundation = low(570), drone = resonance(125,1.4);
  const pipe = new Float32Array(Math.round(.00414 * rate));
  const ducts = new Float32Array(Math.round(.00683 * rate));
  let pipePos = 0, ductPos = 0;
  const muffler = low(2520), chamberAir = low(1880), diffuser = low(4750);
  const knockBass = resonance(75,1.8), crunch = resonance(1870,1.3);
  const bodyShake = resonance(52,1.1), flutterNoise = low(11);
  const wheel = resonance(213,2.4), scrape = resonance(989,4.5);
  const tireHi = low(4200), tireLo = low(410), slipTone = low(95);
  const treadL = resonance(694, 2.7), treadR = resonance(739, 2.5);
  const jetL = resonance(3250, 1.28), jetR = resonance(3430, 1.31);
  const intakeRush = resonance(588, 1.05);
  const jetOpen = 1 - decay(.015), jetClose = 1 - decay(.075);
  let boost = 0, slide = 0, lean = 0;
  const breezeL = low(800), breezeR = low(780), turbulent = low(186);
  const windTopL = low(6500), windTopR = low(6750), airBass = low(64);
  const passAir = low(1850), passBody = low(440), passes = [];
  const speedTau = 1 - decay(.025), rpmTau = 1 - decay(.019);
  const smooth = 1 - decay(.03), farTau = 1 - decay(.21);
  const fade = decay(.044), popDecay = decay(.022), hitDecay = decay(.12);
  const jointDecay = decay(.026), crackleDecay = decay(.27), pulseDecay = decay(.00053);
  for (let j = 0; j < 4; j++) passes.push({ left: 0, right: 0, phase: j*479, inc: 0, air: 0 });

  // Slightly different exhaust lengths plus broadband stereo wall reflections.
  const echoL = new Float32Array(Math.round(.0571 * rate));
  const echoR = new Float32Array(Math.round(.0737 * rate));
  const spread = new Float32Array(Math.round(.0068 * rate));
  let pL = 0, pR = 0, pS = 0;
  const wallL = low(3100), wallR = low(2930);
  // Weather has a separate random stream. Enabling rain cannot disturb engine
  // timing. The stereo spray is independent of the bodywork's drop impacts.
  let weatherSeed = 0x6b4f2d9d, stormSeed = 0x3614d7fb;
  function waterNoise() {
    weatherSeed ^= weatherSeed << 13; weatherSeed ^= weatherSeed >>> 17; weatherSeed ^= weatherSeed << 5;
    return weatherSeed / 2147483648;
  }
  function skyNoise() {
    stormSeed ^= stormSeed << 13; stormSeed ^= stormSeed >>> 17; stormSeed ^= stormSeed << 5;
    return stormSeed / 2147483648;
  }
  const rainLP = low(4700), rainRP = low(5300), rainWash = low(840);
  const sprayL = low(1550), sprayR = low(1650), splatterL = low(8200), splatterR = low(7970);
  const glass = resonance(2870,7.3), panel = resonance(740,4.7);
  const gusts = low(2.7), puddles = low(9.5);
  const roofFade = 1 - decay(.125), roadFade = 1 - decay(.35);
  const dropTail = decay(.0034), ringTail = decay(.014);
  let rain = 0, film = 0, roof = 0, dropDelay = 0, fastTap = 0, slowTap = 0, dropPan = 0;
  const rumble = resonance(48,1.05), rollFar = resonance(84,1.28), thunderMid = resonance(186,1.1);
  const boomLP = low(295), crackLP = low(740), hazeL = low(147), hazeR = low(124);
  const fadeTail = decay(1.22), fadePeal = decay(.39), fadeCrack = decay(.13);
  const boomAttack = 1 - decay(.045), cloudFlutter = low(3);
  let thunderLeft = 0, lockout = 0, pulseUp = false, swell = 0, peal = 0;
  let level = 0, skyPan = 0, rumbleTail = 0, crack = 0, repeat = 0, second = 0;
  const target = new Float32Array(36);
  target[0] = 900; target[13] = 1;
  function set(f) {
    target.set(f);
    if (gear && f[6] && f[6] !== gear && f[2] > 1.5) {
      shift = .6 + .4 * lastThrottle;
      if (f[6] < gear) blip = .9;
      else if (lastThrottle > .45 && rpm > 4200) pop = .55;
    }
    gear = f[6];
    if (lastThrottle > .4 && f[1] <= .4 && rpm > 3450) overrun = .31 + rpm / 14600;
    lastThrottle = f[1];
    if (f[7] > prevHit + .045) impact = Math.max(impact, Math.sqrt(f[7]));
    if (f[8] > prevJoint + .08 && f[2] > 3) {
      joint = f[8] * cap(f[2] / 43);
      rearJoint = joint * .72;
      rearDelay = Math.round(2.65 / f[2] * rate);
    }
    prevHit = f[7]; prevJoint = f[8];
    // The road simulation already delayed the sound relative to the flash.
    // A held command is one strike, not one strike per video frame.
    const active = f[31] > .015;
    if (active && !pulseUp && lockout <= 0) {
      level = .47 + .53 * f[31];
      skyPan = skyNoise() * .39;
      thunderLeft = Math.round(rate * 5.2);
      lockout = Math.round(rate * 18);
      repeat = Math.round(rate * (.39 + skyNoise() * .15));
      second = Math.round(rate * (1.26 + skyNoise() * .38));
      peal = 1; rumbleTail = .72; crack = 1; swell = 0;
    }
    pulseUp = active;
  }
  function render(l, r) {
    const t = target;
    const sec = l.length / rate;
    const k = 1 - Math.exp(-sec * 42);
    lockout = Math.max(0, lockout - l.length);
    const weather = t[30] > 0 || t[9] > 0 || rain > .0001 || film > .0001;
    birdDelay -= sec;
    if (birdDelay < 0 && t[12] > 0 && t[2] < 29) {
      if (notes <= 0) {
        notes = 2 + (noise() > 0 ? 2 : 0);
        birdPan = .75 * noise();
        birdHz = 2770 + 890 * noise();
      }
      chirp = 1;
      sweep = noise() * .22;
      birdDelay = --notes > 0 ? .11 + .04 * noise() : (4.3 + noise() * 2) / Math.max(.3, t[12]);
    }
    const chirpStep = 1 / (rate * .092);
    // Cull completely silent voices and update Doppler once per audio quantum.
    let passCount = 0;
    for (let j = 0; j < 4; j++) {
      const a = passes[j], n = 14 + j * 4;
      a.dl = (t[n] - a.left) * k / l.length;
      a.dr = (t[n+1] - a.right) * k / l.length;
      a.inc += (t[n+2] * hz - a.inc) * k;
      a.air += (t[n+3] - a.air) * k;
      if (a.left + a.right + t[n] + t[n+1] > .0001) passCount = j + 1;
    }
    for (let i = 0; i < l.length; i++) {
      const a = noise(), b = noise(), c = noise();
      speed += speedTau * (t[2] - speed);
      const v = cap(speed / 87);
      rpm += rpmTau * (t[0] - rpm);
      const u = cap((rpm - 940) / 7660);
      shift *= fade; blip *= hitDecay; overrun *= crackleDecay; pop *= popDecay;
      const throttle = cap(t[1] * (1 - shift) + blip + t[5] * .12);
      load += smooth * (throttle - load);
      air += farTau * (t[13] - air);
      field += farTau * (t[11] - field);
      reverb += farTau * (t[10] - reverb);

      // Crank ripple, two bank exhaust, valve pulse and combustion noise.
      const drift = flutterNoise(a);
      const inc = hz * rpm / 60 * (1 + drift * (.28 - .20 * u) + exNoise * (.017 - .013 * u));
      phase += inc;
      if (phase >= size) { phase -= size; next -= size; }
      if (phase >= next) {
        pulse = cylinder[cyl] * (1 + b * (.25 - .14 * load));
        flutter = c;
        cyl = (cyl + 1) % 12;
        next += size / 6 + (a - offset) * 5;
        offset = a;
        if (overrun > .03 && noise() > .986) pop = overrun * (.75 + .25 * b);
      }
      pulse *= pulseDecay;
      const angle = phase | 0;
      const rough = .44 + load * .48 + u * .08;
      const bank = Math.min(8.99, u * 8.9 + load * .08);
      const lower = bank | 0, q = bank - lower;
      const harmonic = banks[lower][angle] * (1-q) + banks[lower+1][angle] * q;
      exNoise += .014 * (flutter - exNoise);
      const gases = breath(c * (.4 + pulse) * rough);
      const exhaust = valve(pulse * (.68 + load * .4) + gases * 1.48);
      const src = harmonic * (.47 + .21 * exNoise) + exhaust * .72;
      const high = src - dc(src);
      const feed = pressure(high);
      const bass = motorBody(feed) * .95 + chamber(feed) * .63 + foundation(feed) * .62;
      const throat = manifold(high) * .42 + induction(high) * (.12 + (.34 + .25 * u) * load);
      const edge = metallic(exhaust + gases + harmonic * .22) * (.10 + load * .24);
      const reflected = muffler(pipe[pipePos]);
      pipe[pipePos] = high - reflected * .48;
      if (++pipePos === pipe.length) pipePos = 0;
      const intake = chamberAir(ducts[ductPos]);
      ducts[ductPos] = feed + intake * .48;
      if (++ductPos === ducts.length) ductPos = 0;
      const firing = sin[(angle * 6) & mask] + .29 * sin[(angle * 12 + 172) & mask];
      const block = high * .51 + bass + throat + edge - reflected * .48 + intake * .46 +
        firing * (.22 + load * (.26 + .3 * u));
      const drive = diffuser(sat(block * (.89 + .33 * load)));
      const volume = .158 + .09 * u + load * (.198 - .04 * u);
      const bang = pop * (c * .31 + popBass(c) * 6.3);
      let engine = drive * volume + bang + drone(a * (.6+pulse)) * (.24 + .58 * load + .36 * u);
      engine += shift * (clatter(a) * .29 + .019 * b);
      const side = .15 * (spread[pS] - engine) + .013 * rough * b * pulse;
      spread[pS] = engine;
      if (++pS === spread.length) pS = 0;

      // Road hiss, cavity resonance and tread. At a bridge joint the second
      // axle follows the first at a delay determined by actual road speed.
      if (rearDelay > 0 && --rearDelay === 0) joint = rearJoint;
      joint *= jointDecay;
      impact *= hitDecay;
      const casing = wheel(b);
      const thud = joint * (.38 * casing + .1 * b) + knockBass(a * joint) * 1.5;
      const crash = impact * (.27 * b + .61 * crunch(c)) + bodyShake(c * impact) * 2.9;
      roof += roofFade * (t[32] - roof);
      if (weather) {
        rain += roofFade * (t[30] - rain);
        film += roadFade * (Math.max(t[9], t[30]) * (1 - .92 * roof) - film);
      }
      const hiss = tireHi(a) - tireLo(a);
      const roll = cap(speed / 13) * (.053 + .092 * v + .032 * film);
      const road = (hiss + casing * 2.8) * roll;
      slide += smooth * (t[34] * cap(speed / 9) - slide);
      lean += smooth * (t[35] - lean);
      // Handbrake slip and sideways travel describe the same contact patch.
      const scrub = cap(t[4] * 1.25 + t[3] * t[3] * .135) * cap(speed / 7);
      traction += smooth * (Math.max(scrub, slide) - traction);
      const rub = slipTone(b);
      squeal += hz * (840 + 257 * traction + 590 * rub + speed * 1.1);
      if (squeal > size) squeal -= size;
      const squeak = sin[squeal & mask] + .38 * sin[(2 * squeal) & mask];
      const skid = traction * (.66 * scrape(c) + .071 * squeak * traction + .041 * hiss) * (1 - slide * (.17 + .43 * film));

      // Airflow intensity rises with air speed, low-frequency buffet becomes
      // more noticeable at bridge exposure. Wide stereo, unlike the engine.
      const gust = cap(speed / 8) * (.062 + v * .34 + .34 * v * v) * air;
      const buff = airBass(b);
      const tree = .015 * field + .006;
      const env = tree * (1 + 9 * drift) * (1 - .75 * v);
      const lowWind = turbulent(c) * gust * (1.02 + drift * 9) + buff * gust * 1.72;
      windL = (breezeL(a) * .83 + windTopL(a) * .127) * (gust + env) + lowWind;
      windR = (breezeR(b) * .83 + windTopR(b) * .127) * (gust + env) + lowWind;
      if (slide > .0001) {
        const grind = slide * (.25 + .22 * v) * (1 - .48 * film);
        const pan = .39 * slide * lean;
        windL += grind * treadL(a) * (1 - pan) - skid * pan;
        windR += grind * treadR(b) * (1 + pan) + skid * pan;
      }
      // Open quickly, vent gently. Reuse independent noise channels so
      // toggling boost never changes the crank, tyre or weather sequences.
      boost += (t[33] > boost ? jetOpen : jetClose) * (t[33] - boost);
      if (boost > .0001) {
        const jet = boost * cap(speed / 8) * (.105 + .188 * v);
        const surge = intakeRush(c) * (1.36 - .74 * v);
        windL += jet * (surge + jetL(a));
        windR += jet * (surge + jetR(b));
      }
      if (chirp > 0) {
        orbit += hz * birdHz * (1 + sweep * chirp - .32 * chirp * chirp);
        if (orbit >= size) orbit -= size;
        const bird = sin[orbit | 0] * chirp * (1 - chirp) * t[12] * .064 * cap(1 - speed / 32) * (1 - rain);
        windL += bird * (1 - birdPan); windR += bird * (1 + birdPan);
        chirp -= chirpStep;
      }
      if (weather) {
        const wa = waterNoise(), wb = waterNoise(), wc = waterNoise();
        const wash = rainWash(wc), sweep = cap(.7 + gusts(wc) * 16);
        const sky = rain * (1 - .967 * roof) * (.83 + .21 * air);
        // Individual near droplets couple to different resonant surfaces. The
        // distant shower is a lower, softly gusting decorrelated stereo bed.
        if (--dropDelay <= 0) {
          dropDelay = rate * (1.07 + waterNoise()) / (7 + 104 * rain + 81 * v);
          fastTap = .14 + .74 * wa * wa; slowTap = .23 + .63 * wb * wb;
          dropPan = waterNoise() * .82;
        }
        fastTap *= dropTail; slowTap *= ringTail;
        const tap = glass(wc * fastTap) * .74 + panel(wc * slowTap) * .82;
        const downpour = .108 + .093 * sweep;
        // Faster wheels displace a wider sheet of water. Short changes in film
        // depth add irregular splashes, with no spray from a stationary car.
        const water = film * cap(speed / 12) * (.057 + .24 * v + t[3] * .032) *
          (.61 + cap(.41 + puddles(wa) * 12));
        windL += sky * (rainLP(wa) * downpour + .135 * wash + tap * (1 - dropPan))
               + water * (splatterL(wa) - sprayL(wa));
        windR += sky * (rainRP(wb) * downpour + .135 * wash + tap * (1 + dropPan))
               + water * (splatterR(wb) - sprayR(wb));
      }
      if (thunderLeft > 0) {
        const sky = skyNoise(), diff = skyNoise();
        if (--repeat === 0) { peal += .49; crack += .27; }
        if (--second === 0) { peal += .29; rumbleTail += .16; }
        peal *= fadePeal; crack *= fadeCrack; rumbleTail *= fadeTail;
        swell += boomAttack * (peal - swell);
        const energy = level * (1 - .79 * roof) * Math.min(1, thunderLeft-- / (rate * .23));
        const turbulence = .72 + cap(.4 + cloudFlutter(diff) * 24);
        const body = boomLP(sky);
        const rumbling = (rumble(body) * 3.45 + rollFar(body) * 1.92) *
          (rumbleTail + .75 * swell) * turbulence;
        const rolling = thunderMid(body) * (1.07 * swell + .23 * rumbleTail);
        const clap = crackLP(diff) * .54 * crack;
        windL += energy * (rumbling + (rolling + clap) * (1 - skyPan) + hazeL(diff) * swell);
        windR += energy * (rumbling + (rolling + clap) * (1 + skyPan) - hazeR(diff) * swell);
      }
      const rush = (.15 * passAir(a) + .125 * passBody(a) + .019 * b) * (1 + .39 * film);
      for (let j = 0; j < passCount; j++) {
        const voice = passes[j];
        voice.left += voice.dl; voice.right += voice.dr;
        voice.phase += voice.inc;
        if (voice.phase > size) voice.phase -= size;
        const sound = trafficWave[voice.phase & mask] * .067 + rush * voice.air*1.24;
        windL += sound * voice.left;
        windR += sound * voice.right;
      }
      const mono = engine + thud + crash + road + skid;
      const dryL = mono + windL + side, dryR = mono + windR - side;
      const left = wallL(echoL[pL]), right = wallR(echoR[pR]);
      echoL[pL] = dryL + right * (.13 + .42 * reverb);
      echoR[pR] = dryR + left * (.13 + .45 * reverb);
      if (++pL === echoL.length) pL = 0;
      if (++pR === echoR.length) pR = 0;
      l[i] = sat(1.53 * (dryL + reverb * (.54 * left + .15 * right)));
      r[i] = sat(1.53 * (dryR + reverb * (.5 * right + .13 * left)));
    }
  }
  return { set, render };
}

export class DriveAudio {
  constructor() {
    this.ctx = null;
    this.volume = .75;
    this.paused = false;
    this.driver = new SpatialFrame();
    this.mode = 'off';
  }
  async start() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return false;
    if (!this.ctx) {
      const ctx = this.ctx = new Context({ latencyHint: 'interactive' });
      this.gain = ctx.createGain();
      this.gain.gain.value = 0;
      this.gain.connect(ctx.destination);
      this.ready = this._startNode(ctx);
    }
    // Begin resume synchronously, inside the trusted click or keyboard event.
    if (!this.paused && this.ctx.state !== 'running') await this.ctx.resume();
    await this.ready;
    this._ramp();
    return true;
  }
  async _startNode(ctx) {
    if (ctx.audioWorklet && globalThis.AudioWorkletNode) {
      const source = `const makeDriveSignal = ${makeDriveSignal.toString()};
        class DriveOutput extends AudioWorkletProcessor {
          constructor() {
            super();
            this.signal = makeDriveSignal(sampleRate);
            this.port.onmessage = e => this.signal.set(e.data);
          }
          process(_, outputs) {
            this.signal.render(outputs[0][0], outputs[0][1]);
            return true;
          }
        }
        registerProcessor("intercept-katana-v12", DriveOutput);`;
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'intercept-katana-v12', {
          numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]
        });
        node.connect(this.gain);
        this.mode = 'worklet';
        this.node = node;
        this.send = frame => node.port.postMessage(frame);
        return;
      } catch (err) {
        console.warn('Audio worklet unavailable, using buffered audio.', err);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const node = ctx.createScriptProcessor(2048, 0, 2);
    const signal = makeDriveSignal(ctx.sampleRate);
    node.onaudioprocess = e => signal.render(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1));
    node.connect(this.gain);
    this.node = node;
    this.send = signal.set;
    this.mode = 'buffered';
  }
  setVolume(v) {
    this.volume = clamp(v);
    this._ramp();
  }
  _ramp() {
    if (!this.ctx) return;
    this.gain.gain.setTargetAtTime(this.paused ? 0 : this.volume, this.ctx.currentTime, .013);
  }
  pause(paused) {
    this.paused = Boolean(paused);
    if (!this.ctx) return;
    clearTimeout(this.timer);
    this._ramp();
    if (this.paused) {
      this.timer = setTimeout(() => {
        if (this.paused && this.ctx?.state === 'running') this.ctx.suspend().catch(() => {});
      }, 85);
    } else if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  update(dt, state, cars) {
    if (this.send && !this.paused) this.send(this.driver.read(state, cars));
  }
  close() {
    clearTimeout(this.timer);
    this.node?.disconnect();
    if (this.node?.port) this.node.port.close();
    this.gain?.disconnect();
    const ctx = this.ctx;
    this.send = this.node = this.ctx = null;
    this.mode = 'off';
    return ctx?.close();
  }
}
