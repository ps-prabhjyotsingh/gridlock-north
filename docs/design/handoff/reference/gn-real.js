/* eslint-disable -- design stand-in renderer from Claude Design, kept as a reference; not production code. */
/* Gridlock North — real-map renderer. Draws an OpenStreetMap GeoJSON export (data/streetsville.json)
   in the approved map style, using the rules in gn-map.js.
   <gn-real variant="r4|r4n" w h cfg="cx=690;cy=711;scale=2.4;phase=ns;traffic=1;emotes=4;labels=1;pins=..."> */
(function () {
  'use strict';
  if (customElements.get('gn-real')) return;
  const SRC = document.currentScript ? document.currentScript.src : location.href;
  const BASE = new URL('.', SRC).href;
  function needGN() {
    return new Promise((res) => {
      if (window.GN && window.GN.lib) return res();
      if (!document.querySelector('script[data-gn-map]') && !customElements.get('gn-map')) {
        const s = document.createElement('script');
        s.src = BASE + 'gn-map.js';
        s.dataset.gnMap = '1';
        document.head.appendChild(s);
      }
      const t = () => (window.GN && window.GN.lib ? res() : setTimeout(t, 30));
      t();
    });
  }
  let DATA = null;
  const loadData = () =>
    DATA ||
    (DATA = fetch(BASE + 'data/streetsville.json')
      .then((r) => r.json())
      .then(model));

  const LWc = { local: 3, collector: 3.3, arterial: 3.5 },
    NLd = { local: 1, collector: 1, arterial: 2 },
    RK = { local: 0, collector: 1, arterial: 2 };
  const SPD = { local: 40, collector: 50, arterial: 60 };
  const ABBR = [
    [/ Street\b/, ' St'],
    [/ Road\b/, ' Rd'],
    [/ Avenue\b/, ' Ave'],
    [/ Drive\b/, ' Dr'],
    [/ Boulevard\b/, ' Blvd'],
    [/ Crescent\b/, ' Cres'],
    [/ Court\b/, ' Ct'],
    [/ Lane\b/, ' Ln'],
    [/ Place\b/, ' Pl'],
    [/ South$/, ' S'],
    [/ West$/, ' W'],
    [/ East$/, ' E'],
    [/ North$/, ' N'],
  ];
  const short = (n) => {
    let s = n || '';
    for (const [a, b] of ABBR) s = s.replace(a, b);
    return s;
  };
  const nrm = (v) => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  function area(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i],
        q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a / 2);
  }
  function centroid(pts) {
    let x = 0,
      y = 0;
    for (const p of pts) {
      x += p[0];
      y += p[1];
    }
    return [x / pts.length, y / pts.length];
  }
  function bboxOf(pts) {
    let x0 = 1e9,
      y0 = 1e9,
      x1 = -1e9,
      y1 = -1e9;
    for (const [x, y] of pts) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }
  function pip(p, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i],
        b = pts[j];
      if (
        a[1] > p[1] !== b[1] > p[1] &&
        p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        c = !c;
    }
    return c;
  }
  function hull(pts) {
    const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (P.length < 3) return P;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [],
      up = [];
    for (const p of P) {
      while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
      lo.push(p);
    }
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i];
      while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
      up.push(p);
    }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function obb(pts) {
    const H = hull(pts);
    let best = null;
    for (let i = 0; i < H.length; i++) {
      const u = nrm(sub(H[(i + 1) % H.length], H[i])),
        v = [-u[1], u[0]];
      let a0 = 1e9,
        a1 = -1e9,
        b0 = 1e9,
        b1 = -1e9;
      for (const p of H) {
        const a = dot(p, u),
          b = dot(p, v);
        a0 = Math.min(a0, a);
        a1 = Math.max(a1, a);
        b0 = Math.min(b0, b);
        b1 = Math.max(b1, b);
      }
      const A = (a1 - a0) * (b1 - b0);
      if (!best || A < best.A)
        best = {
          A,
          u,
          v,
          L: a1 - a0,
          D: b1 - b0,
          c: [
            (u[0] * (a0 + a1)) / 2 + (v[0] * (b0 + b1)) / 2,
            (u[1] * (a0 + a1)) / 2 + (v[1] * (b0 + b1)) / 2,
          ],
        };
    }
    if (best.L < best.D) {
      const t = best.u;
      best.u = best.v;
      best.v = [-t[0], -t[1]];
      const l = best.L;
      best.L = best.D;
      best.D = l;
    }
    if (best.v[1] < 0 || (best.v[1] === 0 && best.v[0] < 0)) best.v = [-best.v[0], -best.v[1]];
    return best;
  }
  function clipHalf(pts, c, v) {
    // keep side where v·(p-c) >= 0
    const out = [],
      g = (p) => dot(sub(p, c), v);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length],
        ga = g(a),
        gb = g(b);
      if (ga >= 0) out.push(a);
      if (ga >= 0 !== gb >= 0) {
        const t = ga / (ga - gb);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    return out;
  }
  function grid(cell) {
    const m = new Map();
    return {
      add(b, item) {
        for (let x = Math.floor(b[0] / cell); x <= Math.floor(b[2] / cell); x++)
          for (let y = Math.floor(b[1] / cell); y <= Math.floor(b[3] / cell); y++) {
            const k = x + ',' + y;
            if (!m.has(k)) m.set(k, []);
            m.get(k).push(item);
          }
      },
      near(p, r) {
        const out = new Set();
        for (let x = Math.floor((p[0] - r) / cell); x <= Math.floor((p[0] + r) / cell); x++)
          for (let y = Math.floor((p[1] - r) / cell); y <= Math.floor((p[1] + r) / cell); y++) {
            const a = m.get(x + ',' + y);
            if (a) for (const i of a) out.add(i);
          }
        return out;
      },
    };
  }
  function segD(p, a, b) {
    const vx = b[0] - a[0],
      vy = b[1] - a[1],
      L2 = vx * vx + vy * vy || 1;
    let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2;
    t = Math.max(0, Math.min(1, t));
    return { d: Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy), t };
  }

  // ---------- model ----------
  function model(j) {
    const X = (lon) => (lon + 79.7215) * 80640.1,
      Y = (lat) => (43.5875 - lat) * 111132;
    const PT = (c) => [X(c[0]), Y(c[1])];
    const M = {
      roads: [],
      service: [],
      paths: [],
      rail: [],
      waterL: [],
      water: [],
      green: [],
      parking: [],
      blds: [],
      signals: [],
      stops: [],
      cross: [],
      W: 1403,
      H: 1411,
      notes: j.notes,
      attribution: j.attribution,
    };
    const rings = (g) =>
      (g.type === 'Polygon'
        ? [g.coordinates[0]]
        : g.type === 'MultiPolygon'
          ? g.coordinates.map((p) => p[0])
          : []
      ).map((r) => {
        const pts = r.map(PT);
        if (pts.length > 1) pts.pop();
        return pts;
      });
    for (const ft of j.features) {
      const p = ft.properties,
        g = ft.geometry,
        k = p.kind;
      if (g.type === 'Point') {
        const q = PT(g.coordinates);
        if (k === 'signal') M.signals.push({ p: q });
        else if (k === 'stop') M.stops.push({ p: q, dir: p.direction, all: p.stop });
        else if (k === 'crossing') M.cross.push({ p: q, t: p.crossing || 'unmarked' });
        continue;
      }
      if (g.type === 'LineString') {
        const pts = g.coordinates.map(PT);
        if (k === 'road') {
          const cls = p.gameClass || 'local',
            lw = LWc[cls];
          let n = Number(p.lanes) || NLd[cls] * 2,
            fw = Number(p['lanes:forward']) || 0,
            bw = Number(p['lanes:backward']) || 0,
            centre = false;
          if (!fw && !bw) {
            if (n % 2) {
              centre = true;
              fw = bw = (n - 1) / 2;
            } else fw = bw = n / 2;
          } else if (!fw) fw = n - bw;
          else if (!bw) bw = n - fw;
          n = fw + bw + (centre ? 1 : 0);
          M.roads.push({
            id: ft.id,
            pts,
            cls,
            lw,
            n,
            fw,
            bw,
            centre,
            hw: (n * lw) / 2,
            name: p.name || '',
            short: short(p.name),
            turnF: p['turn:lanes:forward'] ? p['turn:lanes:forward'].split('|') : null,
            turnB: p['turn:lanes:backward'] ? p['turn:lanes:backward'].split('|') : null,
            speed: Number(p.maxspeed) || SPD[cls],
            speedTagged: !!p.maxspeed,
            lanesTagged: !!p.lanes,
            bridge: !!p.bridge,
            living: p.highway === 'living_street',
          });
        } else if (k === 'service') M.service.push({ pts, t: p.service || 'service' });
        else if (k === 'path') M.paths.push({ pts, t: p.highway });
        else if (k === 'rail') M.rail.push({ pts });
        else if (k === 'waterway') M.waterL.push({ pts, river: p.waterway === 'river' });
        continue;
      }
      for (const pts of rings(g)) {
        if (pts.length < 3) continue;
        const bb = bboxOf(pts);
        if (p.building)
          M.blds.push({
            pts,
            bb,
            t: p.building,
            lv: Number(p['building:levels']) || 0,
            name: p.name,
            shop: p.shop || p.amenity,
            roof: p['roof:shape'],
          });
        else if (k === 'water') M.water.push({ pts, bb });
        else if (k === 'parking') M.parking.push({ pts, bb, t: p.parking });
        else if (k === 'landuse') (M.landuse || (M.landuse = [])).push({ pts, bb, t: p.landuse });
        else if (k === 'park' || k === 'green')
          M.green.push({ pts, bb, t: p.natural || p.leisure || p.landuse || k, name: p.name });
      }
    }
    const key = (p) => Math.round(p[0] * 2) + ',' + Math.round(p[1] * 2);
    // untagged lanes inherit from a same-name neighbour (class defaults would make two Queen St S pieces 4 lanes)
    M.inherited = [];
    for (let pass = 0; pass < 4; pass++) {
      const E = new Map();
      for (const r of M.roads)
        for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) {
          const k = key(p);
          if (!E.has(k)) E.set(k, []);
          E.get(k).push(r);
        }
      for (const r of M.roads) {
        if (r.lanesTagged || !r.name) continue;
        const nb = [r.pts[0], r.pts[r.pts.length - 1]]
          .flatMap((p) => E.get(key(p)) || [])
          .find((x) => x !== r && x.name === r.name && x.lanesTagged);
        if (nb) {
          const thru = nb.turnF || nb.turnB || (nb.n % 2 && !nb.centre);
          const fw = thru ? Math.min(nb.fw, nb.bw) : nb.fw,
            bw = thru ? fw : nb.bw;
          Object.assign(r, {
            n: fw + bw + (nb.centre ? 1 : 0),
            fw,
            bw,
            centre: nb.centre,
            lanesTagged: true,
            inheritedFrom: nb.id,
          });
          r.hw = (r.n * r.lw) / 2;
          M.inherited.push(r.name + ' → ' + r.n + ' lanes');
        }
      }
    }
    // stitch ways split mid-street (same name and lane layout) into one chain
    const sig0 = M.signals.map((s) => s.p),
      nearSig = (p) => sig0.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3);
    const same = (a, b) =>
      a.name &&
      a.name === b.name &&
      a.cls === b.cls &&
      a.n === b.n &&
      a.centre === b.centre &&
      !a.turnF &&
      !a.turnB &&
      !b.turnF &&
      !b.turnB;
    const rev = (r) => {
      r.pts.reverse();
      [r.fw, r.bw] = [r.bw, r.fw];
      [r.turnF, r.turnB] = [r.turnB, r.turnF];
    };
    for (let changed = true; changed;) {
      changed = false;
      const E = new Map();
      for (const r of M.roads)
        [0, 1].forEach((e) => {
          const k = key(e ? r.pts[r.pts.length - 1] : r.pts[0]);
          if (!E.has(k)) E.set(k, []);
          E.get(k).push({ r, e });
        });
      for (const [k, list] of E) {
        if (list.length !== 2 || list[0].r === list[1].r) continue;
        let [A, B] = list;
        if (!same(A.r, B.r) || nearSig(A.e ? A.r.pts[A.r.pts.length - 1] : A.r.pts[0])) continue;
        const a = A.r,
          b = B.r;
        if (A.e === 0) rev(a);
        if (B.e === 1) rev(b);
        if (a.fw !== b.fw) {
          if (A.e === 0) rev(a);
          if (B.e === 1) rev(b);
          continue;
        }
        a.pts = a.pts.concat(b.pts.slice(1));
        a.bridge = a.bridge || b.bridge;
        a.speed = Math.min(a.speed, b.speed);
        M.roads.splice(M.roads.indexOf(b), 1);
        changed = true;
        break;
      }
    }
    for (const r of M.roads) {
      r.len = GN.lib.plLen(r.pts);
      r.bb = bboxOf(r.pts);
    }
    // nodes and junctions
    const N = new Map();
    for (const r of M.roads)
      r.pts.forEach((p, i) => {
        const k = key(p);
        if (!N.has(k)) N.set(k, { p, at: [] });
        N.get(k).at.push({ r, i });
      });
    M.nodes = [...N.values()].filter(
      (n) => n.at.length >= 2 || n.at.some((a) => a.i > 0 && a.i < a.r.pts.length - 1 && false),
    );
    for (const n of M.nodes) n.mHw = Math.max(...n.at.map((a) => a.r.hw));
    const NG = grid(30);
    for (const n of M.nodes) NG.add([n.p[0], n.p[1], n.p[0], n.p[1]], n);
    M.NG = NG;
    for (const r of M.roads) {
      const n0 = M.nodes.find((n) => key(n.p) === key(r.pts[0])),
        n1 = M.nodes.find((n) => key(n.p) === key(r.pts[r.pts.length - 1]));
      const oth = (n) =>
        n
          ? Math.max(
              0,
              ...n.at
                .filter((a) => a.r !== r && (a.r.name !== r.name || !r.name))
                .map((a) => a.r.hw),
            )
          : 0;
      const o0 = oth(n0),
        o1 = oth(n1);
      r.n0 = o0 > 0 ? n0 : null;
      r.n1 = o1 > 0 ? n1 : null;
      r.t0 = o0 ? o0 + 1 : 0;
      r.t1 = o1 ? o1 + 1 : 0;
      const narrower = (n) => {
        if (!n) return 0;
        const nb = n.at.filter((a) => a.r !== r && a.r.name === r.name && a.r.hw < r.hw - 0.1);
        return nb.length ? Math.max(...nb.map((a) => a.r.hw)) : 0;
      };
      r.tap0 = o0 ? 0 : narrower(n0);
      r.tap1 = o1 ? 0 : narrower(n1);
    }
    // road segment grid
    const RG = grid(30);
    for (const r of M.roads)
      for (let i = 1; i < r.pts.length; i++)
        RG.add(bboxOf([r.pts[i - 1], r.pts[i]]), { r, a: r.pts[i - 1], b: r.pts[i], i });
    M.RG = RG;
    M.nearRoad = (p, rad, filter) => {
      let best = null;
      for (const sg of RG.near(p, rad)) {
        if (filter && !filter(sg.r)) continue;
        const q = segD(p, sg.a, sg.b);
        if (q.d <= rad && (!best || q.d < best.d))
          best = { d: q.d, r: sg.r, i: sg.i, t: q.t, a: sg.a, b: sg.b };
      }
      return best;
    };
    const SG = grid(30);
    for (const sv of M.service)
      for (let i = 1; i < sv.pts.length; i++)
        SG.add(bboxOf([sv.pts[i - 1], sv.pts[i]]), { a: sv.pts[i - 1], b: sv.pts[i] });
    M.nearService = (p, rad) => {
      for (const sg of SG.near(p, rad)) if (segD(p, sg.a, sg.b).d < rad) return true;
      return false;
    };
    const PG = grid(40);
    for (const pk of M.parking) PG.add(pk.bb, pk);
    M.inParking = (p) => {
      for (const pk of PG.near(p, 0))
        if (
          p[0] >= pk.bb[0] &&
          p[0] <= pk.bb[2] &&
          p[1] >= pk.bb[1] &&
          p[1] <= pk.bb[3] &&
          pip(p, pk.pts)
        )
          return true;
      return false;
    };
    // buildings
    const BG = grid(25);
    const queen = (r) => /^Queen Street/.test(r.name);
    const LG = grid(60);
    for (const a of M.landuse || []) LG.add(a.bb, a);
    const luAt = (p) => {
      for (const a of LG.near(p, 0))
        if (
          p[0] >= a.bb[0] &&
          p[0] <= a.bb[2] &&
          p[1] >= a.bb[1] &&
          p[1] <= a.bb[3] &&
          pip(p, a.pts)
        )
          return a.t;
      return null;
    };
    M.classSrc = { tag: 0, landuse: 0, fallback: 0 };
    let k = 0;
    for (const b of M.blds) {
      b.A = area(b.pts);
      b.o = obb(b.pts);
      b.c = centroid(b.pts);
      b.k = k++ * 7 + 3;
      const nq = M.nearRoad(b.c, 45, queen);
      b.nearQueen = nq ? nq.d : 1e9;
      const t = b.t,
        lu = t === 'yes' ? luAt(b.c) : null;
      b.lu = lu;
      if (t === 'yes' && lu && !['construction', 'brownfield'].includes(lu)) {
        M.classSrc.landuse++;
        b.kind =
          lu === 'residential'
            ? b.A < 350
              ? 'house'
              : 'apt'
            : lu === 'retail' || lu === 'commercial' || lu === 'railway'
              ? 'shop'
              : lu === 'industrial'
                ? 'ind'
                : lu === 'religious'
                  ? b.A > 300
                    ? 'church'
                    : 'house'
                  : 'shop';
      } else if (t === 'yes') {
        M.classSrc.fallback++;
        b.kind = b.A < 260 && b.nearQueen > 30 ? 'house' : 'shop';
      } else if (
        [
          'house',
          'detached',
          'semidetached_house',
          'garage',
          'shed',
          'roof',
          'service',
          'bungalow',
        ].includes(t) ||
        (t === 'terrace' && b.A < 900) ||
        (t === 'residential' && b.A < 350)
      )
        b.kind = 'house';
      else if (t === 'apartments' || t === 'residential') b.kind = 'apt';
      else if (t === 'school') b.kind = 'school';
      else if (t === 'church') b.kind = 'church';
      else if (t === 'industrial' || t === 'sports_centre') b.kind = 'ind';
      else b.kind = 'shop';
      if (t !== 'yes') M.classSrc.tag++;
      b.sim =
        b.kind === 'house' || b.kind === 'apt'
          ? t === 'garage' || t === 'shed'
            ? 'none'
            : 'homes'
          : 'jobs';
      b.hf =
        b.kind === 'house'
          ? t === 'garage' || t === 'shed'
            ? 0.6
            : 1
          : b.kind === 'apt'
            ? b.lv
              ? Math.min(4, b.lv * 0.9)
              : 3
            : b.kind === 'shop'
              ? b.lv >= 3
                ? 3.4
                : b.lv === 2
                  ? 2.4
                  : 1.3
              : b.kind === 'church'
                ? 2.6
                : 1.6;
      BG.add(b.bb, b);
    }
    M.BG = BG;
    M.inBuilding = (p, pad) => {
      for (const b of BG.near(p, pad || 0))
        if (
          p[0] >= b.bb[0] - (pad || 0) &&
          p[0] <= b.bb[2] + (pad || 0) &&
          p[1] >= b.bb[1] - (pad || 0) &&
          p[1] <= b.bb[3] + (pad || 0) &&
          (pad ? true : pip(p, b.pts))
        )
          return true;
      return false;
    };
    // signals: legs
    const SV = M.service.map((sv) => ({
      pts: sv.pts,
      svc: sv.t,
      isService: true,
      name: '',
      cls: 'local',
      lw: 2.1,
      hw: 2.1,
      n: 2,
      fw: 1,
      bw: 1,
      len: GN.lib.plLen(sv.pts),
    }));
    for (const sg of M.signals) {
      const at = [];
      for (const r of M.roads)
        r.pts.forEach((p, i) => {
          if (Math.hypot(p[0] - sg.p[0], p[1] - sg.p[1]) < 3) at.push({ r, i });
        });
      const svAt = [];
      for (const r of SV)
        r.pts.forEach((p, i) => {
          if (Math.hypot(p[0] - sg.p[0], p[1] - sg.p[1]) < 3) svAt.push({ r, i });
        });
      sg.names = [...new Set(at.map((a) => a.r.name))];
      const hasXing = M.cross.some(
        (c) => c.t === 'traffic_signals' && Math.hypot(c.p[0] - sg.p[0], c.p[1] - sg.p[1]) < 25,
      );
      sg.kind =
        svAt.length && sg.names.length === 1
          ? 'lot'
          : sg.names.length === 1 && hasXing
            ? 'walk'
            : sg.names.length === 1
              ? 'unknown'
              : 'junction';
      sg.legs = legsAt(sg.p, at.concat(svAt));
    }
    M.signalKinds = M.signals.reduce((o, s) => ((o[s.kind] = (o[s.kind] || 0) + 1), o), {});
    M.hot = M.signals.find(
      (s) => s.names.includes('Queen Street South') && s.names.includes('Main Street'),
    );
    // distance (m) from each way's travel end to the Queen & Main stop line, following the same street upstream
    if (M.hot) {
      const E = new Map();
      for (const r of M.roads)
        [0, 1].forEach((e) => {
          const k = key(e ? r.pts[r.pts.length - 1] : r.pts[0]);
          if (!E.has(k)) E.set(k, []);
          E.get(k).push({ r, e });
        });
      for (const st of E.get(key(M.hot.p)) || []) {
        let r = st.r,
          e = st.e,
          dist = 0,
          guard = 0;
        while (r && dist < 200 && guard++ < 12) {
          r.hd = r.hd || {};
          r.hd[e === 1 ? 'f' : 'b'] = dist;
          dist += GN.lib.plLen(r.pts);
          const far = e === 1 ? r.pts[0] : r.pts[r.pts.length - 1];
          const nx = (E.get(key(far)) || []).find((x) => x.r !== r && x.r.name === r.name);
          if (!nx) break;
          r = nx.r;
          e = nx.e;
        }
      }
    }
    // stops: snap to the next junction along the street, in the direction of travel
    const NK = new Map(M.nodes.map((n) => [key(n.p), n]));
    M.stopSnap = { node: 0, approach: 0, fallback: 0 };
    for (const st of M.stops) {
      const nr = M.nearRoad(st.p, 10);
      if (!nr) continue;
      const node = M.nodes.find((n) => Math.hypot(n.p[0] - st.p[0], n.p[1] - st.p[1]) < 3);
      if (node && (st.all === 'all' || !st.dir || st.all === 'minor')) {
        M.stopSnap.node++;
        st.legs = legsAt(node.p, node.at);
        if (st.all === 'minor') {
          const top = Math.max(...st.legs.map((l) => RK[l.r.cls]));
          st.legs = st.legs.filter(
            (l) => RK[l.r.cls] < top || st.legs.every((x) => RK[x.r.cls] === top),
          );
        }
        continue;
      }
      const r = nr.r,
        u = nrm(sub(nr.b, nr.a));
      let fwd = st.dir === 'forward' ? true : st.dir === 'backward' ? false : null;
      if (fwd === null) {
        const sAt = GN.lib.projS(r.pts, st.p);
        fwd = sAt > r.len / 2;
      }
      const t = fwd ? u : [-u[0], -u[1]];
      let jn = null;
      if (fwd) {
        for (let i = nr.i; i < r.pts.length; i++) {
          const n = NK.get(key(r.pts[i]));
          if (n && Math.hypot(n.p[0] - st.p[0], n.p[1] - st.p[1]) > 0.5) {
            jn = n;
            break;
          }
        }
      } else {
        for (let i = nr.i - 1; i >= 0; i--) {
          const n = NK.get(key(r.pts[i]));
          if (n && Math.hypot(n.p[0] - st.p[0], n.p[1] - st.p[1]) > 0.5) {
            jn = n;
            break;
          }
        }
      }
      const back = [-t[0], -t[1]];
      const leg =
        jn && Math.hypot(jn.p[0] - st.p[0], jn.p[1] - st.p[1]) < 150
          ? legsAt(jn.p, jn.at).find((l) => l.r === r && dot(l.u, back) > 0.3)
          : null;
      if (leg) {
        M.stopSnap.approach++;
        st.legs = [leg];
        st.snapP = jn.p;
      } else {
        M.stopSnap.fallback++;
        st.legs = [{ r, p: st.p, t, nIn: fwd ? r.fw : r.bw, at: 0 }];
      }
    }
    // street-tree candidates and garden trees are made per view
    M.names = {};
    M.levelX = [];
    const IX = (a, b, c, e) => {
      const r = sub(b, a),
        q = sub(e, c),
        den = r[0] * q[1] - r[1] * q[0];
      if (!den) return null;
      const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den,
        u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
    };
    for (const rl of M.rail)
      for (let i = 1; i < rl.pts.length; i++)
        for (const r of M.roads) {
          if (r.bridge) continue;
          for (let j = 1; j < r.pts.length; j++) {
            const p = IX(rl.pts[i - 1], rl.pts[i], r.pts[j - 1], r.pts[j]);
            if (p && !M.levelX.some((x) => Math.hypot(x.p[0] - p[0], x.p[1] - p[1]) < 2))
              M.levelX.push({ p, u: nrm(sub(rl.pts[i], rl.pts[i - 1])), r });
          }
        }
    for (const r of M.roads)
      if (r.name) {
        if (!M.names[r.name] || M.names[r.name].len < r.len) M.names[r.name] = r;
      }
    return M;
    function legsAt(p, at) {
      const legs = [];
      for (const { r, i } of at) {
        const others = at.filter((a) => a.r.name !== r.name || !r.name);
        const oHw = others.length ? Math.max(...others.map((a) => a.r.hw)) : 0;
        for (const dir of [1, -1]) {
          const j2 = i + dir;
          if (j2 < 0 || j2 >= r.pts.length) continue;
          let q = r.pts[j2],
            acc = Math.hypot(q[0] - p[0], q[1] - p[1]),
            jj = j2;
          while (acc < 8 && jj + dir >= 0 && jj + dir < r.pts.length) {
            jj += dir;
            q = r.pts[jj];
            acc = Math.hypot(q[0] - p[0], q[1] - p[1]);
          }
          const u = nrm(sub(q, p)); // away from node
          const legFwd = dir === 1; // leg runs along the way's forward direction
          legs.push({
            r,
            u,
            t: [-u[0], -u[1]],
            nIn: legFwd ? r.bw : r.fw,
            turn: legFwd ? r.turnB : r.turnF,
            oHw,
            node: p,
            at: oHw + (others.length ? 4.5 : 3),
          });
        }
      }
      return legs;
    }
  }

  // ---------- render ----------
  function kv(str) {
    const o = {};
    if (!str) return o;
    for (const part of String(str).split(';')) {
      const i = part.indexOf('=');
      if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return o;
  }
  function render(M, attrs) {
    const L = GN.lib,
      f = L.f;
    const S = Object.assign({}, attrs, kv(attrs.cfg));
    const P = Object.assign({}, GN.PAL[S.variant || 'r4']);
    const W = Number(S.w || 390),
      H = Number(S.h || 844),
      s = Number(S.scale || 2.4);
    const hot = M.hot ? M.hot.p : [690, 711];
    const cx = Number(S.cx || hot[0]),
      cy = Number(S.cy || hot[1]);
    const vw = W / s,
      vh = H / s,
      V = { x0: cx - vw / 2, y0: cy - vh / 2, x1: cx + vw / 2, y1: cy + vh / 2 };
    const far = s < 1.2,
      mid = s >= 1.2 && s < 1.6;
    const inV = (bb, pad) =>
      !(bb[2] < V.x0 - pad || bb[0] > V.x1 + pad || bb[3] < V.y0 - pad || bb[1] > V.y1 + pad);
    const pin = (p, pad) =>
      p[0] > V.x0 - pad && p[0] < V.x1 + pad && p[1] > V.y0 - pad && p[1] < V.y1 + pad;
    const d = (pts, close) =>
      'M' + pts.map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + (close ? 'Z' : '');
    const o = [];
    L.setView(V);
    o.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(V.x0)} ${f(V.y0)} ${f(vw)} ${f(vh)}" width="${W}" height="${H}" font-family='${P.font}' style="display:block;background:${P.bg}">`,
    );
    o.push(`<rect x="0" y="0" width="${M.W}" height="${M.H}" fill="${P.lot.residential}"/>`);
    // green, water, parking
    for (const g of M.green) {
      if (!inV(g.bb, 10)) continue;
      const wood = g.t === 'wood' || g.t === 'scrub';
      const fill = wood
        ? P.wood
        : g.t === 'pitch'
          ? P.field
          : g.t === 'playground'
            ? P.plaza
            : P.lot.park;
      o.push(`<path d="${d(g.pts, 1)}" fill="${fill}"/>`);
      if (g.t === 'pitch' && !far)
        o.push(
          `<path d="${d(g.pts, 1)}" fill="none" stroke="${P.fieldLine}" stroke-width="0.5" transform="translate(0 0)"/>`,
        );
    }
    for (const w of M.water)
      if (inV(w.bb, 10))
        o.push(
          `<path d="${d(w.pts, 1)}" fill="${P.water}" stroke="${P.waterEdge}" stroke-width="${f(Math.max(0.6, 1 / s))}"/>`,
        );
    for (const w of M.waterL)
      if (!w.river && inV(bboxOf(w.pts), 10))
        o.push(
          `<path d="${d(w.pts)}" fill="none" stroke="${P.water}" stroke-width="${f(Math.max(3, 2 / s))}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
    for (const pk of M.parking)
      if (inV(pk.bb, 10)) o.push(`<path d="${d(pk.pts, 1)}" fill="${P.rear}"/>`);
    for (const sv of M.service)
      if (inV(bboxOf(sv.pts), 10))
        o.push(
          `<path d="${d(sv.pts)}" fill="none" stroke="${P.rear}" stroke-width="${f(Math.max(sv.t === 'parking_aisle' ? 6 : 4.2, far ? 1.2 / s : 0))}" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
    // stalls + parked cars along lot aisles
    const trees = [];
    if (!far)
      for (const sv of M.service) {
        if (sv.t !== 'parking_aisle' || !inV(bboxOf(sv.pts), 12)) continue;
        const len = L.plLen(sv.pts);
        for (let a = 3; a < len - 3; a += 2.75) {
          const { p, u } = L.along(sv.pts, a),
            n = [-u[1], u[0]];
          if (!pin(p, 10)) continue;
          for (const sd of [-1, 1]) {
            const m = [p[0] + n[0] * sd * 6, p[1] + n[1] * sd * 6];
            if (!M.inParking(m) || M.inBuilding(m)) continue;
            const a0 = [p[0] + n[0] * sd * 3.3, p[1] + n[1] * sd * 3.3],
              a1 = [p[0] + n[0] * sd * 8.5, p[1] + n[1] * sd * 8.5];
            L.ln(o, a0[0], a0[1], a1[0], a1[1], P.mark, 0.15);
            const h = L.hash(f(m[0]) + ':' + f(m[1]));
            if (h % 100 < 52) {
              const c = [
                p[0] + n[0] * sd * 5.9 + u[0] * 1.37,
                p[1] + n[1] * sd * 5.9 + u[1] * 1.37,
              ];
              L.vehicleR(
                o,
                P,
                {
                  id: 'pk' + h,
                  kind: h % 7 === 0 ? 'van' : 'car',
                  x: c[0],
                  y: c[1],
                  a: (Math.atan2(n[1] * sd, n[0] * sd) * 180) / Math.PI,
                  parked: true,
                },
                s,
              );
            }
          }
        }
      }
    if (!far)
      for (const pa of M.paths)
        if (pa.t !== 'track' && inV(bboxOf(pa.pts), 10))
          o.push(
            `<path d="${d(pa.pts)}" fill="none" stroke="${P.walk}" stroke-width="${f(mid ? 1.2 : 1.6)}" stroke-linecap="round" stroke-linejoin="round"/>`,
          );
    for (const rl of M.rail) {
      if (!inV(bboxOf(rl.pts), 10)) continue;
      o.push(
        `<path d="${d(rl.pts)}" fill="none" stroke="${P.rail}" stroke-width="${f(Math.max(4.6, 2.5 / s))}" stroke-linejoin="round"/>`,
      );
      if (s >= 2)
        o.push(
          `<path d="${d(rl.pts)}" fill="none" stroke="${P.railLine}" stroke-width="2.6" stroke-dasharray="0.3 0.6" opacity=".45"/>`,
        );
      if (!far)
        for (const sd of [-0.72, 0.72])
          o.push(
            `<path d="${d(L.offsetPl(rl.pts, sd))}" fill="none" stroke="${P.railLine}" stroke-width="${f(Math.max(0.22, 0.5 / s))}"/>`,
          );
      else
        o.push(
          `<path d="${d(rl.pts)}" fill="none" stroke="${P.railLine}" stroke-width="${f(1 / s)}"/>`,
        );
    }
    // wood texture
    if (!far)
      for (const g of M.green) {
        if ((g.t !== 'wood' && g.t !== 'scrub') || !inV(g.bb, 5)) continue;
        const step = g.t === 'wood' ? 6.5 : 9;
        for (let x = Math.max(g.bb[0], V.x0 - 6); x < Math.min(g.bb[2], V.x1 + 6); x += step)
          for (let y = Math.max(g.bb[1], V.y0 - 6); y < Math.min(g.bb[3], V.y1 + 6); y += step) {
            const h = L.hash(Math.round(x) + '/' + Math.round(y)),
              p = [
                x + ((h % 13) / 13 - 0.5) * step * 0.7,
                y + (((h >> 4) % 13) / 13 - 0.5) * step * 0.7,
              ];
            if (pip(p, g.pts) && !M.inBuilding(p) && !M.nearRoad(p, 8))
              trees.push({ x: p[0], y: p[1], r: 2.4 + ((h >> 8) % 10) / 7 });
          }
      }
    // buildings
    const vb = M.blds.filter((b) => inV(b.bb, 4));
    if (!far)
      for (const b of vb)
        if (b.kind === 'shop' || b.kind === 'ind' || b.kind === 'school' || b.kind === 'church')
          o.push(
            `<path d="${d(b.pts, 1)}" fill="${P.paving}" stroke="${P.paving}" stroke-width="${b.nearQueen < 40 ? 9 : 6}" stroke-linejoin="round"/>`,
          );
    if (!far)
      for (const b of vb)
        o.push(
          `<path d="${d(
            b.pts.map(([x, y]) => [x + 0.45 * b.hf, y + 1.3 * b.hf]),
            1,
          )}" fill="${b.kind === 'house' || b.kind === 'church' ? houseSide(P, b) : b.kind === 'apt' ? P.apt.side : b.kind === 'ind' ? P.ind.side : b.kind === 'school' ? P.school.side : P.shop.side}"/>`,
        );
    for (const b of vb) roof(o, P, b, s, far, L, d);
    // awnings on Queen St S shopfronts
    if (!far)
      for (const b of vb) {
        if (b.kind !== 'shop' || b.nearQueen > 26 || b.k % 8 > 4) continue;
        for (let i = 0; i < b.pts.length; i++) {
          const a = b.pts[i],
            c = b.pts[(i + 1) % b.pts.length],
            e = sub(c, a),
            el = Math.hypot(e[0], e[1]);
          if (el < 4) continue;
          const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2],
            nr = M.nearRoad(m, 14, (r) => /^Queen Street/.test(r.name));
          if (!nr) continue;
          if (nr.d > nr.r.hw + 2.4 + 2.2) continue;
          const ru = nrm(sub(nr.b, nr.a)),
            eu = [e[0] / el, e[1] / el];
          if (Math.abs(dot(ru, eu)) < 0.85) continue;
          let nn = [-eu[1], eu[0]];
          const q = [nr.a[0] + (nr.b[0] - nr.a[0]) * nr.t, nr.a[1] + (nr.b[1] - nr.a[1]) * nr.t];
          if (dot(nn, sub(q, m)) < 0) nn = [-nn[0], -nn[1]];
          const p0 = [a[0] + eu[0] * 0.6, a[1] + eu[1] * 0.6],
            p1 = [c[0] - eu[0] * 0.6, c[1] - eu[1] * 0.6];
          L.poly(
            o,
            [
              p0,
              p1,
              [p1[0] + nn[0] * 1.5, p1[1] + nn[1] * 1.5],
              [p0[0] + nn[0] * 1.5, p0[1] + nn[1] * 1.5],
            ],
            P.awnings[b.k % P.awnings.length],
          );
        }
      }
    // roads
    const vr = M.roads.filter((r) => inV(r.bb, 30)).sort((a, b) => RK[a.cls] - RK[b.cls]);
    const stroke = (pts, w, col, extra) =>
      o.push(
        `<path d="${d(pts)}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"${extra || ''}/>`,
      );
    const TAPER = 20;
    const body = (r, half, col) => {
      if (r.tap0 || r.tap1) {
        const hAt = (a) =>
          half -
          (r.tap0 ? (r.hw - r.tap0) * Math.max(0, 1 - a / TAPER) : 0) -
          (r.tap1 ? (r.hw - r.tap1) * Math.max(0, 1 - (r.len - a) / TAPER) : 0);
        const Lp = [],
          Rp = [];
        for (let a = 0; a <= r.len + 0.01; a += Math.min(2, r.len / 2)) {
          const { p, u } = L.along(r.pts, Math.min(a, r.len)),
            h = hAt(Math.min(a, r.len));
          Lp.push([p[0] - u[1] * h, p[1] + u[0] * h]);
          Rp.push([p[0] + u[1] * h, p[1] - u[0] * h]);
        }
        o.push(`<path d="${d(Lp.concat(Rp.reverse()), 1)}" fill="${col}"/>`);
      } else
        o.push(
          `<path d="${d(r.pts)}" fill="none" stroke="${col}" stroke-width="${f(2 * half)}" stroke-linejoin="round"/>`,
        );
      for (const [e, n, tp] of [
        [r.pts[0], r.n0, r.tap0],
        [r.pts[r.pts.length - 1], r.n1, r.tap1],
      ])
        if (!n && !tp)
          o.push(`<circle cx="${f(e[0])}" cy="${f(e[1])}" r="${f(half)}" fill="${col}"/>`);
    };
    const effHw = (r) => (far ? Math.max(r.hw, L.MINPX[r.cls] / 2 / s) : r.hw);
    if (!far) {
      for (const r of vr) body(r, r.hw + 2.4, P.walk);
      if (s >= 1.6) for (const r of vr) body(r, r.hw + Math.max(0.3, 0.8 / s), P.curb);
    }
    for (const r of vr) body(r, effHw(r), P.road[r.cls]);
    const cut = (pts, a0, a1) => {
      const out = [];
      for (let x = a0; x < a1; x += 3) out.push(L.along(pts, x).p);
      out.push(L.along(pts, a1).p);
      return out;
    };
    for (const x of M.levelX) {
      if (!pin(x.p, 20)) continue;
      const Lh = x.r.hw + 4;
      for (const sd of far ? [0] : [-0.72, 0.72]) {
        const n = [-x.u[1] * sd, x.u[0] * sd];
        L.ln(
          o,
          x.p[0] - x.u[0] * Lh + n[0],
          x.p[1] - x.u[1] * Lh + n[1],
          x.p[0] + x.u[0] * Lh + n[0],
          x.p[1] + x.u[1] * Lh + n[1],
          P.railLine,
          far ? 1 / s : Math.max(0.22, 0.5 / s),
        );
      }
    }
    const mw = Math.max(0.15, 0.7 / s);
    if (!far)
      for (const r of vr) {
        if (r.cls === 'local' && !r.lanesTagged) continue;
        if (r.cls === 'local') continue;
        const a0 = r.t0 + (r.n0 ? 3 : 0),
          a1 = r.len - r.t1 - (r.n1 ? 3 : 0);
        if (a1 - a0 < 4) continue;
        const line = (off, dash) =>
          stroke(
            cut(L.offsetPl(r.pts, off), a0, a1),
            mw,
            P.mark,
            dash ? ' stroke-dasharray="3 6"' : '',
          );
        const d0 = r.hw - r.fw * r.lw;
        if (r.centre) {
          line(d0 - 0.15, 0);
          line(d0 - 0.45, 1);
          line(d0 - r.lw + 0.15, 0);
          line(d0 - r.lw + 0.45, 1);
        } else if (r.cls === 'arterial' || r.n >= 4) {
          line(d0 - 0.22, 0);
          line(d0 + 0.22, 0);
        } else line(d0, 0);
        for (let k = 1; k < r.fw; k++)
          line(d0 + k * r.lw, !(r.turnF && r.turnF[k - 1] === 'left' && k === 1));
        for (let k = 1; k < r.bw; k++)
          line(
            d0 - (r.centre ? r.lw : 0) - k * r.lw,
            !(r.turnB && r.turnB[k - 1] === 'left' && k === 1),
          );
        if (s >= 1.6) {
          const arrows = (turn, fwd) => {
            if (!turn) return;
            turn.forEach((t, k) => {
              const off = fwd ? d0 + (k + 0.5) * r.lw : d0 - (k + 0.5) * r.lw;
              const at = fwd ? a1 - 9 : a0 + 9;
              if (at < 0 || at > r.len) return;
              const { p, u } = L.along(L.offsetPl(r.pts, off), at);
              const dir = fwd ? u : [-u[0], -u[1]];
              arrow(o, P, p, dir, t, s);
            });
          };
          arrows(r.turnF, true);
          arrows(r.turnB, false);
        }
      }
    // crossings
    if (!far)
      for (const c of M.cross) {
        if (!pin(c.p, 6) || c.t === 'unmarked') continue;
        const nr = M.nearRoad(c.p, 2.5);
        if (!nr) continue;
        const u = nrm(sub(nr.b, nr.a)),
          n = [-u[1], u[0]],
          h = nr.r.hw;
        L.ln(
          o,
          c.p[0] - n[0] * h,
          c.p[1] - n[1] * h,
          c.p[0] + n[0] * h,
          c.p[1] + n[1] * h,
          P.mark,
          3,
          ' stroke-dasharray="0.6 0.6"',
        );
      }
    // controls
    const ph = S.phase || 'ns';
    const signs = [];
    const bar = (lg, col, w, perLane) => {
      const r = lg.r,
        base = [
          lg.node ? lg.node[0] + lg.u[0] * lg.at : lg.p[0],
          lg.node ? lg.node[1] + lg.u[1] * lg.at : lg.p[1],
        ];
      const rn = [-lg.t[1], lg.t[0]];
      const lanes = perLane ? lg.nIn : 1,
        span = perLane ? r.lw : lg.nIn * r.lw;
      for (let k = 0; k < lanes; k++) {
        const o0 = r.hw - k * span - (perLane ? 0.2 : 0),
          o1 = r.hw - (k + 1) * span + (perLane ? 0.2 : 0);
        const col2 = typeof col === 'function' ? col(k) : col;
        o.push(
          `<path d="M${f(base[0] + rn[0] * o0)} ${f(base[1] + rn[1] * o0)}L${f(base[0] + rn[0] * o1)} ${f(base[1] + rn[1] * o1)}" stroke="${col2}" stroke-width="${f(w)}" stroke-linecap="${perLane ? 'round' : 'butt'}"/>`,
        );
      }
      return { base, rn };
    };
    const isQ = (r) => /^Queen Street/.test(r.name);
    for (const sg of M.signals) {
      if (!pin(sg.p, 40)) continue;
      const midblock = sg.kind === 'walk';
      if (far) {
        o.push(
          `<g transform="translate(${f(sg.p[0])} ${f(sg.p[1])}) scale(${f(1 / s)})"><circle r="${midblock ? 4 : 6.5}" fill="${P.glyph}" stroke="#fff" stroke-width="1.2"/>${midblock ? `<circle r="1.9" fill="${P.sig.g}"/>` : `<circle cx="-3" r="1.9" fill="${P.sig[ph === 'ns' ? 'r' : 'g']}"/><circle cx="3" r="1.9" fill="${P.sig[ph === 'ns' ? 'r' : 'g']}"/><circle cy="-3" r="1.9" fill="${P.sig[ph === 'ns' ? 'g' : 'r']}"/><circle cy="3" r="1.9" fill="${P.sig[ph === 'ns' ? 'g' : 'r']}"/>`}</g>`,
        );
        continue;
      }
      for (const lg of sg.legs) {
        const green = midblock
          ? true
          : lg.r.isService
            ? ph !== 'ns'
            : ph === 'ns'
              ? isQ(lg.r) || (sg.kind === 'lot' && !lg.r.isService)
              : !isQ(lg.r) && !(sg.kind === 'lot');
        bar(
          lg,
          (k) => {
            const t = lg.turn && lg.turn[lg.nIn - 1 - k];
            return P.sig[green ? (t === 'left' && ph === 'ns' && !S.arrow ? 'r' : 'g') : 'r'];
          },
          Math.max(0.9, 3 / s),
          true,
        );
      }
    }
    for (const st of M.stops) {
      if (!st.legs || !pin(st.p, 30)) continue;
      for (const lg of st.legs) {
        if (far) {
          signs.push(
            `<polygon points="${L.octPts(st.p[0], st.p[1], Math.max(1.4, 3.2 / s))}" fill="${P.stop}" stroke="#fff" stroke-width="${f(0.9 / s)}"/>`,
          );
          break;
        }
        const { base, rn } = bar(lg, P.mark, Math.max(0.45, 1.4 / s), false);
        const sp = [base[0] + rn[0] * (lg.r.hw + 1.4), base[1] + rn[1] * (lg.r.hw + 1.4)];
        signs.push(
          `<polygon points="${L.octPts(sp[0], sp[1], Math.max(1.2, 4.5 / s))}" fill="${P.stop}" stroke="#fff" stroke-width="${f(Math.max(0.2, 1 / s))}"/>`,
        );
      }
    }
    // street trees and back-garden trees
    if (!far) {
      for (const r of vr) {
        const step = r.cls === 'arterial' ? 12 : r.cls === 'collector' ? 16 : 20;
        for (let a = 6; a < r.len - 4; a += step) {
          const { p, u } = L.along(r.pts, a);
          if (!pin(p, 12)) continue;
          const n = [-u[1], u[0]];
          for (const sd of [-1, 1]) {
            const q = [p[0] + n[0] * sd * (r.hw + 1.15), p[1] + n[1] * sd * (r.hw + 1.15)];
            let bad = false;
            for (const nd of M.NG.near(q, 40))
              if (
                Math.hypot(nd.p[0] - q[0], nd.p[1] - q[1]) <
                nd.mHw + (r.cls === 'arterial' ? 16 : 9)
              ) {
                bad = true;
                break;
              }
            if (bad || M.inBuilding(q) || M.nearService(q, 3.2) || M.inParking(q)) continue;
            const nr2 = M.nearRoad(q, 12);
            if (nr2 && nr2.r !== r && nr2.d < nr2.r.hw + 0.6) continue;
            if (M.cross.some((c) => Math.abs(c.p[0] - q[0]) < 5 && Math.abs(c.p[1] - q[1]) < 5))
              continue;
            trees.push({
              x: q[0],
              y: q[1],
              r: r.cls === 'arterial' ? 1.9 : 2.2 + (L.hash(a + r.id) % 5) / 8,
            });
          }
        }
      }
      for (const b of vb) {
        if (b.kind !== 'house' || b.k % 5 > 2 || b.A < 60) continue;
        const nr = M.nearRoad(b.c, 60);
        if (!nr) continue;
        const q = [nr.a[0] + (nr.b[0] - nr.a[0]) * nr.t, nr.a[1] + (nr.b[1] - nr.a[1]) * nr.t],
          dir = nrm(sub(b.c, q));
        const ext =
          (Math.abs(dot(dir, b.o.u)) * b.o.L) / 2 + (Math.abs(dot(dir, b.o.v)) * b.o.D) / 2;
        const p = [b.c[0] + dir[0] * (ext + 5.5), b.c[1] + dir[1] * (ext + 5.5)];
        if (M.inBuilding(p) || M.inParking(p) || M.nearService(p, 3)) continue;
        const nr3 = M.nearRoad(p, 20);
        if (nr3 && nr3.d < nr3.r.hw + 4.5) continue;
        L.cluster(trees, p[0], p[1], 1 + (b.k % 3), b.k);
      }
    }
    if (P.night && !far) {
      o.push('<g fill="#FFE2A0" opacity=".06">');
      for (const r of vr)
        for (let a = 10; a < r.len; a += 40) {
          const { p, u } = L.along(r.pts, a);
          if (!pin(p, 10)) continue;
          const sd = (Math.floor(a / 40) % 2 ? 1 : -1) * (r.hw + 1.2);
          o.push(`<circle cx="${f(p[0] - u[1] * sd)}" cy="${f(p[1] + u[0] * sd)}" r="6"/>`);
        }
      o.push('</g>');
    }
    L.drawTrees(
      o,
      P,
      trees.filter((t) => pin([t.x, t.y], 6)),
      s,
    );
    // traffic
    const cars = [];
    if (S.traffic !== '0') {
      const bandW = Math.min(2.4, Math.max(1.1, 4 / s));
      for (const r of vr) {
        for (const fwd of [true, false]) {
          const hd = r.hd ? r.hd[fwd ? 'f' : 'b'] : undefined;
          const dHot = M.hot
            ? Math.hypot(
                r.pts[r.pts.length >> 1][0] - M.hot.p[0],
                r.pts[r.pts.length >> 1][1] - M.hot.p[1],
              )
            : 1e9;
          let lv =
            r.cls === 'arterial'
              ? 1
              : r.cls === 'collector'
                ? L.hash(r.id + fwd) % 4 === 0
                  ? 1
                  : 0
                : dHot < 260
                  ? 0
                  : null;
          if (r.cls === 'local' && far) lv = null;
          let qLen = 0,
            q2 = 0;
          if (hd != null) {
            const red = ph === 'ns' ? !isQ(r) : isQ(r);
            if (red) {
              lv = 2;
              qLen = Math.max(0, 78 - hd);
              q2 = 150 - hd;
              if (qLen <= 0 && q2 <= 0) lv = 1;
            } else lv = 1;
          }
          if (lv == null) continue;
          const nIn = fwd ? r.fw : r.bw;
          const tA = r.t0 + (r.n0 ? 4.5 : 0),
            tB = r.t1 + (r.n1 ? 4.5 : 0);
          const aStart = tA,
            aEnd = r.len - tB;
          if (aEnd - aStart < 5) continue;
          const sideSign = fwd ? 1 : -1;
          if (far) {
            const eff = effHw(r),
              pts = cut(L.offsetPl(r.pts, sideSign * eff * 0.5), aStart, aEnd);
            o.push(
              `<path d="${d(pts)}" stroke="${P.cong[lv]}" fill="none" stroke-width="${f(lv ? eff * 0.8 : eff * 0.36)}"/>`,
            );
            continue;
          }
          for (let k = 0; k < nIn; k++) {
            const off = sideSign * (r.hw - (k + 0.5) * r.lw),
              op = L.offsetPl(r.pts, off);
            const turn = (fwd ? r.turnF : r.turnB) || null,
              isTurn = turn && turn[nIn - 1 - k] === 'left';
            const toD = (e) => (fwd ? aEnd - e : aStart + e);
            const span = aEnd - aStart;
            if (qLen || q2 > 0) {
              const q3 = Math.min(span, qLen),
                qq = Math.min(span, Math.max(q3, q2));
              if (q3 > 0.5)
                L.seg(
                  o,
                  cut(op, Math.min(toD(0), toD(q3)), Math.max(toD(0), toD(q3))),
                  P.cong[3],
                  bandW,
                  3,
                  P,
                  s,
                );
              if (qq > q3 + 3)
                L.seg(
                  o,
                  cut(
                    op,
                    Math.min(toD(q3 + (q3 ? 2 : 0)), toD(qq)),
                    Math.max(toD(q3 + (q3 ? 2 : 0)), toD(qq)),
                  ),
                  P.cong[2],
                  bandW,
                  2,
                  P,
                  s,
                );
              if (span > qq + 3)
                L.seg(
                  o,
                  cut(op, Math.min(toD(qq + 2), toD(span)), Math.max(toD(qq + 2), toD(span))),
                  P.cong[1],
                  bandW,
                  1,
                  P,
                  s,
                );
            } else L.seg(o, cut(op, aStart, aEnd), P.cong[lv], bandW, lv, P, s);
            const gapQ = 6.9;
            const qOff = hd != null && qLen ? (hd > 0 ? (6.9 - (hd % 6.9)) % 6.9 : 2.6) : 0;
            let e = qLen ? qOff : 8 + (L.hash(r.id + k + fwd) % 17),
              i = 0;
            while (e < span - 2) {
              const inQ = qLen && e < qLen,
                lvHere = inQ ? 3 : q2 && e < q2 ? 2 : lv,
                gapM = lvHere >= 2 ? 12 : lvHere === 1 ? 24 : 46;
              const at = toD(e),
                g = L.along(op, at),
                ang = (Math.atan2(g.u[1], g.u[0]) * 180) / Math.PI + (fwd ? 0 : 180);
              if (isTurn && !inQ && e > 16) break;
              const h = L.hash(r.id + ':' + k + ':' + i);
              cars.push({
                id: 'c' + h,
                kind: h % 11 === 3 ? 'van' : h % 23 === 5 ? 'truck' : 'car',
                x: g.p[0],
                y: g.p[1],
                a: ang,
                brake: inQ || lvHere >= 2,
                indL: isTurn,
                front: inQ && i === 0 && hd === 0,
                tail: false,
                q: inQ,
                r,
              });
              e += inQ ? gapQ + (h % 11 === 3 ? 1.5 : h % 23 === 5 ? 5.5 : 0) : gapM + (h % 9);
              if (inQ && e >= qLen) cars[cars.length - 1].tail = true;
              i++;
            }
          }
        }
      }
      o.push(signs.join(''));
      for (const g of cars) if (pin([g.x, g.y], 10)) L.vehicleR(o, P, g, s);
      const cap = Number(S.emotes || 0);
      if (cap) {
        const em = [];
        for (const g of cars) {
          if (g.tail && g.q) em.push({ g, e: 'queue' });
          else if (g.front && g.q) em.push({ g, e: 'longred' });
        }
        em.sort((a, b) => GN.EMOTES[a.e].sev - GN.EMOTES[b.e].sev);
        let n = 0;
        for (const { g, e } of em) {
          if (!pin([g.x, g.y], -8) || n >= cap) continue;
          n++;
          o.push(
            `<g transform="translate(${f(g.x)} ${f(g.y)}) scale(${f(1 / s)}) translate(0 -6)">${GN.lib.bubble(e, P, far ? 20 : 26)}</g>`,
          );
        }
      }
    } else o.push(signs.join(''));
    // labels
    if (S.labels !== '0') {
      for (const r of Object.values(M.names)) {
        if (far && r.cls === 'local') continue;
        const best = M.roads
          .filter((x) => x.name === r.name && inV(x.bb, -20))
          .sort((a, b) => b.len - a.len)[0];
        if (!best) continue;
        const txt = far ? r.short : r.short;
        const need = (txt.length * 6.4 + 20) / s;
        if (best.len < need) continue;
        const { p, u } = L.along(best.pts, best.len / 2);
        if (!pin(p, -20)) continue;
        let ang = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
        if (ang > 90) ang -= 180;
        if (ang < -90) ang += 180;
        const ra = (ang * Math.PI) / 180,
          nn = [Math.sin(ra), -Math.cos(ra)],
          off = far ? 0 : best.hw + 2.4 + 8 / s;
        L.label(o, p[0] + nn[0] * off, p[1] + nn[1] * off, txt, P, s, {
          rot: f(ang),
          size: far ? 10 : 11,
          ls: 0.2,
          fill: P.night ? '#C9CDD1' : '#3A3F3B',
          halo: P.night ? '#000' : 'rgba(255,255,255,.85)',
        });
      }
    }
    if (S.pins) L.pinsLayer({ pins: S.pins }, P, o, s);
    if (S.box) {
      const [x0, y0, x1, y1] = S.box.split(',').map(Number);
      o.push(
        `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="none" stroke="${P.sel}" stroke-width="${f(2.5 / s)}" stroke-dasharray="${f(6 / s)} ${f(4 / s)}"/>`,
      );
    }
    o.push('</svg>');
    L.setView(null);
    return o.join('');
  }
  function houseSide(P, b) {
    return b.kind === 'church' ? P.houses[1][2] : P.houses[b.k % P.houses.length][2];
  }
  function roof(o, P, b, s, far, L, d) {
    const f = L.f;
    if (b.kind === 'house' || b.kind === 'church') {
      const pal = b.kind === 'church' ? P.houses[1] : P.houses[b.k % P.houses.length];
      if (far) {
        o.push(`<path d="${d(b.pts, 1)}" fill="${pal[1]}"/>`);
        return;
      }
      o.push(`<path d="${d(b.pts, 1)}" fill="${pal[0]}"/>`);
      const half = clipHalf(b.pts, b.o.c, b.o.v);
      if (half.length > 2) o.push(`<path d="${d(half, 1)}" fill="${pal[1]}"/>`);
      if (!P.night && s >= 1.6) {
        const h = b.o.L / 2 - Math.min(b.o.D / 2, b.o.L / 4) * (b.k % 3 === 1 ? 1 : 0) - 0.3;
        L.ln(
          o,
          b.o.c[0] - b.o.u[0] * h,
          b.o.c[1] - b.o.u[1] * h,
          b.o.c[0] + b.o.u[0] * h,
          b.o.c[1] + b.o.u[1] * h,
          '#FFFFFF',
          0.28,
          ' opacity=".45"',
        );
      }
      if (P.win && b.k % 3 !== 1 && b.hf >= 1) {
        const w = [
          b.o.c[0] + b.o.v[0] * (b.o.D / 2 + 0.7) + 0.4,
          b.o.c[1] + b.o.v[1] * (b.o.D / 2 + 0.7) + 0.9,
        ];
        o.push(`<circle cx="${f(w[0])}" cy="${f(w[1])}" r="0.6" fill="${P.win}"/>`);
      }
      return;
    }
    const pal =
      b.kind === 'apt'
        ? [P.apt.roof, P.apt.parapet, P.apt.unit]
        : b.kind === 'school'
          ? [P.school.roof, P.school.dark, P.shop.unit]
          : b.kind === 'ind'
            ? [P.ind.roof, P.ind.line, P.shop.unit]
            : [
                b.A > 300
                  ? P.shop.roofs[[0, 1, 2, 6][b.k % 4]]
                  : P.shop.roofs[b.k % P.shop.roofs.length],
                P.shop.parapet,
                P.shop.unit,
              ];
    if (far) {
      o.push(`<path d="${d(b.pts, 1)}" fill="${pal[0]}"/>`);
      return;
    }
    o.push(`<path d="${d(b.pts, 1)}" fill="${pal[1]}"/>`);
    const k = Math.max(0.5, 1 - 0.7 / Math.max(1.5, b.o.D / 2));
    o.push(
      `<path d="${d(
        b.pts.map((p) => [b.c[0] + (p[0] - b.c[0]) * k, b.c[1] + (p[1] - b.c[1]) * k]),
        1,
      )}" fill="${pal[0]}"/>`,
    );
    if (s >= 1.6) {
      const r = L.rng(b.k),
        n = 1 + Math.floor(r() * (b.A > 600 ? 4 : 2)),
        ang = (Math.atan2(b.o.u[1], b.o.u[0]) * 180) / Math.PI;
      for (let i = 0; i < n; i++) {
        const a = (r() - 0.5) * b.o.L * 0.5,
          c = (r() - 0.5) * b.o.D * 0.35,
          x = b.o.c[0] + b.o.u[0] * a + b.o.v[0] * c,
          y = b.o.c[1] + b.o.u[1] * a + b.o.v[1] * c;
        o.push(
          `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(ang)})"><rect x="-0.8" y="-0.3" width="2.2" height="1.6" fill="${pal[1]}"/><rect x="-1.1" y="-0.8" width="2.2" height="1.6" fill="${pal[2]}"/></g>`,
        );
      }
    }
    if (P.win && b.kind !== 'ind') {
      const w = [b.o.c[0] + b.o.v[0] * (b.o.D / 2 + 0.6), b.o.c[1] + b.o.v[1] * (b.o.D / 2 + 0.6)];
      const ang = (Math.atan2(b.o.u[1], b.o.u[0]) * 180) / Math.PI;
      o.push(
        `<rect transform="translate(${f(w[0])} ${f(w[1])}) rotate(${f(ang)})" x="${f(-b.o.L * 0.35)}" y="0" width="${f(b.o.L * 0.7)}" height="0.5" fill="${P.win}" opacity=".7"/>`,
      );
    }
  }
  function arrow(o, P, p, u, t, s) {
    const f = GN.lib.f,
      ang = (Math.atan2(u[1], u[0]) * 180) / Math.PI,
      sw = f(Math.max(0.3, 1 / s));
    const path =
      t === 'left'
        ? 'M-3.2 0H0.6Q2.2 0 2.2 -1.6V-2.4M1.1 -2.2L2.2 -3.6L3.3 -2.2'
        : t === 'right'
          ? 'M-3.2 0H0.6Q2.2 0 2.2 1.6V2.4M1.1 2.2L2.2 3.6L3.3 2.2'
          : 'M-3.2 0H2.8M1.6 -1.1L2.9 0L1.6 1.1';
    o.push(
      `<path transform="translate(${f(p[0])} ${f(p[1])}) rotate(${f(ang)})" d="${path}" fill="none" stroke="${P.mark}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`,
    );
  }

  const QUEUE = new Set();
  let pumping = false;
  function enqueue(el) {
    QUEUE.add(el);
    if (!pumping) {
      pumping = true;
      setTimeout(pump, 0);
    }
  }
  function pump() {
    const el = QUEUE.values().next().value;
    if (el) {
      QUEUE.delete(el);
      if (el.isConnected) el._r();
    }
    if (QUEUE.size) setTimeout(pump, 0);
    else pumping = false;
  }
  class GnReal extends HTMLElement {
    static get observedAttributes() {
      return ['variant', 'w', 'h', 'cfg'];
    }
    connectedCallback() {
      this.style.display = 'block';
      this.style.overflow = 'hidden';
      if (!this.style.position) this.style.position = 'relative';
      if (!this.style.width) this.style.width = '100%';
      if (!this.style.height) this.style.height = '100%';
      needGN()
        .then(loadData)
        .then(() => enqueue(this))
        .catch((e) => {
          this.innerHTML =
            '<pre style="font:11px monospace;color:#b00;padding:8px">gn-real: ' +
            e.message +
            '</pre>';
        });
    }
    attributeChangedCallback() {
      if (this.isConnected && window.GN && DATA) DATA.then(() => enqueue(this));
    }
    _r() {
      const a = {};
      for (const n of ['variant', 'w', 'h', 'cfg']) {
        const v = this.getAttribute(n);
        if (v) a[n] = v;
      }
      DATA.then((M) => {
        try {
          const svg = render(M, a),
            night = (a.variant || '').endsWith('n'),
            c = kv(a.cfg);
          const pos = c.attr === 'top' ? 'top:6px' : 'bottom:' + (c.attrb || 4) + 'px';
          this.innerHTML =
            '<img alt="" draggable="false" style="display:block;width:100%;height:100%;object-fit:cover" src="data:image/svg+xml;charset=utf-8,' +
            encodeURIComponent(svg) +
            '"><div style="position:absolute;right:6px;' +
            pos +
            ';font:11px system-ui,sans-serif;color:' +
            (night ? '#C9CCD6' : '#4A4757') +
            ';background:' +
            (night ? 'rgba(23,26,34,.85)' : 'rgba(255,253,247,.88)') +
            ';padding:2px 7px;border-radius:5px">© OpenStreetMap contributors</div>';
        } catch (e) {
          this.innerHTML =
            '<pre style="font:11px monospace;color:#b00;padding:8px">gn-real: ' +
            e.message +
            '</pre>';
          console.error(e);
        }
      });
    }
  }
  customElements.define('gn-real', GnReal);
  window.GNReal = { load: () => needGN().then(loadData) };
})();
