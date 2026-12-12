// LongDrive — the player's car: lane position and lane-change motion.
// Port of js/game/player.js (same easing, buffer acceptance, edge bump
// and body tilt). One swipe = one lane.

export interface LaneIntent { dir: 'left' | 'right'; recv: number }
export interface LaneSource { take(): LaneIntent | null }
export interface PlayerCfg { laneChangeSec: number; acceptNextAt: number }

const smooth = (t: number) => t * t * (3 - 2 * t);
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export interface Player {
  lane: number; lat: number; prevLat: number; fromLat: number; toLat: number; t: number;
  tilt: number; prevTilt: number; bump: number; bumpDir: number; lastLatency: number;
  laneChangeSec: number;
  onSteer: ((dir: number, moved: boolean) => void) | null;
  reset(): void;
  steer(dir: number): void;
  update(dt: number, lanes: LaneSource | null): void;
}

export function createPlayer(pcfg: PlayerCfg, laneWidth: number): Player {
  const p: Player = {
    lane: 1, lat: 0, prevLat: 0, fromLat: 0, toLat: 0, t: 1,
    tilt: 0, prevTilt: 0, bump: 0, bumpDir: 0, lastLatency: 0,
    laneChangeSec: pcfg.laneChangeSec,
    onSteer: null,
    reset() {
      p.lane = 1;
      p.lat = p.prevLat = p.fromLat = p.toLat = 0;
      p.t = 1;
      p.tilt = p.prevTilt = 0;
      p.bump = 0;
    },
    steer(dir) {
      const next = p.lane + dir;
      if (next < 0 || next > 2) {
        p.bump = 1;
        p.bumpDir = dir;
      } else {
        p.lane = next;
        p.fromLat = p.lat;
        p.toLat = (next - 1) * laneWidth;
        p.t = 0;
      }
      if (p.onSteer) p.onSteer(dir, next >= 0 && next <= 2);
    },
    update(dt, lanes) {
      p.prevLat = p.lat;
      p.prevTilt = p.tilt;
      if (lanes && p.t >= pcfg.acceptNextAt) {
        const intent = lanes.take();
        if (intent) {
          p.lastLatency = now() - intent.recv;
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
      const vel = (p.lat - p.prevLat) / dt;
      const target = Math.max(-0.12, Math.min(0.12, vel * 0.0034));
      p.tilt += (target - p.tilt) * Math.min(1, dt * 18);
    },
  };
  return p;
}
