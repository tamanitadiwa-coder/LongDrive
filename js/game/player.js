// LongDrive — the player's car: lane position and lane-change motion.
//
// One swipe = one lane. A change takes CONFIG.player.laneChangeSec with
// an ease-in-out curve; a buffered swipe starts once the current change
// is mostly done, so quick double swipes feel fluid but stay readable.
// Steering into the road edge gives a small "bump" instead of moving.

const smooth = (t) => t * t * (3 - 2 * t);

export function createPlayer(pcfg, laneWidth) {
  const p = {
    lane: 1,
    lat: 0, prevLat: 0,
    fromLat: 0, toLat: 0, t: 1,
    tilt: 0, prevTilt: 0,
    bump: 0, bumpDir: 0,
    lastLatency: 0,
    laneChangeSec: pcfg.laneChangeSec, // per car (garage); the default is the coupe's
    onSteer: null,     // (dir, moved) → sound feedback; set by the game

    reset() {
      p.lane = 1;
      p.lat = p.prevLat = p.fromLat = p.toLat = 0;
      p.t = 1;
      p.tilt = p.prevTilt = 0;
      p.bump = 0;
    },

    /** Start a one-lane change (dir −1 left, +1 right), or bump at the road edge. */
    steer(dir) {
      const next = p.lane + dir;
      if (next < 0 || next > 2) {
        p.bump = 1; // edge of the road: small nudge, no movement
        p.bumpDir = dir;
      } else {
        p.lane = next;
        p.fromLat = p.lat;
        p.toLat = (next - 1) * laneWidth;
        p.t = 0;
      }
      if (p.onSteer) p.onSteer(dir, next >= 0 && next <= 2);
    },

    /** @param lanes input lane buffer ({ take() }) or null to ignore input */
    update(dt, lanes) {
      p.prevLat = p.lat;
      p.prevTilt = p.tilt;

      if (lanes && p.t >= pcfg.acceptNextAt) {
        const intent = lanes.take();
        if (intent) {
          p.lastLatency = performance.now() - intent.recv;
          p.steer(intent.dir === 'left' ? -1 : 1);
        }
      }

      if (p.t < 1) p.t = Math.min(1, p.t + dt / p.laneChangeSec);
      let offset = 0;
      if (p.bump > 0) {
        p.bump = Math.max(0, p.bump - dt / 0.22);
        offset = p.bumpDir * Math.sin(p.bump * Math.PI) * 0.35;
      }
      p.lat = p.fromLat + (p.toLat - p.fromLat) * smooth(p.t) + offset;

      // Body tilt follows lateral velocity, smoothed.
      const vel = (p.lat - p.prevLat) / dt;
      const target = Math.max(-0.12, Math.min(0.12, vel * 0.0034));
      p.tilt += (target - p.tilt) * Math.min(1, dt * 18);
    },
  };
  return p;
}
