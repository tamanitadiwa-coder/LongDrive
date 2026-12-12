// LongDrive — driving foundation used by the Phase 2A screens: the speed
// curve, distance and lane steering exactly as in js/game/game.js
// (speedAt, metres = speed × dt, player.update with the lane buffer).
// Traffic, collisions, near misses, scoring and Ghost are ported next
// (Phase 2B/2C) on top of this, from the same source.
import { CONFIG } from './config.generated.ts';
import { createPlayer, type LaneSource, type Player } from './player.ts';
import type { DriveFrame } from '../render/scene.ts';

const P = CONFIG.player;
export const speedAt = (t: number) => P.startSpeed + (P.maxSpeed - P.startSpeed) * (1 - Math.exp(-t / P.rampSec));

export interface Drive {
  mode: 'attract' | 'run';
  time: number; runTime: number; speed: number; dist: number; prevDist: number;
  player: Player;
  carLength: number;
  step(dt: number): void;
  frame(alpha: number, out: DriveFrame): void;
}

export function createDrive(mode: 'attract' | 'run', lanes: LaneSource | null, car: { laneChangeSec: number; l: number }): Drive {
  const player = createPlayer({ laneChangeSec: car.laneChangeSec, acceptNextAt: P.acceptNextAt }, CONFIG.view.laneWidth);
  const d: Drive = {
    mode, time: 0, runTime: 0,
    speed: mode === 'run' ? speedAt(0) : P.attractSpeed,
    dist: 0, prevDist: 0, player, carLength: car.l,
    step(dt) {
      d.prevDist = d.dist;
      d.time += dt;
      if (d.mode === 'run') {
        d.runTime += dt;
        d.speed = speedAt(d.runTime);
      }
      d.dist += d.speed * dt;
      player.update(dt, d.mode === 'run' ? lanes : null);
    },
    frame(alpha, out) {
      out.dist = d.prevDist + (d.dist - d.prevDist) * alpha;
      out.lat = player.prevLat + (player.lat - player.prevLat) * alpha;
      out.tilt = player.prevTilt + (player.tilt - player.prevTilt) * alpha;
      out.speed = d.speed;
      out.time = d.time;
      out.mode = d.mode;
      out.carLength = d.carLength;
    },
  };
  return d;
}
