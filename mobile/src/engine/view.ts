// LongDrive — camera projection. Port of js/game/view.js (same maths).
// World: `lat` = metres left(−)/right(+) of the road centre, `d` = metres
// ahead(+)/behind(−) of the player's car. p(d) = K / (K + d).

export interface ViewCfg {
  laneWidth: number; laneScreen: number; shoulder: number;
  playerY: number; horizonY: number; depthK: number;
}

export interface View {
  W: number; H: number; pxPerM: number; Yp: number; Yh: number; K: number;
  dTop: number; dBottom: number; roadHalf: number;
  resize(W: number, H: number): void;
  p(d: number): number;
  y(d: number): number;
  x(lat: number, d: number): number;
  dAt(y: number): number;
}

export function createView(cfg: ViewCfg): View {
  const v: View = {
    W: 1, H: 1, pxPerM: 1, Yp: 0, Yh: 0, K: cfg.depthK, dTop: 80, dBottom: -10, roadHalf: 0,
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
    p: (d) => v.K / (v.K + d),
    y: (d) => v.Yh + (v.Yp - v.Yh) * (v.K / (v.K + d)),
    x: (lat, d) => v.W * 0.5 + lat * v.pxPerM * (v.K / (v.K + d)),
    dAt(y) {
      const p = (y - v.Yh) / (v.Yp - v.Yh);
      return v.K / p - v.K;
    },
  };
  return v;
}
