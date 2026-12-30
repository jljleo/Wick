export const durations = { wake: 1320, listen: 4200, think: 5000, complete: 1600, stop: 1500, sleep: 1800, brand: 180 };
export type XiaowaiMotion = keyof typeof durations;

const { sin, cos, exp, PI } = Math;

export function ease(value: number) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

function bump(t: number, center: number, width: number) {
  return exp(-(((t - center) / width) ** 2));
}

function pose(motion: XiaowaiMotion, t: number) {
  const p = {
    x: 0, y: 0, lean: -10, ring: 0, lag: 0, stretch: 1, gx: 2.7, gy: .9, face: 0, open: 1,
    smile: 0, star: 1, twist: 0, sound: 0, surge: 0, sparks: 0, spin: 0, theta: 0, tail: 0,
  };
  const breath = sin(PI * t * 1.1);
  switch (motion) {
    case 'wake': {
      const rise = 1 - ease(t / .46);
      p.y = 12 * rise - 6 * bump(t, .43, .16) + 1.6 * bump(t, .69, .14);
      p.lean += 15 * rise - 6 * bump(t, .52, .16);
      p.stretch += .095 * bump(t, .26, .15) - .055 * bump(t, .57, .12);
      p.ring = 17 * bump(t, .35, .14) - 8 * bump(t, .61, .16);
      p.lag = 5 * bump(t, .33, .14);
      p.open = ease((t - .1) / .17) * (1 - .97 * bump(t, .88, .056));
      p.star = ease((t - .3) / .22) + .39 * bump(t, .57, .11);
      p.twist = 84 * ease((t - .33) / .49);
      p.gx -= 5.3 * bump(t, .31, .14);
      break;
    }
    case 'listen': {
      const wave = sin(t * 4);
      p.lean = 10 + 4 * bump(t, .34, .16) + 1.6 * breath;
      p.x = -3;
      p.y = -1 + 1.3 * breath;
      p.ring = -19 - 3 * wave;
      p.lag = 1.4 * wave;
      p.gx = 2.9;
      p.gy = -2 + .8 * wave;
      p.face = 1;
      p.sound = 1;
      p.surge = .72 + .36 * (.5 + .5 * sin(t * 12)) * (.6 + .4 * cos(t * 7));
      p.star = 0;
      p.tail = wave;
      p.open = 1 - .96 * bump(t, 1.38, .067);
      break;
    }
    case 'think': {
      const a = 2 * PI * t / 1.6 + .33;
      p.theta = a;
      p.spin = 1;
      p.star = 0;
      p.lean = -5 + 3 * cos(a - .6);
      p.ring = -6 + 4 * sin(a - .3);
      p.lag = 1.7 * sin(a);
      p.gx = 3.3 * cos(a);
      p.gy = 2.4 * sin(a);
      p.face = -4 + 4.5 * cos(a - .28);
      p.y = 1.8 * cos(a * 2);
      p.tail = sin(a - .4);
      break;
    }
    case 'complete': {
      const dip = bump(t, .18, .094), jump = bump(t, .48, .15), land = bump(t, .74, .076);
      p.y = 5 * dip - 12 * jump + 4 * land - 1.6 * bump(t, .9, .1);
      p.lean = -8 + 9 * dip - 10 * jump + 4 * land;
      p.stretch = 1 - .12 * dip + .095 * jump - .085 * land;
      p.ring = 13 * dip - 11 * bump(t, .57, .13) + 7 * bump(t, .83, .1);
      p.lag = 6 * jump - 4 * land;
      p.smile = 1;
      p.open = 0;
      p.sparks = ease((t - .24) / .16) * (1 - .65 * ease((t - .83) / .6));
      p.star = .73 + .21 * jump;
      p.twist = 90 * ease((t - .15) / .6);
      break;
    }
    case 'stop': {
      const wobble = exp(-t * 4.7) * sin(t * 18);
      p.x = 5 * bump(t, .17, .095) - 2 * bump(t, .33, .12);
      p.lean = -2 + 12 * wobble;
      p.ring = 31 * exp(-t * 3.8) * sin((t - .08) * 16);
      p.lag = 6 * wobble;
      p.y = 4 + 2 * wobble;
      p.gx = -2.65;
      p.gy = 2;
      p.face = -8;
      p.open = .89 - .86 * bump(t, .2, .078);
      p.star = 0;
      break;
    }
    case 'sleep':
      p.y = 9 + breath * .8;
      p.stretch = .89 + breath * .014;
      p.lean = 6;
      p.ring = -2;
      p.lag = 1;
      p.open = 0;
      p.star = .38;
      p.face = -4;
      break;
    case 'brand':
      p.gx = 2.65;
      p.gy = .8;
      p.open = ease(Math.abs(2 * t * 1000 / durations.brand - 1));
      break;
  }
  return p;
}

type Pose = ReturnType<typeof pose>;

const still = {
  wake: [-10, 0], listen: [12, -18], think: [-6, -8], complete: [-10, 0], stop: [-2, -2], sleep: [6, -2],
} as const;

export function sample(motion: XiaowaiMotion, ms: number, reduced = false, from?: Pose) {
  const t = reduced ? 1.25 : ms / 1000;
  const goal = pose(motion, t);
  if (motion === 'brand') return goal;
  if (reduced) {
    [goal.lean, goal.ring] = still[motion];
    goal.tail = goal.twist = goal.lag = 0;
    goal.surge = motion === 'listen' ? 1 : 0;
    goal.y = motion === 'sleep' ? 9 : motion === 'stop' ? 4 : 0;
    goal.stretch = motion === 'sleep' ? .89 : 1;
  } else if (from) {
    const f = ease(t / (motion === 'stop' ? .145 : .245));
    if (!goal.spin) goal.theta = from.theta + t * 1.4;
    else if (from.spin) goal.theta += 2 * PI * Math.round((from.theta - .33) / (2 * PI));
    if (f < 1) for (const key of Object.keys(goal) as (keyof Pose)[]) {
      goal[key] = from[key] + (goal[key] - from[key]) * f;
    }
  }
  return goal;
}
