// LongDrive — camera projection.
//
// World space: `lat` = metres left(−)/right(+) of the road centre,
// `d` = metres ahead(+)/behind(−) of the player's car centre.
// A single perspective factor p(d) = K / (K + d) drives everything:
// size, lane width and screen height all shrink smoothly towards the
// vanishing point above the screen, like the reference camera.

export function createView(cfg) {
  const v = {
    W: 1, H: 1,
    pxPerM: 1,      // lateral pixels per metre at the player's depth
    Yp: 0, Yh: 0,   // player screen y, vanishing point y
    K: cfg.depthK,
    dTop: 80,       // distance visible at the top edge
    dBottom: -10,   // distance visible at the bottom edge (behind the player)
    roadHalf: 0,    // metres from centre to edge line

    resize(W, H) {
      v.W = W;
      v.H = H;
      v.pxPerM = (cfg.laneScreen * W) / cfg.laneWidth;
      v.Yp = cfg.playerY * H;
      v.Yh = cfg.horizonY * H;
      v.dTop = v.dAt(0);
      v.dBottom = v.dAt(H);
      v.roadHalf = cfg.laneWidth * 1.5 + cfg.shoulder;
    },

    /** Perspective factor (1 at the player, <1 further away). */
    p(d) {
      return v.K / (v.K + d);
    },
    y(d) {
      return v.Yh + (v.Yp - v.Yh) * (v.K / (v.K + d));
    },
    x(lat, d) {
      return v.W * 0.5 + lat * v.pxPerM * (v.K / (v.K + d));
    },
    /** World distance shown at screen height y. */
    dAt(y) {
      const p = (y - v.Yh) / (v.Yp - v.Yh);
      return v.K / p - v.K;
    },
  };
  return v;
}
