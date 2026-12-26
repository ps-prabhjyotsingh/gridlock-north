/* eslint-disable -- design stand-in renderer from Claude Design, kept as a reference; not production code. */
/* Gridlock North — design-round map renderer (stand-in for the PixiJS canvas).
   <gn-map variant w h cfg="cx=420;cy=420;scale=3;jam=3;..."> plus <gn-sprite>, <gn-emote>.
   Everything is drawn from rules in metres; screen-space items use px / scale. */
(function () {
  'use strict';
  if (customElements.get('gn-map')) return;

  const LW = { local: 3, collector: 3.3, arterial: 3.5 };
  const NL = { local: 1, collector: 1, arterial: 2 };
  const RK = { local: 0, collector: 1, arterial: 2 };
  const ROADS = [
    { id: 'birch', name: 'Birch St', cls: 'local', ax: 'h', at: 90 },
    { id: 'wellington', name: 'Wellington St', cls: 'local', ax: 'h', at: 240 },
    { id: 'king', name: 'King St', cls: 'arterial', ax: 'h', at: 420 },
    { id: 'elgin', name: 'Elgin St', cls: 'local', ax: 'h', at: 600 },
    { id: 'queen', name: 'Queen St', cls: 'collector', ax: 'h', at: 750 },
    { id: 'lake', name: 'Lake St', cls: 'local', ax: 'h', at: 900 },
    { id: 'pine', name: 'Pine Ave', cls: 'local', ax: 'v', at: 90 },
    { id: 'church', name: 'Church St', cls: 'local', ax: 'v', at: 240 },
    { id: 'main', name: 'Main St', cls: 'collector', ax: 'v', at: 420 },
    { id: 'victoria', name: 'Victoria St', cls: 'local', ax: 'v', at: 600 },
    { id: 'mill', name: 'Mill St', cls: 'local', ax: 'v', at: 750 },
    { id: 'station', name: 'Station Rd', cls: 'local', ax: 'v', at: 900 },
  ];
  const BYID = Object.fromEntries(ROADS.map((r) => [r.id, r]));
  const GRID = [0, 90, 240, 420, 600, 750, 900, 990];
  const LU = {
    '2,2': 'commercial',
    '3,2': 'commercial',
    '2,3': 'commercial',
    '3,3': 'parking',
    '4,2': 'commercial',
    '1,2': 'hospital',
    '4,3': 'school',
    '1,4': 'fire',
    '5,5': 'tow',
    '5,0': 'industrial',
    '5,1': 'industrial',
    '6,0': 'industrial',
    '6,1': 'industrial',
    '3,4': 'park',
  };
  const KIND = {
    car: [4.5, 1.9],
    van: [6, 2.2],
    truck: [10, 2.5],
    ped: [1.2, 1.2],
    amb: [6.5, 2.4],
    fire: [9, 2.5],
    tow: [7, 2.4],
    crew: [7.5, 2.5],
  };

  // ---------- palettes ----------
  const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';
  const PAL = {
    current: {
      mode: 'current',
      font: 'Inter, ' + SANS,
      bg: '#F3EFE6',
      ground: '#E5E8D7',
      road: { local: '#797A72', collector: '#797A72', arterial: '#797A72' },
      mark: '#F8F3DD',
      lot: {
        residential: '#B6CDA6',
        commercial: '#A9C9D0',
        industrial: '#CABAA4',
        school: '#E8CA82',
        hospital: '#DCAAA1',
        fire: '#DCAAA1',
        tow: '#CABAA4',
        park: '#E5E8D7',
        parking: '#A9C9D0',
        vacant: '#E5E8D7',
      },
      cong: ['#25683F', '#F2CD4F', '#E8833A', '#6E1A1A'],
      sig: { g: '#47805A', a: '#C58A26', r: '#BA5147' },
      stop: '#BA5147',
      cars: ['#436C80'],
      brake: '#294555',
      chaos: '#986D70',
      parked: '#92958B',
      crash: '#CF5142',
      broken: '#D5A339',
      amb: '#D9E8E5',
      fire: '#BD514B',
      tow: '#CBA344',
      crew: '#DA823C',
      ped: '#433D60',
      sel: '#B34E18',
      ink: '#333D36',
      surface: '#FFFCF5',
      glass: null,
      flash: ['#71C9F4', '#F27165'],
    },
    a: {
      mode: 'flat',
      font: '"Atkinson Hyperlegible", ' + SANS,
      bg: '#EEEADF',
      ground: '#E3E4D1',
      road: { local: '#7B7C74', collector: '#797A72', arterial: '#77786F' },
      mark: '#F8F3DD',
      edge: true,
      lot: {
        residential: '#D3DEC1',
        commercial: '#DDE7E4',
        industrial: '#DCD1BF',
        school: '#EEDCA8',
        hospital: '#EDD4CD',
        fire: '#EDD4CD',
        tow: '#E0D8C8',
        park: '#C9DBB0',
        parking: '#CFCDC2',
        vacant: '#DDE3C9',
      },
      bld: {
        residential: ['#A5BC90', '#9DB58A', '#AFC49A'],
        commercial: ['#AFCBD1', '#A4C3CA'],
        industrial: ['#B6A487'],
        school: ['#D6AC52'],
        hospital: ['#CF8F82'],
        fire: ['#C46F62'],
        tow: ['#B6A487'],
        parking: ['#94B9C3'],
      },
      tree: '#97B67E',
      field: '#C4D8A2',
      cong: ['#25683F', '#F2CD4F', '#E8833A', '#6E1A1A'],
      sig: { g: '#3E8A57', a: '#D1922A', r: '#C24A3F' },
      stop: '#C24A3F',
      cars: ['#4E7489', '#5B6F8E', '#6B7C84', '#3F6A61'],
      chaos: '#B5544A',
      parked: '#A3A59B',
      crash: '#3E3A38',
      broken: '#857F73',
      amb: '#F6F5F0',
      fire: '#D2453A',
      tow: '#D49A2A',
      crew: '#E07B2E',
      ped: '#433D60',
      sel: '#B34E18',
      ink: '#2C342E',
      surface: '#FFFCF5',
      glass: '#D9E4E6',
      flash: ['#3D8FD6', '#E0483B'],
      hazard: '#E8A33A',
      zone: '#E9B949',
    },
    an: {
      mode: 'flat',
      night: true,
      font: '"Atkinson Hyperlegible", ' + SANS,
      bg: '#141917',
      ground: '#1C2320',
      road: { local: '#3A3F3C', collector: '#3A3F3C', arterial: '#3A3F3C' },
      mark: '#8D8A78',
      edge: true,
      lot: {
        residential: '#232C26',
        commercial: '#212B30',
        industrial: '#2A2722',
        school: '#2D2A1E',
        hospital: '#2E2424',
        fire: '#2E2424',
        tow: '#2A2722',
        park: '#1F2A21',
        parking: '#2A2C2B',
        vacant: '#1F2621',
      },
      bld: {
        residential: ['#2E3A31', '#323F35'],
        commercial: ['#2C3A42'],
        industrial: ['#3A352C'],
        school: ['#3E3826'],
        hospital: ['#3F302E'],
        fire: ['#45302C'],
        tow: ['#3A352C'],
        parking: ['#2C3A42'],
      },
      tree: '#24331F',
      field: '#22301F',
      win: '#E9C46A',
      cong: ['#2F8A57', '#F2CD4F', '#E8833A', '#FF6B6B'],
      sig: { g: '#4FC27E', a: '#F2B544', r: '#FF5F57' },
      stop: '#D9564B',
      cars: ['#7F9DB0', '#8C96B3', '#98A3A8', '#79A098'],
      chaos: '#E07468',
      parked: '#4A4F4B',
      crash: '#B9B2AA',
      broken: '#8F897D',
      amb: '#F6F5F0',
      fire: '#E0574B',
      tow: '#E3AE45',
      crew: '#F08C3E',
      ped: '#C9C3E6',
      sel: '#FF8A4C',
      ink: '#E8E6DD',
      surface: '#1E2421',
      glass: '#56646A',
      flash: ['#5AB0FF', '#FF5F57'],
      hazard: '#F2B544',
      zone: '#E9B949',
      lights: true,
    },
    b: {
      mode: 'flat',
      toy: true,
      font: 'Fredoka, ' + SANS,
      bg: '#F1E7CF',
      ground: '#E3E7BE',
      road: { local: '#6C717C', collector: '#666B76', arterial: '#626772' },
      mark: '#FFFFFF',
      walk: '#EEE6D2',
      curb: '#D6CCB4',
      lot: {
        residential: '#CADF9E',
        commercial: '#E4DDCB',
        industrial: '#DCD3C1',
        school: '#E9E0BF',
        hospital: '#E8E1D6',
        fire: '#E8E1D6',
        tow: '#DCD3C1',
        park: '#BEDA8C',
        parking: '#C9C9CC',
        vacant: '#D5E3A6',
      },
      roofs: {
        residential: [
          ['#E07856', '#B4553A'],
          ['#8FA7C9', '#677F9F'],
          ['#E8C35A', '#BC9733'],
          ['#B98E73', '#8E6750'],
          ['#F2EEE4', '#C9C1AF'],
        ],
        commercial: [
          ['#9CC9D6', '#6E9CAA'],
          ['#F0E3C2', '#C4B48D'],
        ],
        industrial: [['#C7BBA8', '#9C8F7B']],
        school: [['#F2C14E', '#C89A2E']],
        hospital: [['#F7F4EE', '#C9C2B8']],
        fire: [['#D9574B', '#A8392F']],
        tow: [['#C7BBA8', '#9C8F7B']],
        parking: [['#9CC9D6', '#6E9CAA']],
      },
      tree: '#79B05A',
      treeDark: '#5E8F45',
      field: '#B5D98A',
      cong: ['#25683F', '#F2CD4F', '#E8833A', '#6E1A1A'],
      sig: { g: '#2EA36B', a: '#F2A93B', r: '#E0483B' },
      stop: '#E0483B',
      cars: ['#3C78D8', '#2FA39A', '#7A5CC7', '#EDEAE2', '#3C78D8'],
      chaos: '#E0483B',
      parked: '#B7B8BE',
      crash: '#3B3740',
      broken: '#8C8994',
      amb: '#FFFFFF',
      fire: '#E0483B',
      tow: '#F2B233',
      crew: '#F28C28',
      ped: '#3A3550',
      sel: '#2E64E0',
      ink: '#22212B',
      surface: '#FFFDF7',
      glass: '#CFE3F0',
      flash: ['#3D8FF0', '#E0483B'],
      hazard: '#F2A93B',
      zone: '#F2C14E',
    },
    c: {
      mode: 'schem',
      font: 'Overpass, ' + SANS,
      bg: '#F2F0EA',
      ground: '#ECE9E1',
      road: { local: '#8D8F8A', collector: '#8A8C87', arterial: '#878984' },
      mark: '#FFFFFF',
      line: '#3A3D3C',
      lineMuted: '#B9BAB3',
      lot: {
        residential: '#E2E5D5',
        commercial: '#DCE4E7',
        industrial: '#E5DED2',
        school: '#F0E3BC',
        hospital: '#EFDAD5',
        fire: '#EFDAD5',
        tow: '#E5DED2',
        park: '#D9E5C9',
        parking: '#E1DFD7',
        vacant: '#E6E7DA',
      },
      bld: {
        residential: ['#D3D8C3'],
        commercial: ['#C8D6DB'],
        industrial: ['#D6CDBE'],
        school: ['#E3CF92'],
        hospital: ['#E3C2BA'],
        fire: ['#E3C2BA'],
        tow: ['#D6CDBE'],
        parking: ['#C8D6DB'],
      },
      tree: '#C3D6AC',
      field: '#D6E3C0',
      cong: ['#25683F', '#F2CD4F', '#E8833A', '#6E1A1A'],
      sig: { g: '#2F8550', a: '#D1922A', r: '#C24A3F' },
      stop: '#C24A3F',
      cars: ['#2B3A44'],
      chaos: '#C24A3F',
      parked: '#A9ABA5',
      crash: '#1D1F1E',
      broken: '#6E706B',
      amb: '#FFFFFF',
      fire: '#C24A3F',
      tow: '#D1922A',
      crew: '#E07B2E',
      ped: '#4B4570',
      sel: '#1B4E9B',
      ink: '#1D1F1E',
      surface: '#FFFFFF',
      glass: '#E6EBEE',
      flash: ['#1B6FD6', '#C24A3F'],
      hazard: '#D1922A',
      zone: '#D9A62E',
    },
    cn: {
      mode: 'schem',
      night: true,
      font: 'Overpass, ' + SANS,
      bg: '#0E1113',
      ground: '#13181B',
      road: { local: '#2E343A', collector: '#2E343A', arterial: '#2E343A' },
      mark: '#7D8288',
      line: '#C9CDD1',
      lineMuted: '#3A4148',
      lot: {
        residential: '#172024',
        commercial: '#151F27',
        industrial: '#1D1D1F',
        school: '#22201A',
        hospital: '#221A1C',
        fire: '#221A1C',
        tow: '#1D1D1F',
        park: '#152019',
        parking: '#1A1D20',
        vacant: '#161C1E',
      },
      bld: {
        residential: ['#1F2A2F'],
        commercial: ['#1D2A34'],
        industrial: ['#26262A'],
        school: ['#2E2A1F'],
        hospital: ['#2E2225'],
        fire: ['#2E2225'],
        tow: ['#26262A'],
        parking: ['#1D2A34'],
      },
      tree: '#1A2A1F',
      field: '#18261C',
      cong: ['#36B26F', '#F5D24B', '#F28A3C', '#FF4D5E'],
      sig: { g: '#4FD08A', a: '#F5B841', r: '#FF5A5F' },
      stop: '#E5544A',
      cars: ['#D8DEE3'],
      chaos: '#FF6B5E',
      parked: '#3B4248',
      crash: '#FFFFFF',
      broken: '#9AA0A6',
      amb: '#FFFFFF',
      fire: '#FF5A4E',
      tow: '#F5B841',
      crew: '#FF9440',
      ped: '#B9B2F0',
      sel: '#6EA8FF',
      ink: '#EDEFF1',
      surface: '#13181B',
      glass: '#5C6A73',
      flash: ['#5AB0FF', '#FF5A5F'],
      hazard: '#F5B841',
      zone: '#D9A62E',
      lights: true,
    },
  };
  PAL.bn = Object.assign({}, PAL.b, {
    night: true,
    lights: true,
    bg: '#1A1B26',
    ground: '#232736',
    road: { local: '#3C4152', collector: '#3C4152', arterial: '#3C4152' },
    mark: '#B9BCCB',
    walk: '#2E3242',
    curb: '#262A38',
    lot: {
      residential: '#28323A',
      commercial: '#2B2E3A',
      industrial: '#2B2B33',
      school: '#2F2E2C',
      hospital: '#2E2E36',
      fire: '#2E2E36',
      tow: '#2B2B33',
      park: '#243229',
      parking: '#2B2E3A',
      vacant: '#263038',
    },
    tree: '#2D4A33',
    treeDark: '#1F3524',
    field: '#2A3D2C',
    win: '#FFD36E',
    ped: '#D4CEF2',
    ink: '#F2F0FA',
    surface: '#22263A',
  });

  // ---------- utils ----------
  const f = (n) => Math.round(n * 100) / 100;
  const clamp = (n) => Math.max(0, Math.min(3, n));
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function rng(seed) {
    let s = seed >>> 0 || 7;
    return () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return (s % 100000) / 100000;
    };
  }
  const hwOf = (r) => NL[r.cls] * LW[r.cls];
  const dirsOf = (r) => (r.ax === 'h' ? ['e', 'w'] : ['s', 'n']);
  const sgn = (d) => (d === 'e' || d === 's' ? 1 : -1);
  const ang = { e: 0, s: 90, w: 180, n: -90 };
  const offOf = (r, d, slot) => {
    const o = LW[r.cls] * (slot + 0.5);
    return d === 'e' || d === 'n' ? o : -o;
  };
  const ptOf = (r, d, slot, a) =>
    r.ax === 'h' ? [a, r.at + offOf(r, d, slot)] : [r.at + offOf(r, d, slot), a];
  const legFor = { e: 'w', w: 'e', s: 'n', n: 's' };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  function kv(str) {
    const o = {};
    if (!str) return o;
    for (const part of String(str).split(';')) {
      const i = part.indexOf('=');
      if (i > 0) o[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return o;
  }
  function pairs(str) {
    const o = {};
    if (!str) return o;
    for (const p of str.split(',')) {
      const [k, v] = p.split(':');
      if (k) o[k.trim()] = (v || '').trim();
    }
    return o;
  }

  // ---------- town ----------
  function buildTown(S) {
    let roads;
    if (S.roads) {
      roads = S.roads
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const [id, rg] = s.split('@');
          const b = BYID[id];
          const [a, c] = rg ? rg.split('-').map(Number) : [0, 990];
          return Object.assign({}, b, { from: a, to: c });
        });
    } else roads = ROADS.map((r) => Object.assign({}, r, { from: 0, to: 990 }));
    const H = roads.filter((r) => r.ax === 'h'),
      V = roads.filter((r) => r.ax === 'v');
    const ov = pairs(S.ctrl);
    const J = [];
    for (const h of H)
      for (const v of V) {
        if (v.at < h.from || v.at > h.to || h.at < v.from || h.at > v.to) continue;
        const id = h.id + '-' + v.id;
        const a = RK[h.cls],
          b = RK[v.cls];
        let ctrl =
          a === 0 && b === 0
            ? 'none'
            : a !== b
              ? a + b >= 3
                ? 'signal'
                : 'stop'
              : a === 1
                ? 'allway'
                : 'signal';
        if (!S.roads && id === 'queen-mill') ctrl = 'roundabout';
        if (ov[id]) ctrl = ov[id];
        const legs = { w: v.at > h.from, e: v.at < h.to, n: h.at > v.from, s: h.at < v.to };
        const major = a >= b ? 'h' : 'v';
        J.push({
          id,
          h,
          v,
          x: v.at,
          y: h.at,
          ctrl,
          legs,
          major,
          cw: ctrl === 'signal' || ctrl === 'signal-left',
          bays: id === 'king-main' && S.bays !== '0',
          ring: ctrl === 'roundabout' ? 17 : 0,
        });
      }
    return { roads, H, V, J, byId: Object.fromEntries(J.map((j) => [j.id, j])) };
  }
  const isSig = (j) => j && (j.ctrl === 'signal' || j.ctrl === 'signal-left');
  const crossOf = (j, r) => (r.ax === 'h' ? j.v : j.h);
  const posOn = (j, r) => (r.ax === 'h' ? j.x : j.y);
  function stopClear(j, r) {
    const c = crossOf(j, r);
    if (j.ring) return j.ring + 3;
    return hwOf(c) + (j.cw ? 5 : 1.6) + (j.bays && c.id === 'main' ? 0 : 0);
  }
  function exitClear(j, r) {
    const c = crossOf(j, r);
    if (j.ring) return j.ring + 3;
    return hwOf(c) + (j.cw ? 4 : 0.5);
  }
  function junctionsOn(T, r) {
    return T.J.filter((j) => j.h.id === r.id || j.v.id === r.id)
      .map((j) => ({ j, p: posOn(j, r) }))
      .sort((a, b) => a.p - b.p);
  }
  function segments(T) {
    const out = [];
    for (const r of T.roads) {
      const js = junctionsOn(T, r);
      for (const d of dirsOf(r)) {
        const s = sgn(d);
        const list = s > 0 ? js : js.slice().reverse();
        let prev = s > 0 ? r.from : r.to,
          clear = 0;
        for (let i = 0; i <= list.length; i++) {
          const nx = list[i];
          const end = nx ? nx.p - s * stopClear(nx.j, r) : s > 0 ? r.to : r.from;
          const start = prev + s * clear;
          if ((end - start) * s > 2)
            out.push({ r, d, j: nx ? nx.j : null, a0: start, a1: end, len: Math.abs(end - start) });
          if (nx) {
            prev = nx.p;
            clear = exitClear(nx.j, r);
          }
        }
      }
    }
    return out;
  }
  function bayRange(seg) {
    // along-range of the left-turn bay for this approach, or null
    if (!seg.j || !seg.j.bays) return null;
    const s = sgn(seg.d);
    return [seg.a1 - s * 36, seg.a1];
  }
  const inRange = (a, rg) =>
    rg && a >= Math.min(rg[0], rg[1]) - 0.01 && a <= Math.max(rg[0], rg[1]) + 0.01;

  // ---------- simulation snapshot (deterministic) ----------
  function level(seg, S, rnd) {
    const jam = S.jam,
      j = seg.j,
      r = seg.r,
      d = seg.d;
    const km = S.T.byId['king-main'];
    const c = km ? km.ctrl : 'signal';
    let mod =
      c === 'allway' || c === 'none' ? 1 : c === 'signal-left' || c === 'roundabout' ? -1 : 0;
    if (S.phase === 'left' && c === 'signal') mod = -1;
    if (S.incident === 'crash' || S.incident === 'crash-help' || S.incident === 'crash-tow')
      mod += 1;
    if (j && j.id === 'king-main') return r.id === 'king' ? clamp(jam + mod) : clamp(jam + mod - 1);
    if (
      r.id === 'king' &&
      ((d === 'e' && j && j.id === 'king-church') || (d === 'w' && j && j.id === 'king-victoria'))
    )
      return clamp(jam + mod - 1);
    if (
      r.id === 'main' &&
      ((d === 's' && j && j.id === 'wellington-main') || (d === 'n' && j && j.id === 'elgin-main'))
    )
      return clamp(jam + mod - 2);
    if (j && j.id === 'queen-main') return clamp(jam - 1);
    if (r.id === 'king') return clamp(jam - 2);
    if (r.cls === 'collector') return rnd() < 0.7 ? clamp(jam - 2) : null;
    if (S.vacant) return rnd() < 0.5 ? 0 : null;
    return rnd() < 0.5 ? 0 : null;
  }
  function laneSignal(j, r, d, slot, isBay, S) {
    if (!isSig(j)) return null;
    const ph = S.phase || 'ew';
    const onKing = r.ax === (j.major === 'h' ? 'h' : 'v');
    if (ph === 'left' || (j.ctrl === 'signal-left' && ph === 'left'))
      return onKing && isBay ? 'g' : 'r';
    if (ph === 'ew') return onKing ? 'g' : 'r';
    if (ph === 'ew-amber') return onKing ? 'a' : 'r';
    if (ph === 'ns') return onKing ? 'r' : 'g';
    return 'r';
  }
  const SNAP = new Map();
  function snapshot(T, S) {
    const key = [
      S.roads,
      S.ctrl,
      S.jam,
      S.phase,
      S.incident,
      S.seed,
      S.cars,
      S.drop,
      S.vacant,
      S.bays,
    ].join('|');
    if (SNAP.has(key)) return SNAP.get(key);
    const out = snapshotRaw(T, S);
    SNAP.set(key, out);
    return out;
  }
  function snapshotRaw(T, S) {
    const rnd = rng(hash('gn' + (S.seed || '1') + S.jam));
    const segs = segments(T);
    const A = [];
    const bands = [];
    let n = 0;
    const kindPick = (r) => {
      const x = rnd();
      if (r.cls === 'arterial' && x < 0.06) return 'truck';
      if (x < 0.14) return 'van';
      return 'car';
    };
    for (const seg of segs) {
      const L = level(seg, S, rnd);
      seg.level = L;
      if (L === null) continue;
      const { r, d, j } = seg;
      const s = sgn(d);
      const bay = bayRange(seg);
      const lanes = NL[r.cls];
      for (let k = 0; k < lanes; k++) bands.push({ r, d, slot: k, a0: seg.a0, a1: seg.a1, L });
      if (bay)
        bands.push({
          r,
          d,
          slot: 0,
          a0: bay[0],
          a1: bay[1],
          L: Math.max(0, Math.min(3, L + (S.phase === 'left' ? -1 : 0))),
          bay: true,
        });
      if (S.cars === '0') continue;
      const queueFrac = [0, 0.22, 0.55, 0.93][L];
      const hasCtrl = j && j.ctrl !== 'none';
      const slots = [];
      for (let k = 0; k < lanes; k++) slots.push({ k, bay: false });
      if (bay) slots.push({ k: -1, bay: true });
      for (const sl of slots) {
        const sig = j ? laneSignal(j, r, d, sl.k, sl.bay, S) : null;
        let qlen = hasCtrl ? seg.len * queueFrac : 0;
        if (sl.bay) qlen = L >= 2 ? 36 : L === 1 ? 14 : 0;
        if (sig === 'g' && L <= 1) qlen = 0;
        if (j && j.ring) qlen *= 0.6;
        const gap = 6.9;
        let a = seg.a1 - s * 1.2,
          i = 0;
        while (
          sl.bay ? Math.abs(a - seg.a1) < qlen : Math.abs(a - seg.a1) < qlen && (a - seg.a0) * s > 3
        ) {
          const slot = sl.bay ? 0 : sl.k + (inRange(a, bay) ? 1 : 0);
          const [x, y] = ptOf(r, d, slot, a);
          const kind = sl.bay ? 'car' : kindPick(r);
          const len = KIND[kind][0];
          const ag = {
            id: 'v' + n++,
            kind,
            x: x - (r.ax === 'h' ? (s * len) / 2 : 0),
            y: y - (r.ax === 'v' ? (s * len) / 2 : 0),
            a: ang[d],
            brake: true,
            r,
            d,
          };
          if (i === 0) {
            ag.front = true;
            ag.sig = sig;
          }
          if (!sl.bay && rnd() < 0.03) ag.chaos = true;
          A.push(ag);
          a -= s * (len + 2.4);
          i++;
        }
        if (i > 0) {
          A[A.length - 1].tail = true;
          A[A.length - 1].qL = L;
          A[A.length - 1].brake = true;
        }
        if (sl.bay && L >= 2 && !S.noSpill) {
          // overflow into lane 0 behind the bay
          for (let m = 0; m < L - 1; m++) {
            const [x, y] = ptOf(r, d, 0, a);
            A.push({ id: 'v' + n++, kind: 'car', x, y, a: ang[d], brake: true, indL: true, r, d });
            a -= s * 6.9;
          }
        }
        if (sl.bay) continue;
        // moving traffic upstream of the queue
        const spacing =
          (r.cls === 'arterial' ? 24 : r.cls === 'collector' ? 36 : 70) * (L >= 2 ? 0.55 : 1);
        while ((a - seg.a0) * s > 4) {
          a -= s * spacing * (0.6 + rnd() * 0.8);
          if ((a - seg.a0) * s < 4) break;
          const slot = sl.k + (inRange(a, bay) ? 1 : 0);
          const [x, y] = ptOf(r, d, slot, a);
          const kind = kindPick(r);
          const ag = { id: 'v' + n++, kind, x, y, a: ang[d], r, d, moving: true };
          if (rnd() < 0.04) ag.chaos = true;
          if (rnd() < 0.08) ag.indR = true;
          A.push(ag);
        }
      }
    }
    // pedestrians along King's shops and at King & Main corners
    const km = T.byId['king-main'];
    const P = [];
    if (km && !S.vacant) {
      const pr = rng(91);
      for (const side of [-1, 1])
        for (let x = 250; x < 600; x += 16 + pr() * 22) {
          if (Math.abs(x - 420) < 14) continue;
          P.push({
            id: 'p' + n++,
            kind: 'ped',
            x,
            y: 420 + side * (hwOf(km.h) + 1.2 + pr() * 0.6),
            a: 0,
          });
        }
      if (km.cw) {
        const ox = hwOf(km.v) + 1.6,
          oy = hwOf(km.h) + 1.6;
        P.push({ id: 'pw1', kind: 'ped', x: 420 - ox - 0.6, y: 420 + oy + 0.8, a: 0, wait: true });
        P.push({ id: 'pw2', kind: 'ped', x: 420 + ox + 0.5, y: 420 - oy - 1.2, a: 0, wait: true });
        P.push({ id: 'pw3', kind: 'ped', x: 420 + ox + 1.4, y: 420 - oy - 0.4, a: 0 });
      }
    }
    if (!S.vacant && T.byId['elgin-victoria']) {
      // school kids by the school crossing
      P.push({ id: 'ps1', kind: 'ped', x: 673, y: 604.6, a: 0, wait: true });
      P.push({ id: 'ps2', kind: 'ped', x: 676, y: 605.2, a: 0 });
      P.push({ id: 'guard', kind: 'ped', x: 675, y: 600, a: 0, guard: true });
    }
    // parked cars in the lot by King & Main
    if (!S.vacant && km) {
      const pr = rng(33);
      for (let row = 0; row < 4; row++)
        for (let c = 0; c < 9; c++)
          if (pr() < 0.72)
            A.push({
              id: 'pk' + row + c,
              kind: 'car',
              x: 452 + c * 3.1 + 1.3,
              y: 470 + row * 15 + (row % 2 ? 3 : 0),
              a: 90,
              parked: true,
            });
    }
    // special agents
    if (km && (S.phase || 'ew') === 'ew' && km.ctrl === 'signal' && !S.incident) {
      A.push({
        id: 'lt-e',
        kind: 'car',
        x: 416,
        y: 421.5,
        a: -28,
        brake: true,
        indL: true,
        emote: 'queue',
      });
      A.push({ id: 'oncoming', kind: 'car', x: 431, y: 414.7, a: 180, moving: true });
      A.push({ id: 'oncoming2', kind: 'van', x: 446, y: 414.7, a: 180, moving: true });
    }
    if (S.incident === 'nearmiss') {
      A.push({
        id: 'weaver',
        kind: 'car',
        x: 318,
        y: 421.2,
        a: -12,
        chaos: true,
        emote: 'weaving',
      });
      A.push({ id: 'nm2', kind: 'car', x: 323.5, y: 424.5, a: 0, brake: true, emote: 'nearmiss' });
    }
    if (S.incident && S.incident.startsWith('crash')) {
      A.push({
        id: 'victim',
        kind: 'car',
        x: 411,
        y: 424.5,
        a: 24,
        crashed: true,
        emote: S.incident === 'crash' ? 'crashed' : 'help',
      });
      A.push({
        id: 'runner',
        kind: 'car',
        x: 416.5,
        y: 419.5,
        a: 118,
        crashed: true,
        chaos: true,
        emote: 'ranred',
      });
      A.push({ id: 'debris', kind: 'debris', x: 414, y: 422 });
      if (S.incident === 'crash-help') {
        A.push({ id: 'amb', kind: 'amb', x: 418.2, y: 352, a: 90, siren: true });
        A.push({ id: 'tow', kind: 'tow', x: 540, y: 416.8, a: 180, lights: true });
        A.push({ id: 'po1', kind: 'car', x: 415.3, y: 380, a: 90, brake: true, emote: 'pullover' });
      }
      if (S.incident === 'crash-tow') {
        A.push({ id: 'amb', kind: 'amb', x: 431, y: 409, a: 180, lights: true });
        A.push({ id: 'tow', kind: 'tow', x: 401, y: 425.5, a: 24, lights: true, towing: true });
      }
    }
    if (S.incident === 'breakdown')
      A.push({
        id: 'broken',
        kind: 'van',
        x: 520,
        y: 418.5,
        a: 180,
        broken: true,
        emote: 'broken',
      });
    if (S.drop) {
      const ids = S.drop.split(',');
      for (let i = A.length - 1; i >= 0; i--) if (ids.includes(A[i].id)) A.splice(i, 1);
    }
    // remove agents overlapping incidents' junction box
    if (S.incident && S.incident.startsWith('crash'))
      for (let i = A.length - 1; i >= 0; i--) {
        const g = A[i];
        if (
          !['victim', 'runner', 'debris', 'amb', 'tow', 'po1'].includes(g.id) &&
          Math.abs(g.x - 420) < 10 &&
          Math.abs(g.y - 420) < 10
        )
          A.splice(i, 1);
      }
    // emotes chosen "by the sim"
    for (const g of A) {
      if (g.emote) continue;
      if (g.tail && g.qL === 3) g.emote = 'queue';
      else if (g.front && g.sig === 'r' && g.r && g.r.id === 'main') g.emote = 'longred';
      else if (g.chaos && g.moving && g.r && g.r.cls !== 'local') g.emote = 'speeding';
    }
    for (const p of P) if (p.wait && p.id === 'pw1') p.emote = 'waitcross';
    return { A: A.concat(P), bands, segs };
  }

  // ---------- emotes ----------
  const EMOTES = {
    crashed: { sev: 1, tone: 'd', label: 'Crashed' },
    nearmiss: { sev: 2, tone: 'd', label: 'Near-miss' },
    broken: { sev: 3, tone: 'w', label: 'Broken down' },
    help: { sev: 4, tone: 'i', label: 'Help is coming' },
    ranred: { sev: 5, tone: 'd', label: 'Ran a red' },
    pullover: { sev: 6, tone: 'i', label: 'Pulling over' },
    queue: { sev: 7, tone: 'w', label: 'Long queue' },
    weaving: { sev: 8, tone: 'w', label: 'Weaving' },
    speeding: { sev: 9, tone: 'w', label: 'Speeding' },
    distracted: { sev: 10, tone: 'w', label: 'Distracted' },
    waitcross: { sev: 11, tone: 'i', label: 'Waiting to cross' },
    longred: { sev: 12, tone: 'i', label: 'Long red' },
    parking: { sev: 13, tone: 'i', label: 'Looking for parking' },
    drivethru: { sev: 14, tone: 'i', label: 'In a drive-thru line' },
    arrived: { sev: 15, tone: 'g', label: 'Arrived on time' },
  };
  const TONES = { d: '#C2453A', w: '#C98A1E', i: '#4F5B66', g: '#2F7A4F' };
  function glyph(id, c) {
    // px units, centred, fits ±7
    const st = `fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
    switch (id) {
      case 'crashed':
        return `<path d="M-5 -5L5 5M5 -5L-5 5" ${st}/><circle cx="-6" cy="5" r="1.2" fill="${c}"/>`;
      case 'nearmiss':
        return `<path d="M-3 -6V2M3 -6V2" ${st} stroke-width="2.2"/><circle cx="-3" cy="5.5" r="1.3" fill="${c}"/><circle cx="3" cy="5.5" r="1.3" fill="${c}"/>`;
      case 'broken':
        return `<circle cx="-3" cy="2" r="3" ${st}/><circle cx="2.5" cy="-2" r="2.4" ${st}/><circle cx="5" cy="3.5" r="1.6" ${st}/>`;
      case 'help':
        return `<rect x="-6.5" y="-3" width="8" height="5" rx="1" ${st}/><path d="M1.5 -1H4.5L6.5 2V2H1.5" ${st}/><circle cx="-4" cy="4.5" r="1.4" fill="${c}"/><circle cx="3.5" cy="4.5" r="1.4" fill="${c}"/>`;
      case 'ranred':
        return `<circle cx="0" cy="0" r="6.5" fill="${TONES.d}"/><path d="M0 -3.5V0.8" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="0" cy="3.6" r="1.2" fill="#fff"/>`;
      case 'pullover':
        return `<path d="M-5 -5V1Q-5 5 -1 5H5M2 2L5 5L2 8" ${st} transform="translate(0 -1.5)"/>`;
      case 'queue':
        return `<rect x="-7" y="-2" width="3.6" height="4" rx="1" fill="${c}"/><rect x="-1.8" y="-2" width="3.6" height="4" rx="1" fill="${c}"/><rect x="3.4" y="-2" width="3.6" height="4" rx="1" fill="${c}"/>`;
      case 'weaving':
        return `<path d="M-6 4L-2 -3L2 4L6 -3" ${st}/>`;
      case 'speeding':
        return `<path d="M-6 -4L-1.5 0L-6 4M0 -4L4.5 0L0 4" ${st}/>`;
      case 'distracted':
        return `<rect x="-3.5" y="-6" width="7" height="12" rx="1.6" ${st}/><path d="M-1 3.5H1" ${st}/>`;
      case 'waitcross':
        return `<circle cx="0" cy="-4.5" r="1.8" fill="${c}"/><path d="M0 -2V3M0 3L-2.5 6.5M0 3L2.5 6.5M-3 0H3" ${st}/>`;
      case 'longred':
        return `<circle cx="0" cy="0" r="6" ${st}/><path d="M0 -3.5V0L2.5 2" ${st}/>`;
      case 'parking':
        return `<text x="0" y="4.2" text-anchor="middle" font-size="11" font-weight="700" fill="${c}">P?</text>`;
      case 'drivethru':
        return `<path d="M-4.5 -3H3V3Q3 6 0 6H-1.5Q-4.5 6 -4.5 3Z" ${st}/><path d="M3 -1.5H5Q6.5 -1.5 6.5 0.5Q6.5 2.5 5 2.5H3" ${st}/>`;
      case 'arrived':
        return `<path d="M-5 0L-1.5 3.5L5 -3.5" ${st}/>`;
    }
    return '';
  }
  function bubble(id, P, size) {
    // px units; tail tip at (0,0)
    const e = EMOTES[id];
    if (!e) return '';
    const s = size || 22,
      h = s / 2,
      tone = TONES[e.tone];
    const bg = P.night ? '#1B1F22' : '#FFFFFF';
    const ink = e.tone === 'i' ? (P.night ? '#E6E6E6' : '#2C342E') : tone;
    const y = -s - 5;
    let shape;
    if (P.toy)
      shape = `<rect x="${-h}" y="${y + 2}" width="${s}" height="${s}" rx="${h}" fill="#22212B"/><rect x="${-h}" y="${y}" width="${s}" height="${s}" rx="${h}" fill="${bg}" stroke="#22212B" stroke-width="2"/><path d="M-4 ${y + s - 1}L0 -1L4 ${y + s - 1}" fill="${bg}" stroke="#22212B" stroke-width="2" stroke-linejoin="round"/><rect x="-3" y="${y + s - 3}" width="6" height="3" fill="${bg}"/>`;
    else if (P.mode === 'schem')
      shape = `<rect x="${-h}" y="${y}" width="${s}" height="${s}" rx="3" fill="${bg}" stroke="${tone}" stroke-width="2"/><path d="M-3 ${y + s}L0 -2L3 ${y + s}Z" fill="${tone}"/>`;
    else
      shape = `<rect x="${-h}" y="${y}" width="${s}" height="${s}" rx="6" fill="${bg}" stroke="${tone}" stroke-width="2"/><path d="M-4 ${y + s - 1}L0 -1L4 ${y + s - 1}" fill="${bg}" stroke="${tone}" stroke-width="2" stroke-linejoin="round"/><rect x="-3.2" y="${y + s - 3}" width="6.4" height="3" fill="${bg}"/>`;
    return shape + `<g transform="translate(0 ${y + h}) scale(${s / 22})">${glyph(id, ink)}</g>`;
  }

  // ---------- vehicles ----------
  function carColour(P, g) {
    const list = P.cars;
    return list[hash(g.id) % list.length];
  }
  function vehicle(o, P, g, s) {
    if (P.refined) return vehicleR(o, P, g, s);
    if (g.kind === 'debris') {
      for (let i = 0; i < 6; i++)
        o.push(
          `<circle cx="${f(g.x + Math.cos(i * 1.7) * 2.2)}" cy="${f(g.y + Math.sin(i * 2.3) * 1.8)}" r="${f(Math.max(0.18, 0.7 / s))}" fill="${P.night ? '#9aa' : '#6B6560'}"/>`,
        );
      return;
    }
    const [L, W] = KIND[g.kind];
    if (g.kind === 'ped') {
      const r = Math.max(0.55, 1.9 / s);
      const fill = g.guard ? P.zone || '#E9B949' : g.chaos ? P.chaos : P.ped;
      o.push(
        `<circle cx="${f(g.x)}" cy="${f(g.y)}" r="${f(r)}" fill="${fill}" stroke="${P.night ? '#000' : '#fff'}" stroke-width="${f(Math.min(0.25, 0.8 / s))}"/>`,
      );
      return;
    }
    if (P.mode === 'schem' && s < 2.2) {
      // chevrons at schematic zoom
      if (g.parked) return;
      const c = g.crashed
        ? P.crash
        : g.chaos && (g.emote || g.spot)
          ? P.chaos
          : g.kind === 'amb' || g.kind === 'fire'
            ? P.flash[0]
            : g.kind === 'tow'
              ? P.tow
              : g.parked
                ? P.parked
                : P.cars[0];
      const k = 1 / s;
      o.push(
        `<g transform="translate(${f(g.x)} ${f(g.y)}) rotate(${f(g.a)}) scale(${f(k)})"><path d="M3.5 0L-3 -2.6L-1.6 0L-3 2.6Z" fill="${c}"/></g>`,
      );
      return;
    }
    const spotted = g.chaos && (g.emote || g.spot || P.showChaos);
    if (s < 1.6 && P.mode !== 'current') {
      const c =
        g.kind === 'car'
          ? g.parked
            ? P.parked
            : g.crashed
              ? P.crash
              : spotted
                ? P.chaos
                : carColour(P, g)
          : g.kind === 'truck'
            ? '#3F4E58'
            : g.kind === 'van'
              ? P.toy
                ? '#F4F1EA'
                : '#8D9AA0'
              : P[g.kind] || P.cars[0];
      o.push(
        `<rect x="${f(g.x - (g.a === 90 || g.a === -90 ? W : L) / 2)}" y="${f(g.y - (g.a === 90 || g.a === -90 ? L : W) / 2)}" width="${g.a === 90 || g.a === -90 ? W : L}" height="${g.a === 90 || g.a === -90 ? L : W}" fill="${c}"/>`,
      );
      return;
    }
    let body;
    if (g.kind === 'car')
      body = g.parked
        ? P.parked
        : g.crashed
          ? P.crash
          : g.broken
            ? P.broken
            : spotted
              ? P.chaos
              : carColour(P, g);
    else if (g.kind === 'van')
      body = g.broken
        ? P.broken
        : spotted
          ? P.chaos
          : P.mode === 'current'
            ? P.cars[0]
            : P.toy
              ? '#F4F1EA'
              : P.night
                ? '#AEB4B0'
                : '#8D9AA0';
    else if (g.kind === 'truck')
      body = P.mode === 'current' ? P.cars[0] : P.toy ? '#4E5A6E' : P.night ? '#7E8A93' : '#3F4E58';
    else body = P[g.kind];
    if (P.mode === 'current' && g.brake && g.kind === 'car' && !g.crashed) body = P.brake;
    const x0 = -L / 2,
      y0 = -W / 2;
    const sw = f(Math.min(0.22, 0.7 / s));
    const outline = P.night ? '#0B0D0C' : P.toy ? '#22212B' : 'rgba(0,0,0,.28)';
    o.push(
      `<g transform="translate(${f(g.x)} ${f(g.y)}) rotate(${f(g.a)})"${g.parked ? ' opacity=".8"' : ''}>`,
    );
    if (P.lights && !g.parked && !g.crashed)
      o.push(
        `<path d="M${L / 2} -0.8L${L / 2 + 7} -2.6L${L / 2 + 7} 2.6L${L / 2} 0.8Z" fill="#FFE7A6" opacity=".16"/>`,
      );
    if (g.siren || g.lights)
      o.push(
        `<circle r="${f(L * 0.75)}" fill="none" stroke="${g.siren ? P.flash[0] : P.hazard || P.flash[0]}" stroke-width="${f(Math.max(0.35, 1.5 / s))}" opacity=".55"/>`,
      );
    const tstroke = P.toy
      ? ` stroke="${outline}" stroke-width="${f(Math.max(0.2, 1 / s))}"`
      : ` stroke="${outline}" stroke-width="${sw}"`;
    if (g.kind === 'truck') {
      o.push(
        `<rect x="${x0}" y="${y0}" width="${L - 2.6}" height="${W}" rx="0.3" fill="${P.toy ? '#F4F1EA' : P.night ? '#C9CCC6' : '#D8D5CB'}"${tstroke}/>`,
      );
      o.push(
        `<rect x="${L / 2 - 2.3}" y="${y0 + 0.05}" width="2.3" height="${W - 0.1}" rx="0.5" fill="${body}"${tstroke}/>`,
      );
    } else if (g.kind === 'tow') {
      o.push(
        `<rect x="${x0}" y="${y0 + 0.3}" width="${L - 2.6}" height="${W - 0.6}" fill="${P.night ? '#5A5850' : '#5F5A50'}"/>`,
      );
      o.push(
        `<rect x="${L / 2 - 2.8}" y="${y0}" width="2.8" height="${W}" rx="0.6" fill="${body}"${tstroke}/>`,
      );
      o.push(`<path d="M${L / 2 - 3} 0H${x0 - 0.4}" stroke="${body}" stroke-width="0.5"/>`);
    } else {
      o.push(
        `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="${g.kind === 'car' ? (P.toy ? 0.85 : 0.6) : 0.4}" fill="${body}"${tstroke}/>`,
      );
      if (spotted && !P.toy)
        o.push(
          `<rect x="${x0 - 0.3}" y="${y0 - 0.3}" width="${L + 0.6}" height="${W + 0.6}" rx="0.9" fill="none" stroke="${P.night ? '#fff' : '#fff'}" stroke-width="${f(Math.max(0.2, 0.8 / s))}"/>`,
        );
      if (g.kind === 'amb')
        o.push(
          `<rect x="-0.4" y="${y0}" width="0.8" height="${W}" fill="#C2453A"/><rect x="${x0 + 0.6}" y="-0.3" width="${L - 1.8}" height="0.6" fill="#C2453A"/>`,
        );
      if (g.kind === 'fire')
        o.push(`<rect x="${x0 + 0.6}" y="-0.35" width="${L - 2.6}" height="0.7" fill="#F4E9D8"/>`);
      if (g.kind === 'crew')
        o.push(
          `<path d="M${x0 + 0.5} ${y0 + 0.3}L${x0 + 1.6} 0L${x0 + 0.5} ${-y0 - 0.3}" fill="none" stroke="#fff" stroke-width="0.4"/>`,
        );
      if (
        P.glass &&
        (g.kind === 'car' ||
          g.kind === 'van' ||
          g.kind === 'amb' ||
          g.kind === 'fire' ||
          g.kind === 'crew')
      ) {
        const gx = L / 2 - (g.kind === 'car' ? 1.55 : 1.0);
        o.push(
          `<rect x="${f(gx)}" y="${f(y0 + 0.28)}" width="${g.kind === 'car' ? 0.75 : 0.6}" height="${f(W - 0.56)}" rx="0.2" fill="${P.glass}"/>`,
        );
        if (P.toy && g.kind === 'car')
          o.push(
            `<rect x="${f(x0 + 0.9)}" y="${f(y0 + 0.4)}" width="${f(L - 2.9)}" height="${f(W - 0.8)}" rx="0.4" fill="#fff" opacity=".28"/>`,
          );
      }
    }
    if ((g.siren || g.lights) && (g.kind === 'amb' || g.kind === 'fire'))
      o.push(
        `<rect x="${L / 2 - 2.0}" y="${y0 + 0.2}" width="0.6" height="${f(W / 2 - 0.2)}" fill="${P.flash[0]}"/><rect x="${L / 2 - 2.0}" y="0" width="0.6" height="${f(W / 2 - 0.2)}" fill="${P.flash[1]}"/>`,
      );
    if (g.lights && (g.kind === 'tow' || g.kind === 'crew'))
      o.push(
        `<rect x="${L / 2 - 2.0}" y="${y0 + 0.2}" width="0.6" height="${W - 0.4}" fill="${P.hazard}"/>`,
      );
    if (g.brake && P.mode !== 'current' && !g.crashed && !g.parked)
      o.push(
        `<rect x="${x0}" y="${y0 + 0.15}" width="${f(Math.max(0.35, 1.1 / s))}" height="${W - 0.3}" fill="#E0483B"/>`,
      );
    const dot = f(Math.max(0.32, 1.2 / s));
    if (g.indL && P.mode !== 'current')
      o.push(
        `<circle cx="${f(L / 2 - 0.3)}" cy="${f(y0 + 0.2)}" r="${dot}" fill="${P.hazard || '#E8A33A'}"/><circle cx="${f(x0 + 0.3)}" cy="${f(y0 + 0.2)}" r="${dot}" fill="${P.hazard || '#E8A33A'}"/>`,
      );
    if (g.indR && P.mode !== 'current')
      o.push(
        `<circle cx="${f(L / 2 - 0.3)}" cy="${f(-y0 - 0.2)}" r="${dot}" fill="${P.hazard || '#E8A33A'}"/>`,
      );
    if ((g.crashed || g.broken) && P.mode !== 'current')
      o.push(
        `<circle cx="${f(x0 + 0.3)}" cy="${f(y0 + 0.3)}" r="${dot}" fill="${P.hazard}"/><circle cx="${f(x0 + 0.3)}" cy="${f(-y0 - 0.3)}" r="${dot}" fill="${P.hazard}"/><circle cx="${f(L / 2 - 0.3)}" cy="${f(y0 + 0.3)}" r="${dot}" fill="${P.hazard}"/><circle cx="${f(L / 2 - 0.3)}" cy="${f(-y0 - 0.3)}" r="${dot}" fill="${P.hazard}"/>`,
      );
    if (g.broken && P.mode !== 'current')
      o.push(
        `<circle cx="${L / 2 + 0.8}" cy="-0.8" r="0.9" fill="#BDB8AE" opacity=".8"/><circle cx="${L / 2 + 1.9}" cy="-1.6" r="0.7" fill="#BDB8AE" opacity=".6"/>`,
      );
    o.push('</g>');
    if (g.towing)
      vehicle(
        o,
        P,
        {
          id: 'towed',
          kind: 'car',
          x: g.x - Math.cos((g.a * Math.PI) / 180) * 6.4,
          y: g.y - Math.sin((g.a * Math.PI) / 180) * 6.4,
          a: g.a,
          crashed: true,
        },
        s,
      );
  }

  // ---------- land use ----------
  function blocks(T, S, P, o, s, view) {
    const roadAt = (ax, c) => T.roads.find((r) => r.ax === ax && r.at === c);
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const L = roadAt('v', GRID[i]),
          R = roadAt('v', GRID[i + 1]),
          Tp = roadAt('h', GRID[j]),
          B = roadAt('h', GRID[j + 1]);
        const walk = P.walk ? 2.4 : P.mode === 'current' ? 0 : 1.2;
        const x0 = GRID[i] + (L ? hwOf(L) + walk : 0),
          x1 = GRID[i + 1] - (R ? hwOf(R) + walk : 0);
        const y0 = GRID[j] + (Tp ? hwOf(Tp) + walk : 0),
          y1 = GRID[j + 1] - (B ? hwOf(B) + walk : 0);
        if (x1 < view.x0 || x0 > view.x1 || y1 < view.y0 || y0 > view.y1) continue;
        const lu = S.vacant ? 'vacant' : LU[i + ',' + j] || 'residential';
        const w = x1 - x0,
          h = y1 - y0;
        if (P.mode === 'current') {
          if (lu === 'vacant' || lu === 'park') continue;
          o.push(
            `<rect x="${f(x0 + w * 0.09)}" y="${f(y0 + h * 0.33)}" width="${f(w * 0.82)}" height="${f(h * 0.34)}" fill="${P.lot[lu]}"/>`,
          );
          continue;
        }
        const rx = P.toy ? 7 : 5;
        o.push(
          `<rect x="${f(x0)}" y="${f(y0)}" width="${f(w)}" height="${f(h)}" rx="${rx}" fill="${P.lot[lu]}"/>`,
        );
        if (P.mode === 'schem' && s < 2.2) {
          if (
            ['hospital', 'school', 'fire', 'tow', 'park', 'parking'].includes(lu) &&
            w > 40 &&
            h > 40
          ) {
            const label = {
              hospital: 'HOSPITAL',
              school: 'SCHOOL',
              fire: 'FIRE HALL',
              tow: 'TOW YARD',
              park: 'PARK',
              parking: 'PARKING',
            }[lu];
            o.push(
              `<g transform="translate(${f(x0 + w / 2)} ${f(y0 + h / 2)}) scale(${f(1 / s)})"><text text-anchor="middle" y="4" font-size="10" font-weight="700" letter-spacing="1.2" fill="${P.night ? '#7D858C' : '#7A7D78'}">${label}</text></g>`,
            );
          }
          continue;
        }
        buildings(o, P, lu, x0, y0, w, h, i * 7 + j, s);
      }
  }
  let VIEW = null;
  function bldRect(o, P, lu, x, y, w, h, k, extra) {
    if (VIEW && (x > VIEW.x1 || x + w < VIEW.x0 || y > VIEW.y1 || y + h < VIEW.y0)) return;
    k = Math.abs(Math.floor(k));
    if (P.toy) {
      const pair = P.roofs[lu] ? P.roofs[lu][k % P.roofs[lu].length] : ['#ddd', '#bbb'];
      o.push(
        `<rect x="${f(x)}" y="${f(y + 1.6)}" width="${f(w)}" height="${f(h)}" rx="1.2" fill="${P.night ? '#14161f' : pair[1]}"/>`,
      );
      o.push(
        `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="1.2" fill="${P.night ? '#33384a' : pair[0]}"${extra || ''}/>`,
      );
      if (lu === 'residential' && !P.night)
        o.push(
          `<path d="M${f(x + w / 2)} ${f(y + 0.6)}V${f(y + h - 0.6)}" stroke="${pair[1]}" stroke-width=".5" opacity=".7"/>`,
        );
    } else {
      const list = (P.bld && P.bld[lu]) || ['#ccc'];
      o.push(
        `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="0.8" fill="${list[k % list.length]}"${extra || ''}/>`,
      );
    }
    if (P.win && (lu === 'residential' || lu === 'commercial') && k % 3 !== 1)
      o.push(
        `<rect x="${f(x + w * 0.3)}" y="${f(y + h * 0.35)}" width="${f(Math.min(2.4, w * 0.25))}" height="${f(Math.min(2, h * 0.2))}" fill="${P.win}" opacity=".85"/>`,
      );
  }
  function tree(o, P, x, y, r) {
    if (VIEW && (x - r > VIEW.x1 || x + r < VIEW.x0 || y - r > VIEW.y1 || y + r < VIEW.y0)) return;
    if (P.toy)
      o.push(
        `<circle cx="${f(x + 0.8)}" cy="${f(y + 1.2)}" r="${f(r)}" fill="${P.treeDark}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${P.tree}"/>`,
      );
    else o.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${P.tree}"/>`);
  }
  function buildings(o, P, lu, x0, y0, w, h, seed, s) {
    const r = rng(seed * 13 + 5);
    if (lu === 'residential') {
      const hw = 11,
        hd = 12,
        gap = 6,
        set = 4;
      const n = Math.floor((w - 6) / (hw + gap));
      const start = x0 + (w - (n * (hw + gap) - gap)) / 2;
      for (let k = 0; k < n; k++) {
        const x = start + k * (hw + gap);
        if (h > 40) bldRect(o, P, lu, x, y0 + set, hw, hd, k + seed);
        if (h > 70) bldRect(o, P, lu, x, y0 + h - set - hd, hw, hd, k + seed + 2);
        if ((P.toy || P.night) && h > 70 && r() < 0.55)
          tree(o, P, x + hw / 2 + r() * 4 - 2, y0 + h / 2 + r() * 16 - 8, 3.2 + r() * 1.5);
      }
      return;
    }
    if (lu === 'commercial') {
      let x = x0 + 4;
      while (x < x0 + w - 24) {
        const bw = 26 + r() * 22;
        const bw2 = Math.min(bw, x0 + w - 4 - x);
        bldRect(o, P, lu, x, y0 + 4, bw2, Math.min(32, h * 0.32), seed + x);
        bldRect(
          o,
          P,
          lu,
          x,
          y0 + h - 4 - Math.min(30, h * 0.3),
          bw2,
          Math.min(30, h * 0.3),
          seed + x + 1,
        );
        x += bw + 6;
      }
      return;
    }
    if (lu === 'parking') {
      o.push(
        `<rect x="${f(x0 + 6)}" y="${f(y0 + 6)}" width="${f(w - 12)}" height="${f(h - 60)}" rx="2" fill="${P.night ? '#2A2D2C' : P.toy ? '#A9AAB2' : '#BEBCB2'}"/>`,
      );
      for (let row = 0; row < 4; row++)
        for (let c = 0; c <= 9; c++)
          o.push(
            `<path d="M${f(x0 + 21 + c * 3.1)} ${f(y0 + 15 + row * 15 + (row % 2 ? 3 : 0) - 2.6)}v5.2" stroke="${P.mark}" stroke-width=".18" opacity=".8"/>`,
          );
      bldRect(o, P, lu, x0 + 10, y0 + h - 46, 44, 34, 3);
      bldRect(o, P, lu, x0 + w - 60, y0 + h - 44, 46, 30, 4);
      return;
    }
    if (lu === 'park') {
      for (let k = 0; k < 26; k++)
        tree(o, P, x0 + 8 + r() * (w - 16), y0 + 8 + r() * (h - 16), 3 + r() * 3);
      o.push(
        `<path d="M${f(x0)} ${f(y0 + h * 0.6)}Q${f(x0 + w / 2)} ${f(y0 + h * 0.3)} ${f(x0 + w)} ${f(y0 + h * 0.45)}" fill="none" stroke="${P.walk || P.bg}" stroke-width="2.2"/>`,
      );
      return;
    }
    if (lu === 'school') {
      bldRect(o, P, lu, x0 + 8, y0 + 8, w * 0.55, 34, 1);
      bldRect(o, P, lu, x0 + 8, y0 + 42, 24, 30, 1);
      o.push(
        `<rect x="${f(x0 + w * 0.5)}" y="${f(y0 + h * 0.48)}" width="${f(w * 0.44)}" height="${f(h * 0.42)}" rx="3" fill="${P.field}"/>`,
      );
      if (s > 1.2) label(o, x0 + 8 + w * 0.275, y0 + 25, 'SCHOOL', P, s);
      return;
    }
    if (lu === 'hospital') {
      bldRect(o, P, lu, x0 + w * 0.18, y0 + h * 0.22, w * 0.64, h * 0.5, 0);
      const cx = x0 + w / 2,
        cy = y0 + h * 0.47;
      o.push(
        `<path d="M${f(cx - 6)} ${f(cy)}H${f(cx + 6)}M${f(cx)} ${f(cy - 6)}V${f(cy + 6)}" stroke="${P.toy ? '#E0483B' : P.night ? '#ff8f86' : '#fff'}" stroke-width="3"/>`,
      );
      return;
    }
    if (lu === 'fire') {
      bldRect(o, P, lu, x0 + 10, y0 + 10, 46, 26, 0);
      for (let k = 0; k < 3; k++)
        o.push(
          `<rect x="${f(x0 + 14 + k * 14)}" y="${f(y0 + 33)}" width="10" height="3" fill="${P.night ? '#555' : '#fff'}" opacity=".7"/>`,
        );
      vehicle(o, P, { id: 'f1', kind: 'fire', x: x0 + 30, y: y0 + 46, a: 0, parked: false }, s);
      return;
    }
    if (lu === 'tow') {
      bldRect(o, P, lu, x0 + 8, y0 + 8, 30, 18, 0);
      vehicle(o, P, { id: 't1', kind: 'tow', x: x0 + 60, y: y0 + 20, a: 0 }, s);
      vehicle(o, P, { id: 't2', kind: 'tow', x: x0 + 60, y: y0 + 30, a: 0 }, s);
      return;
    }
    if (lu === 'industrial') {
      bldRect(o, P, lu, x0 + 8, y0 + 8, Math.min(90, w - 16), Math.min(50, h * 0.5), 0);
      return;
    }
  }
  function label(o, x, y, text, P, s, opt) {
    const size = (opt && opt.size) || 10;
    o.push(
      `<g transform="translate(${f(x)} ${f(y)}) scale(${f(1 / s)})${opt && opt.rot ? ' rotate(' + opt.rot + ')' : ''}"><text text-anchor="middle" y="${size * 0.35}" font-size="${size}" font-weight="700" letter-spacing="${opt && opt.ls != null ? opt.ls : 1}" fill="${(opt && opt.fill) || (P.night ? '#9aa1a6' : '#6E726C')}" ${opt && opt.halo ? `stroke="${opt.halo}" stroke-width="3" paint-order="stroke"` : ''}>${esc(text)}</text></g>`,
    );
  }

  // ---------- roads ----------
  function roadsFlat(T, S, P, o, s, view) {
    const cur = P.mode === 'current';
    // sidewalks
    if (P.walk)
      for (const r of T.roads) {
        const w = hwOf(r) + 2.4;
        o.push(
          r.ax === 'h'
            ? `<rect x="${r.from}" y="${f(r.at - w)}" width="${r.to - r.from}" height="${f(2 * w)}" fill="${P.walk}"/>`
            : `<rect x="${f(r.at - w)}" y="${r.from}" width="${f(2 * w)}" height="${r.to - r.from}" fill="${P.walk}"/>`,
        );
      }
    for (const r of T.roads) {
      const w = hwOf(r),
        c = P.road[r.cls];
      if (cur)
        o.push(
          r.ax === 'h'
            ? `<path d="M${r.from} ${r.at}H${r.to}" stroke="${c}" stroke-width="${2 * w}" stroke-linecap="round"/>`
            : `<path d="M${r.at} ${r.from}V${r.to}" stroke="${c}" stroke-width="${2 * w}" stroke-linecap="round"/>`,
        );
      else
        o.push(
          r.ax === 'h'
            ? `<rect x="${r.from}" y="${f(r.at - w)}" width="${r.to - r.from}" height="${f(2 * w)}" fill="${c}"/>`
            : `<rect x="${f(r.at - w)}" y="${r.from}" width="${f(2 * w)}" height="${r.to - r.from}" fill="${c}"/>`,
        );
    }
    // turn-bay widening
    for (const j of T.J)
      if (j.bays)
        for (const r of [j.h, j.v])
          for (const d of dirsOf(r)) {
            const sg = sgn(d);
            const stop = posOn(j, r) - sg * stopClear(j, r);
            const st = stop - sg * 36;
            const out = offOf(r, d, 0) > 0 ? 1 : -1;
            const e0 = r.at + out * hwOf(r),
              e1 = e0 + out * LW[r.cls];
            const taper = st - sg * 10;
            const jEdge = posOn(j, r) - sg * hwOf(crossOf(j, r));
            const poly =
              r.ax === 'h'
                ? [
                    [taper, e0],
                    [st, e1],
                    [jEdge, e1],
                    [jEdge, e0],
                  ]
                : [
                    [e0, taper],
                    [e1, st],
                    [e1, jEdge],
                    [e0, jEdge],
                  ];
            if (P.walk) {
              const p2 =
                r.ax === 'h'
                  ? [
                      [taper, e0],
                      [st, e1 + out * 2.4],
                      [jEdge, e1 + out * 2.4],
                      [jEdge, e0],
                    ]
                  : [
                      [e0, taper],
                      [e1 + out * 2.4, st],
                      [e1 + out * 2.4, jEdge],
                      [e0, jEdge],
                    ];
              o.push(
                `<polygon points="${p2.map((p) => p.map(f).join(',')).join(' ')}" fill="${P.walk}"/>`,
              );
            }
            o.push(
              `<polygon points="${poly.map((p) => p.map(f).join(',')).join(' ')}" fill="${P.road[r.cls]}"/>`,
            );
          }
    // roundabouts
    for (const j of T.J)
      if (j.ring) {
        const R = j.ring,
          rw = 7;
        if (cur) {
          o.push(
            `<circle cx="${j.x}" cy="${j.y}" r="${R - rw / 2 + 4}" fill="none" stroke="${P.road.local}" stroke-width="5"/>`,
          );
          continue;
        }
        if (P.walk) o.push(`<circle cx="${j.x}" cy="${j.y}" r="${R + 2.4}" fill="${P.walk}"/>`);
        o.push(`<circle cx="${j.x}" cy="${j.y}" r="${R}" fill="${P.road.collector}"/>`);
        o.push(
          `<circle cx="${j.x}" cy="${j.y}" r="${R - rw}" fill="${P.toy ? P.lot.park : P.lot.park}" stroke="${P.mark}" stroke-width="0.5"/>`,
        );
        if (P.toy || P.tree) tree(o, P, j.x, j.y, 3.5);
      }
    markings(T, S, P, o, s);
  }
  function markings(T, S, P, o, s) {
    const cur = P.mode === 'current';
    const mw = cur ? 0.18 : Math.max(0.15, 0.7 / s);
    const segs = [];
    for (const r of T.roads) {
      const js = junctionsOn(T, r);
      let prev = r.from;
      for (let i = 0; i <= js.length; i++) {
        const nx = js[i];
        const a0 =
          i === 0
            ? r.from
            : js[i - 1].p +
              (js[i - 1].j.ring
                ? js[i - 1].j.ring + 1
                : hwOf(crossOf(js[i - 1].j, r)) + (js[i - 1].j.cw ? 4 : 0.5));
        const a1 = nx
          ? nx.p - (nx.j.ring ? nx.j.ring + 1 : hwOf(crossOf(nx.j, r)) + (nx.j.cw ? 5 : 1.6))
          : r.to;
        if (a1 - a0 > 2) segs.push({ r, a0, a1 });
        prev = a1;
      }
    }
    const line = (r, off, a0, a1, extra) =>
      r.ax === 'h'
        ? `<path d="M${f(a0)} ${f(r.at + off)}H${f(a1)}" stroke="${P.mark}" stroke-width="${f(mw)}"${extra || ''}/>`
        : `<path d="M${f(r.at + off)} ${f(a0)}V${f(a1)}" stroke="${P.mark}" stroke-width="${f(mw)}"${extra || ''}/>`;
    for (const sg of segs) {
      const r = sg.r;
      if (cur) {
        if (r.cls !== 'local') o.push(line(r, 0, sg.a0, sg.a1));
        continue;
      }
      if (r.cls === 'arterial') {
        o.push(line(r, -0.22, sg.a0, sg.a1), line(r, 0.22, sg.a0, sg.a1));
        const dash = ` stroke-dasharray="3 6"`;
        o.push(line(r, LW.arterial, sg.a0, sg.a1, dash), line(r, -LW.arterial, sg.a0, sg.a1, dash));
        if (P.edge)
          o.push(
            line(r, hwOf(r) - 0.35, sg.a0, sg.a1, ' opacity=".5"'),
            line(r, -hwOf(r) + 0.35, sg.a0, sg.a1, ' opacity=".5"'),
          );
      } else if (r.cls === 'collector') o.push(line(r, 0, sg.a0, sg.a1));
    }
    if (cur) return;
    // stop bars, bay lines and arrows at controlled approaches
    for (const j of T.J) {
      if (j.ctrl === 'none' || j.ring) {
        if (j.ring)
          for (const r of [j.h, j.v])
            for (const d of dirsOf(r)) {
              // yield teeth
              if (!j.legs[legFor[d]]) continue;
              const sg = sgn(d),
                a = posOn(j, r) - sg * (j.ring + 2);
              for (let k = 0; k < 4; k++) {
                const p = ((offOf(r, d, 0) * (0.25 + k * 0.42)) / 0.5) * 0.5;
                const [x, y] = r.ax === 'h' ? [a, r.at + p] : [r.at + p, a];
                o.push(`<circle cx="${f(x)}" cy="${f(y)}" r="0.35" fill="${P.mark}"/>`);
              }
            }
        continue;
      }
      for (const r of [j.h, j.v])
        for (const d of dirsOf(r)) {
          if (!j.legs[legFor[d]]) continue;
          const stops =
            j.ctrl === 'allway' ||
            isSig(j) ||
            (j.ctrl === 'stop' && (j.major === 'h' ? r.ax === 'v' : r.ax === 'h'));
          if (!stops) continue;
          const sg = sgn(d),
            a = posOn(j, r) - sg * stopClear(j, r);
          const extra = j.bays ? 1 : 0;
          const width = (NL[r.cls] + extra) * LW[r.cls];
          const o0 = offOf(r, d, 0) > 0 ? 0 : -width;
          const bw = Math.max(0.4, 1.4 / s);
          o.push(
            r.ax === 'h'
              ? `<rect x="${f(a - (sg > 0 ? bw : 0))}" y="${f(r.at + o0)}" width="${f(bw)}" height="${f(width)}" fill="${P.mark}"/>`
              : `<rect x="${f(r.at + o0)}" y="${f(a - (sg > 0 ? bw : 0))}" width="${f(width)}" height="${f(bw)}" fill="${P.mark}"/>`,
          );
          const slots = [];
          for (let k = 0; k < NL[r.cls]; k++)
            slots.push({
              slot: k + extra,
              mv: j.bays
                ? k === NL[r.cls] - 1
                  ? 'tr'
                  : 't'
                : NL[r.cls] === 1
                  ? 'ltr'
                  : k === 0
                    ? 'lt'
                    : 'tr',
            });
          if (j.bays) {
            slots.push({ slot: 0, mv: 'l' });
            const b0 = a - sg * 36;
            o.push(
              r.ax === 'h'
                ? line(r, offOf(r, d, 0) * 2, b0, a, ' stroke-dasharray="1.2 1.2"')
                : line(r, offOf(r, d, 0) * 2, b0, a, ' stroke-dasharray="1.2 1.2"'),
            );
          }
          for (const sl of slots) arrow(o, P, r, d, sl.slot, a - sg * 4, sl.mv, s);
        }
    }
  }
  function arrow(o, P, r, d, slot, a, mv, s) {
    const [x, y] = ptOf(r, d, slot, a);
    const sw = f(Math.max(0.3, 1 / s));
    let p = '';
    if (mv.includes('t')) p += 'M-4.5 0H0M-1.2 -1.1L0 0L-1.2 1.1';
    if (mv.includes('l')) p += 'M-4.5 0H-2Q-1 0 -1 -1V-1.6M-2 -0.8L-1 -1.8L0 -0.8';
    if (mv.includes('r')) p += 'M-4.5 0H-2Q-1 0 -1 1V1.6M-2 0.8L-1 1.8L0 0.8';
    o.push(
      `<path transform="translate(${f(x)} ${f(y)}) rotate(${ang[d]})" d="${p}" fill="none" stroke="${P.mark}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`,
    );
  }
  function crossings(T, S, P, o, s) {
    if (P.mode === 'current') return;
    const zebra = (r, a, kind) => {
      // stripes parallel to traffic across full width
      const w = hwOf(r) + (r.id === 'king' && Math.abs(a - 420) < 30 ? LW.arterial : 0),
        n = Math.floor((2 * w) / 1.2);
      const col = kind === 'school' ? P.zone : P.mark;
      for (let k = 0; k < n; k++) {
        const off = -w + 0.3 + k * 1.2;
        o.push(
          r.ax === 'h'
            ? `<rect x="${f(a - 1.5)}" y="${f(r.at + off)}" width="3" height="0.6" fill="${col}"/>`
            : `<rect x="${f(r.at + off)}" y="${f(a - 1.5)}" width="0.6" height="3" fill="${col}"/>`,
        );
      }
      if (kind === 'pxo')
        for (const sd of [-1, 1]) {
          const [x, y] = r.ax === 'h' ? [a, r.at + sd * (w + 1.6)] : [r.at + sd * (w + 1.6), a];
          o.push(
            `<g transform="translate(${f(x)} ${f(y)}) scale(${f(1 / s)})"><rect x="-4.5" y="-4.5" width="9" height="9" transform="rotate(45)" fill="#E9B949" stroke="#2C342E" stroke-width="1"/></g>`,
          );
        }
    };
    for (const j of T.J)
      if (j.cw)
        for (const r of [j.h, j.v])
          for (const sd of [-1, 1]) {
            if (!j.legs[sd < 0 ? (r.ax === 'h' ? 'w' : 'n') : r.ax === 'h' ? 'e' : 's']) continue;
            const c = crossOf(j, r);
            zebra(r, posOn(j, r) + sd * (hwOf(c) + 2.5), 'cw');
          }
    const elgin = T.roads.find((r) => r.id === 'elgin');
    if (elgin && !S.vacant) zebra(elgin, 675, 'school');
    const king = T.roads.find((r) => r.id === 'king');
    if (king && S.pxo) zebra(king, 330, 'pxo');
  }
  function zones(T, S, P, o, s) {
    if (P.mode === 'current' || S.vacant) return;
    const list = S.zones != null ? S.zones : 'school:elgin:600-750';
    for (const z of list.split(',').filter(Boolean)) {
      const [kind, rid, rg] = z.split(':');
      const r = T.roads.find((x) => x.id === rid);
      if (!r) continue;
      const [a0, a1] = rg.split('-').map(Number);
      const w = hwOf(r);
      const col = kind === 'school' ? P.zone : kind === 'slow' ? '#7FA6C9' : '#C99A7F';
      o.push(
        r.ax === 'h'
          ? `<rect x="${a0}" y="${f(r.at - w)}" width="${a1 - a0}" height="${f(2 * w)}" fill="${col}" opacity=".32"/>`
          : `<rect x="${f(r.at - w)}" y="${a0}" width="${f(2 * w)}" height="${a1 - a0}" fill="${col}" opacity=".32"/>`,
      );
      const num = kind === 'school' ? 40 : kind === 'slow' ? 30 : 60;
      for (const [a, sd] of [
        [a0 + 10, 1],
        [a1 - 10, -1],
      ]) {
        const [x, y] = r.ax === 'h' ? [a, r.at + sd * (w + 3.4)] : [r.at + sd * (w + 3.4), a];
        o.push(
          `<g transform="translate(${f(x)} ${f(y)}) scale(${f(1 / s)})"><circle r="8.5" fill="#fff" stroke="${kind === 'school' ? '#C98A1E' : '#C24A3F'}" stroke-width="2.2"/><text y="3.4" text-anchor="middle" font-size="9" font-weight="700" fill="#222">${num}</text></g>`,
        );
      }
    }
  }
  function controlsFlat(T, S, P, o, s, signalsByLane) {
    const cur = P.mode === 'current';
    for (const j of T.J) {
      if (cur) {
        if (j.ctrl === 'stop' || j.ctrl === 'allway') {
          o.push(
            `<circle cx="${j.x}" cy="${j.y}" r="3" fill="${P.stop}" stroke="${P.mark}" stroke-width="0.5"/>`,
          );
          if (j.ctrl === 'allway')
            o.push(`<circle cx="${j.x}" cy="${j.y}" r="1.5" fill="${P.mark}"/>`);
        }
        if (isSig(j))
          for (const r of [j.h, j.v])
            for (const d of dirsOf(r)) {
              if (!j.legs[legFor[d]]) continue;
              const a = posOn(j, r) - sgn(d) * hwOf(crossOf(j, r));
              const [x, y] = ptOf(r, d, 0, a);
              const st = laneSignal(j, r, d, 0, false, S);
              o.push(`<circle cx="${f(x)}" cy="${f(y)}" r="1.5" fill="${P.sig[st]}"/>`);
            }
        continue;
      }
      if (j.ctrl === 'stop' || j.ctrl === 'allway') {
        for (const r of [j.h, j.v])
          for (const d of dirsOf(r)) {
            if (!j.legs[legFor[d]]) continue;
            if (j.ctrl === 'stop' && (j.major === 'h' ? r.ax === 'h' : r.ax === 'v')) continue;
            const a = posOn(j, r) - sgn(d) * (stopClear(j, r) + 1.6);
            const side = offOf(r, d, 0) > 0 ? 1 : -1;
            const [x, y] =
              r.ax === 'h'
                ? [a, r.at + side * (hwOf(r) + (P.walk ? 1.4 : 1.2))]
                : [r.at + side * (hwOf(r) + (P.walk ? 1.4 : 1.2)), a];
            const R = Math.max(1.4, (P.toy ? 6 : 5) / s);
            const pts = [];
            for (let k = 0; k < 8; k++) {
              const t = Math.PI / 8 + (k * Math.PI) / 4;
              pts.push(f(x + R * Math.cos(t)) + ',' + f(y + R * Math.sin(t)));
            }
            o.push(
              `<polygon points="${pts.join(' ')}" fill="${P.stop}" stroke="#fff" stroke-width="${f(Math.max(0.2, (P.toy ? 1.4 : 1) / s))}"/>`,
            );
          }
      }
      if (isSig(j))
        for (const r of [j.h, j.v])
          for (const d of dirsOf(r)) {
            if (!j.legs[legFor[d]]) continue;
            const sg = sgn(d),
              a = posOn(j, r) - sg * stopClear(j, r);
            const bw = Math.max(0.9, 3.2 / s);
            const slots = [];
            for (let k = 0; k < NL[r.cls]; k++)
              slots.push({ slot: k + (j.bays ? 1 : 0), bay: false, k });
            if (j.bays) slots.push({ slot: 0, bay: true, k: -1 });
            for (const sl of slots) {
              const st = laneSignal(j, r, d, sl.k, sl.bay, S);
              const off = offOf(r, d, sl.slot),
                half = LW[r.cls] / 2 - 0.25;
              const [cx, cy] = ptOf(r, d, sl.slot, a + sg * (bw / 2 - 0.2));
              o.push(
                r.ax === 'h'
                  ? `<rect x="${f(cx - bw / 2)}" y="${f(cy - half)}" width="${f(bw)}" height="${f(2 * half)}" rx="${f(bw / 3)}" fill="${P.sig[st]}" stroke="${P.night ? '#000' : '#fff'}" stroke-width="${f(Math.min(0.2, 0.6 / s))}"/>`
                  : `<rect x="${f(cx - half)}" y="${f(cy - bw / 2)}" width="${f(2 * half)}" height="${f(bw)}" rx="${f(bw / 3)}" fill="${P.sig[st]}" stroke="${P.night ? '#000' : '#fff'}" stroke-width="${f(Math.min(0.2, 0.6 / s))}"/>`,
              );
              if (sl.bay && st === 'g' && S.phase === 'left') {
                const [ax, ay] = ptOf(r, d, sl.slot, a - sg * 2.5);
                o.push(
                  `<g transform="translate(${f(ax)} ${f(ay)}) rotate(${ang[d]}) scale(${f(1 / s)})"><path d="M-6 3H0V-5M-3 -2L0 -5L3 -2" fill="none" stroke="${P.sig.g}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`,
                );
              }
            }
            if (P.toy && (!P.refined || s >= 3.5)) {
              // signal head on a pole at the far-right corner
              const side = offOf(r, d, 0) > 0 ? 1 : -1;
              const [x, y] =
                r.ax === 'h'
                  ? [a + sg * 1.5, r.at + side * (hwOf(r) + 1.4)]
                  : [r.at + side * (hwOf(r) + 1.4), a + sg * 1.5];
              const st = laneSignal(j, r, d, 0, false, S);
              o.push(
                `<g transform="translate(${f(x)} ${f(y)}) rotate(${ang[d] + 90}) scale(${f(1 / s)})"><rect x="-4" y="-10" width="8" height="20" rx="3" fill="#22212B"/>${['r', 'a', 'g'].map((c, i) => `<circle cx="0" cy="${-5.5 + i * 5.5}" r="2" fill="${st === c ? P.sig[c] : '#4a4955'}"/>`).join('')}</g>`,
              );
            }
          }
    }
  }
  function congestionFlat(T, S, P, o, s, snap) {
    if (S.traffic === '0') return;
    const w =
      P.mode === 'current'
        ? Math.min(3, Math.max(1.6, 3 / s))
        : Math.min(2.4, Math.max(1.1, 4 / s));
    for (const b of snap.bands) {
      const c = P.cong[b.L];
      const pts = (() => {
        const p0 = ptOf(b.r, b.d, b.bay ? 0 : b.slot, b.a0),
          p1 = ptOf(b.r, b.d, b.bay ? 0 : b.slot, b.a1);
        return [p0, p1];
      })();
      if (!b.bay && b.r.id === 'king' && S.T.byId['king-main'] && S.T.byId['king-main'].bays) {
        // shift the band onto through lanes inside the bay region
        const rg = bayRange({
          j: S.T.byId['king-main'],
          d: b.d,
          a1: 420 - sgn(b.d) * stopClear(S.T.byId['king-main'], b.r),
        });
        if (inRange(b.a1, rg)) {
          const q0 = ptOf(b.r, b.d, b.slot, b.a0),
            q1 = ptOf(b.r, b.d, b.slot, rg[0]),
            q2 = ptOf(b.r, b.d, b.slot + 1, rg[0]),
            q3 = ptOf(b.r, b.d, b.slot + 1, b.a1);
          seg(o, [q0, q1, q2, q3], c, w, b.L, P, s);
          continue;
        }
      }
      seg(o, pts, c, w, b.L, P, s);
    }
  }
  function seg(o, pts, c, w, L, P, s) {
    const d = 'M' + pts.map((p) => p.map(f).join(' ')).join('L');
    if (P.toy)
      o.push(
        `<path d="${d}" fill="none" stroke="#fff" stroke-width="${f(w + (1.4 / s) * 1.5)}" stroke-linecap="round" opacity=".9"/>`,
      );
    o.push(
      `<path d="${d}" fill="none" stroke="${c}" stroke-width="${f(w)}" stroke-linecap="${P.mode === 'current' ? 'butt' : 'round'}"${P.mode === 'current' ? '' : ' opacity=".92"'}/>`,
    );
    if (L === 3 && P.mode !== 'current')
      o.push(
        `<path d="${d}" fill="none" stroke="${P.night ? '#fff' : '#F8E9E0'}" stroke-width="${f(w * 0.28)}" stroke-dasharray="${f(1.2)} ${f(3)}"/>`,
      );
  }

  // ---------- schematic ----------
  function schematic(T, S, P, o, s, snap) {
    for (const r of T.roads) {
      const W = (r.cls === 'arterial' ? 10 : r.cls === 'collector' ? 7 : 4) / s;
      const casing = P.night ? '#000' : '#fff';
      o.push(
        r.ax === 'h'
          ? `<path d="M${r.from} ${r.at}H${r.to}" stroke="${casing}" stroke-width="${f(W + 3 / s)}"/>`
          : `<path d="M${r.at} ${r.from}V${r.to}" stroke="${casing}" stroke-width="${f(W + 3 / s)}"/>`,
      );
    }
    for (const r of T.roads) {
      const W = (r.cls === 'arterial' ? 10 : r.cls === 'collector' ? 7 : 4) / s;
      const segs = snap.segs.filter((x) => x.r === r);
      const base = S.traffic === '0' ? P.line : P.lineMuted;
      o.push(
        r.ax === 'h'
          ? `<path d="M${r.from} ${r.at}H${r.to}" stroke="${r.cls === 'local' ? P.lineMuted : base}" stroke-width="${f(W)}"/>`
          : `<path d="M${r.at} ${r.from}V${r.to}" stroke="${r.cls === 'local' ? P.lineMuted : base}" stroke-width="${f(W)}"/>`,
      );
      if (S.traffic === '0') continue;
      for (const sg of segs) {
        if (sg.level == null) continue;
        const off = (W / 4) * (offOf(r, sg.d, 0) > 0 ? 1 : -1);
        const a0 = sg.a0,
          a1 = sg.a1;
        const d =
          r.ax === 'h'
            ? `M${f(a0)} ${f(r.at + off)}H${f(a1)}`
            : `M${f(r.at + off)} ${f(a0)}V${f(a1)}`;
        o.push(
          `<path d="${d}" stroke="${P.cong[sg.level]}" stroke-width="${f(W / 2 - 0.4 / s)}"/>`,
        );
        if (sg.level === 3)
          o.push(
            `<path d="${d}" stroke="${P.night ? '#fff' : '#F8E9E0'}" stroke-width="${f(1 / s)}" stroke-dasharray="${f(2 / s)} ${f(4 / s)}"/>`,
          );
      }
    }
    for (const j of T.J) {
      const g = [];
      const k = 1 / s;
      if (j.ctrl === 'none')
        g.push(`<circle r="2.6" fill="${P.surface}" stroke="${P.line}" stroke-width="1.2"/>`);
      if (j.ctrl === 'roundabout')
        g.push(`<circle r="7" fill="${P.surface}" stroke="${P.line}" stroke-width="3"/>`);
      if (isSig(j)) {
        g.push(`<circle r="8.5" fill="${P.surface}" stroke="${P.line}" stroke-width="1.6"/>`);
        const ph = S.phase || 'ew';
        const ew = ph === 'ew' ? 'g' : ph === 'ew-amber' ? 'a' : 'r',
          ns = ph === 'ns' ? 'g' : 'r';
        g.push(
          `<circle cx="-4" r="2.2" fill="${P.sig[ew]}"/><circle cx="4" r="2.2" fill="${P.sig[ew]}"/><circle cy="-4" r="2.2" fill="${P.sig[ns]}"/><circle cy="4" r="2.2" fill="${P.sig[ns]}"/>`,
        );
        if (ph === 'left' || j.ctrl === 'signal-left')
          g.push(
            `<path d="M-2 2.5V-1.5H1.5" stroke="${P.sig.g}" stroke-width="1.4" fill="none" transform="translate(0 0)"/>`,
          );
      }
      if (j.ctrl === 'allway') {
        const pts = [];
        for (let i = 0; i < 8; i++) {
          const t = Math.PI / 8 + (i * Math.PI) / 4;
          pts.push(f(7 * Math.cos(t)) + ',' + f(7 * Math.sin(t)));
        }
        g.push(
          `<polygon points="${pts.join(' ')}" fill="${P.stop}" stroke="${P.surface}" stroke-width="1.2"/><circle r="2.2" fill="${P.surface}"/>`,
        );
      }
      if (j.ctrl === 'stop') {
        g.push(`<circle r="2.6" fill="${P.surface}" stroke="${P.line}" stroke-width="1.2"/>`);
        const minorV = j.major === 'h';
        for (const [dx, dy, leg] of minorV
          ? [
              [0, -11, 'n'],
              [0, 11, 's'],
            ]
          : [
              [-11, 0, 'w'],
              [11, 0, 'e'],
            ]) {
          if (!j.legs[leg]) continue;
          const pts = [];
          for (let i = 0; i < 8; i++) {
            const t = Math.PI / 8 + (i * Math.PI) / 4;
            pts.push(f(dx + 3.6 * Math.cos(t)) + ',' + f(dy + 3.6 * Math.sin(t)));
          }
          g.push(
            `<polygon points="${pts.join(' ')}" fill="${P.stop}" stroke="${P.surface}" stroke-width=".8"/>`,
          );
        }
      }
      if (g.length)
        o.push(`<g transform="translate(${j.x} ${j.y}) scale(${f(k)})">${g.join('')}</g>`);
    }
    if (!S.vacant) {
      // school zone dashed outline
      const el = T.roads.find((r) => r.id === 'elgin');
      if (el)
        o.push(
          `<rect x="600" y="${600 - 12 / s}" width="150" height="${f(24 / s)}" rx="${f(6 / s)}" fill="${P.zone}" opacity=".18" stroke="${P.zone}" stroke-width="${f(1.5 / s)}" stroke-dasharray="${f(4 / s)} ${f(3 / s)}"/>`,
        );
    }
  }

  // ---------- overlays ----------
  function overlays(T, S, P, o, s, snap, view) {
    const k = 1 / s;
    if (S.ghost) {
      const [kind, rest] = S.ghost.split(':');
      const n = rest.split(',').map(Number);
      const bad = !!S.ghostBad;
      const col = bad ? '#C2453A' : P.sel;
      const ghostRoad = (x1, y1, x2, y2, w) => {
        const horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
        const rx = Math.min(x1, x2),
          ry = Math.min(y1, y2);
        const rect = horiz
          ? [rx, y1 - w, Math.abs(x2 - x1), 2 * w]
          : [x1 - w, ry, 2 * w, Math.abs(y2 - y1)];
        o.push(
          `<rect x="${f(rect[0])}" y="${f(rect[1])}" width="${f(rect[2])}" height="${f(rect[3])}" fill="${col}" opacity=".22"/>`,
        );
        o.push(
          `<rect x="${f(rect[0])}" y="${f(rect[1])}" width="${f(rect[2])}" height="${f(rect[3])}" fill="none" stroke="${col}" stroke-width="${f(2 * k)}" stroke-dasharray="${f(6 * k)} ${f(4 * k)}"/>`,
        );
      };
      if (kind === 'road') {
        ghostRoad(n[0], n[1], n[2], n[3], n[4] || 3.3);
        for (const [x, y] of [
          [n[0], n[1]],
          [n[2], n[3]],
        ])
          o.push(
            `<g transform="translate(${f(x)} ${f(y)}) scale(${f(k)})"><circle r="22" fill="${col}" opacity=".12"/><circle r="22" fill="none" stroke="${col}" stroke-width="1.5" stroke-dasharray="3 3"/><circle r="6" fill="#fff" stroke="${col}" stroke-width="3"/></g>`,
          );
      }
      if (kind === 'grid') {
        const [x1, y1, x2, y2, b] = n;
        const xs = [],
          ys = [];
        for (let x = x1; x <= x2 + 0.1; x += b) xs.push(x);
        if (xs[xs.length - 1] < x2 - 1) xs.push(x2);
        for (let y = y1; y <= y2 + 0.1; y += b) ys.push(y);
        if (ys[ys.length - 1] < y2 - 1) ys.push(y2);
        for (const x of xs) ghostRoad(x, y1, x, y2, 3);
        for (const y of ys) ghostRoad(x1, y, x2, y, 3);
        for (const x of xs)
          for (const y of ys)
            o.push(
              `<g transform="translate(${f(x)} ${f(y)}) scale(${f(k)})"><circle r="5" fill="#fff" stroke="${col}" stroke-width="2.5"/></g>`,
            );
      }
      if (kind === 'zone') {
        const [x1, y1, x2, y2] = n;
        o.push(
          `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" fill="${col}" opacity=".1" stroke="${col}" stroke-width="${f(2 * k)}" stroke-dasharray="${f(8 * k)} ${f(5 * k)}"/>`,
        );
        for (const r of T.roads) {
          // roads whose midpoint segment lies inside
          for (const sgm of junctionsOn(T, r)
            .map((x, i, arr) => (i ? [arr[i - 1].p, x.p] : null))
            .filter(Boolean)) {
            const m = (sgm[0] + sgm[1]) / 2;
            const [mx, my] = r.ax === 'h' ? [m, r.at] : [r.at, m];
            if (mx > x1 && mx < x2 && my > y1 && my < y2)
              o.push(
                r.ax === 'h'
                  ? `<path d="M${sgm[0]} ${r.at}H${sgm[1]}" stroke="${col}" stroke-width="${f(hwOf(r) * 2 + 2.5 * k)}" opacity=".35"/>`
                  : `<path d="M${r.at} ${sgm[0]}V${sgm[1]}" stroke="${col}" stroke-width="${f(hwOf(r) * 2 + 2.5 * k)}" opacity=".35"/>`,
              );
          }
        }
      }
      if (bad && S.ghostBad !== '1') {
        const tx = S.ghostAt ? S.ghostAt.split(',').map(Number) : [n[2], n[3]];
        const w = S.ghostBad.length * 6.4 + 22;
        o.push(
          `<g transform="translate(${f(tx[0])} ${f(tx[1])}) scale(${f(k)})"><rect x="${f(-w / 2)}" y="-46" width="${f(w)}" height="26" rx="6" fill="#C2453A"/><path d="M-6 -21L0 -14L6 -21Z" fill="#C2453A"/><text x="0" y="-29" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${esc(S.ghostBad)}</text></g>`,
        );
      }
    }
    if (S.preview) {
      const j = T.byId[S.preview];
      if (j)
        o.push(
          `<g transform="translate(${j.x} ${j.y}) scale(${f(k)})"><circle r="46" fill="${P.sel}" opacity=".1"/><circle r="46" fill="none" stroke="${P.sel}" stroke-width="2.5" stroke-dasharray="7 5"/></g>`,
        );
    }
    if (S.select) {
      const id = S.select;
      if (T.byId[id]) {
        const j = T.byId[id];
        o.push(
          `<g transform="translate(${j.x} ${j.y}) scale(${f(k)})"><circle r="${P.toy ? 50 : 46}" fill="none" stroke="${P.night ? '#000' : '#fff'}" stroke-width="7" opacity=".7"/><circle r="${P.toy ? 50 : 46}" fill="none" stroke="${P.sel}" stroke-width="3.5"/></g>`,
        );
      } else if (id.startsWith('road:')) {
        const [rid, rg] = id.slice(5).split('@');
        const r = T.roads.find((x) => x.id === rid);
        if (r) {
          const [a0, a1] = rg.split('-').map(Number);
          o.push(
            r.ax === 'h'
              ? `<path d="M${a0} ${r.at}H${a1}" stroke="${P.sel}" stroke-width="${f(hwOf(r) * 2 + 6 * k)}" fill="none" opacity=".35" stroke-linecap="round"/><path d="M${a0} ${r.at}H${a1}" stroke="${P.sel}" stroke-width="${f(3 * k)}" fill="none"/>`
              : `<path d="M${r.at} ${a0}V${a1}" stroke="${P.sel}" stroke-width="${f(hwOf(r) * 2 + 6 * k)}" opacity=".35" stroke-linecap="round"/>`,
          );
        }
      } else {
        const g = snap.A.find((x) => x.id === id);
        if (g)
          o.push(
            `<g transform="translate(${f(g.x)} ${f(g.y)}) scale(${f(k)})"><circle r="15" fill="${P.sel}" opacity=".16"/><circle r="15" fill="none" stroke="${P.sel}" stroke-width="3"/></g>`,
          );
      }
    }
    if (S.link) {
      const [a, b] = S.link.split('>');
      const g1 = snap.A.find((x) => x.id === a),
        g2 = snap.A.find((x) => x.id === b);
      if (g1 && g2)
        o.push(
          `<path d="M${f(g1.x)} ${f(g1.y)}L${f(g2.x)} ${f(g2.y)}" stroke="${P.sel}" stroke-width="${f(2 * k)}" stroke-dasharray="${f(4 * k)} ${f(3 * k)}"/><g transform="translate(${f(g2.x)} ${f(g2.y)}) scale(${f(k)})"><circle r="11" fill="none" stroke="${P.sel}" stroke-width="2" stroke-dasharray="3 2"/></g>`,
        );
    }
  }
  function emotesLayer(S, P, o, s, snap, view) {
    if (S.emotes === '0') return;
    const cap = Number(S.emotes || 6);
    const cx = (view.x0 + view.x1) / 2,
      cy = (view.y0 + view.y1) / 2;
    const list = snap.A.filter(
      (g) =>
        g.emote &&
        EMOTES[g.emote] &&
        g.x > view.x0 &&
        g.x < view.x1 &&
        g.y > view.y0 + 30 / s &&
        g.y < view.y1,
    )
      .sort(
        (a, b) =>
          EMOTES[a.emote].sev - EMOTES[b.emote].sev ||
          Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy),
      )
      .slice(0, cap);
    const size = P.toy ? (s < 1.2 ? 20 : 26) : P.mode === 'schem' ? 20 : 24;
    for (const g of list)
      o.push(
        `<g transform="translate(${f(g.x)} ${f(g.y)}) scale(${f(1 / s)}) translate(0 -6)">${bubble(g.emote, P, size)}</g>`,
      );
  }
  function pinsLayer(S, P, o, s) {
    if (!S.pins) return;
    for (const p of S.pins.split(';').filter(Boolean)) {
      const [x, y, lab, tone, text] = p.split(',');
      const c =
        tone === 'w' ? '#C98A1E' : tone === 'i' ? '#4F5B66' : tone === 'g' ? '#2F7A4F' : '#C2453A';
      let g;
      if (P.toy)
        g = `<path d="M0 0L-7 -14H7Z" fill="#22212B"/><circle cy="-24" r="15" fill="#22212B"/><circle cy="-27" r="15" fill="${c}" stroke="#22212B" stroke-width="2.5"/><text y="-22" text-anchor="middle" font-size="15" font-weight="700" fill="#fff">${esc(lab)}</text>`;
      else
        g = `<path d="M0 0L-6 -12H6Z" fill="${c}"/><rect x="-14" y="-38" width="28" height="28" rx="${P.mode === 'schem' ? 4 : 14}" fill="${c}" stroke="#fff" stroke-width="2.5"/><text y="-19" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">${esc(lab)}</text>`;
      if (text) {
        const w = text.length * 6.6 + 18;
        g += `<rect x="18" y="-36" width="${f(w)}" height="24" rx="${P.mode === 'schem' ? 3 : 12}" fill="${P.night ? '#111' : '#fff'}" stroke="${c}" stroke-width="1.5"/><text x="${f(18 + w / 2)}" y="-19.5" text-anchor="middle" font-size="12" font-weight="700" fill="${P.night ? '#eee' : '#222'}">${esc(text)}</text>`;
      }
      o.push(`<g transform="translate(${x} ${y}) scale(${f(1 / s)})">${g}</g>`);
    }
  }
  function streetLabels(T, S, P, o, s, view) {
    if (S.labels !== '1') return;
    for (const r of T.roads) {
      if (r.cls === 'local' && s < 1.2) continue;
      const vis =
        r.ax === 'h' ? r.at > view.y0 && r.at < view.y1 : r.at > view.x0 && r.at < view.x1;
      if (!vis) continue;
      const a =
        r.ax === 'h'
          ? Math.max(
              view.x0 + 70 / s,
              Math.min(view.x1 - 70 / s, (view.x0 + view.x1) / 2 + 110 / s),
            )
          : Math.max(
              view.y0 + 60 / s,
              Math.min(view.y1 - 60 / s, (view.y0 + view.y1) / 2 - 140 / s),
            );
      const off = hwOf(r) + (P.walk ? 2.4 : 0) + 9 / s;
      const [x, y] = r.ax === 'h' ? [a, r.at - off] : [r.at - off, a];
      label(o, x, y, P.mode === 'schem' ? r.name.toUpperCase() : r.name, P, s, {
        rot: r.ax === 'v' ? -90 : 0,
        size: P.mode === 'schem' ? 11 : 11,
        ls: P.mode === 'schem' ? 1.2 : 0.2,
        fill: P.night ? '#C9CDD1' : '#3A3F3B',
        halo: P.night ? '#000' : 'rgba(255,255,255,.85)',
      });
    }
  }

  // ---------- refined toy town (round 2) ----------
  const RP = {
    mode: 'flat',
    toy: true,
    refined: true,
    font: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    bg: '#E4E1D4',
    ground: '#DFE2CC',
    road: { local: '#76787C', collector: '#717377', arterial: '#6C6E73' },
    mark: '#F4F1E6',
    walk: '#ECE8DC',
    curb: '#CFC7B3',
    edge: false,
    lot: {
      residential: '#D8DEC4',
      apartments: '#D8DEC4',
      commercial: '#E2DFD4',
      industrial: '#DDD9CE',
      school: '#D8DEC4',
      hospital: '#DFDDD3',
      fire: '#E2DFD4',
      tow: '#DDD9CE',
      park: '#CDD9B6',
      parking: '#E2DFD4',
      vacant: '#DBDFC6',
    },
    drive: '#E5E0D2',
    paving: '#E3DFD3',
    asphalt: '#8E9093',
    hedge: '#A8BD92',
    fence: '#BDB39F',
    tree: '#A0BA8A',
    treeDark: '#93AE7E',
    treeHi: '#B6CAA1',
    shadow: '#4A5536',
    shadowA: 0.16,
    field: '#C6D7A7',
    fieldLine: '#F4F2EA',
    houses: [
      ['#D3AF9E', '#BD9887', '#A98777'],
      ['#AFB7C3', '#99A2B0', '#878F9D'],
      ['#D9CCAB', '#C4B693', '#AFA07F'],
      ['#B9C4A9', '#A3AF93', '#8F9B7F'],
      ['#CCC4B8', '#B6AEA1', '#A1998C'],
    ],
    shop: {
      roofs: ['#D7D2C8', '#CED4D5', '#DDD4C4'],
      parapet: '#BEB8AC',
      side: '#AAA397',
      unit: '#F2EFE8',
    },
    apt: { roof: '#D0CABF', parapet: '#B5AFA3', side: '#9D978B', unit: '#F2EFE8' },
    school: { roof: '#DDCAA1', dark: '#CAB78C', side: '#B4A17B' },
    hospital: { roof: '#E7E2D9', side: '#C4BDB1', cross: '#C9908A' },
    ind: { roof: '#D0CDC5', line: '#BAB6AD', side: '#AAA69D' },
    door: '#B9A79A',
    cong: ['#25683F', '#F2CD4F', '#E8833A', '#6E1A1A'],
    sig: { g: '#2E9E62', a: '#F0A630', r: '#DE4436' },
    stop: '#D8433A',
    cars: ['#3E6FCB', '#2A8C86', '#F2EFE8', '#6A5AB0', '#4B5360'],
    chaos: '#E0452F',
    parked: '#B9BBB8',
    crash: '#2F2B2A',
    broken: '#F0A630',
    van: '#ECEAE4',
    truckCab: '#4E5A6E',
    trailer: '#F4F1EA',
    amb: '#FFFFFF',
    fire: '#C8372D',
    tow: '#F2B233',
    crew: '#F28C28',
    ped: '#3A3550',
    sel: '#2E64E0',
    ink: '#22212B',
    glyph: '#22212B',
    surface: '#FFFDF7',
    glass: '#2E3440',
    flash: ['#3D8FF0', '#E0483B'],
    hazard: '#F0A630',
    zone: '#F2C14E',
    vehOutline: '#22212B',
    brakeLight: '#FF3B30',
  };
  const RN = Object.assign({}, RP, {
    night: true,
    lights: true,
    bg: '#171A22',
    ground: '#1E222B',
    road: { local: '#3A3E48', collector: '#383C46', arterial: '#363A44' },
    mark: '#9A9CA6',
    walk: '#2A2E38',
    curb: '#343844',
    lot: {
      residential: '#222A2B',
      apartments: '#222A2B',
      commercial: '#272A31',
      industrial: '#26272B',
      school: '#222A2B',
      hospital: '#272A31',
      fire: '#272A31',
      tow: '#26272B',
      park: '#1F2A23',
      parking: '#272A31',
      vacant: '#212829',
    },
    drive: '#2C303A',
    paving: '#2B2F38',
    asphalt: '#33363D',
    hedge: '#2A3A2E',
    fence: '#3A3D44',
    tree: '#2B3F31',
    treeDark: '#24362A',
    treeHi: '#34493A',
    shadowA: 0,
    field: '#25352A',
    fieldLine: '#4A5150',
    houses: [
      ['#4A3F3F', '#41373A', '#2B282C'],
      ['#3C4252', '#353A49', '#262A35'],
      ['#4A4639', '#413D32', '#2D2A23'],
      ['#3B4537', '#343D31', '#252C23'],
      ['#45413D', '#3D3936', '#2B2826'],
    ],
    shop: {
      roofs: ['#3E3D3D', '#3A3F44', '#423E38'],
      parapet: '#2F2F33',
      side: '#222328',
      unit: '#55565C',
    },
    apt: { roof: '#3D3B3A', parapet: '#2E2D2F', side: '#202024', unit: '#55565C' },
    school: { roof: '#4A4433', dark: '#403B2D', side: '#2B271F' },
    hospital: { roof: '#4A4848', side: '#2C2B2E', cross: '#B87B75' },
    ind: { roof: '#3B3B3D', line: '#333336', side: '#232326' },
    door: '#3A3734',
    win: '#FFD36E',
    cong: ['#2F8A57', '#F2CD4F', '#E8833A', '#FF6B6B'],
    sig: { g: '#3FCB7E', a: '#FFB840', r: '#FF5A4E' },
    van: '#C9CCC6',
    truckCab: '#6E7A86',
    trailer: '#9DA3A8',
    ped: '#D4CEF2',
    ink: '#F2F0FA',
    glyph: '#0B0C10',
    surface: '#22263A',
    glass: '#596273',
    vehOutline: '#0B0C10',
    parked: '#4E525B',
  });
  PAL.r = RP;
  PAL.rn = RN;
  const LUR = Object.assign({}, LU, { '1,3': 'apartments', '5,3': 'apartments' });
  const MINPX = { local: 3, collector: 4.5, arterial: 6.5 };
  function rr(o, x, y, w, h, fill, rx, extra) {
    if (w <= 0 || h <= 0) return;
    if (VIEW && (x > VIEW.x1 || x + w < VIEW.x0 || y > VIEW.y1 || y + h < VIEW.y0)) return;
    o.push(
      `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"${rx ? ` rx="${f(rx)}"` : ''} fill="${fill}"${extra || ''}/>`,
    );
  }
  function poly(o, pts, fill, extra) {
    o.push(
      `<polygon points="${pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="${fill}"${extra || ''}/>`,
    );
  }
  function ln(o, x1, y1, x2, y2, col, w, extra) {
    o.push(
      `<path d="M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}" stroke="${col}" stroke-width="${f(w)}"${extra || ''}/>`,
    );
  }
  const RIDGE = ' opacity=".45"';
  function roofGable(o, P, x, y, w, d, pal, horiz, s) {
    if (horiz) {
      rr(o, x, y, w, d / 2, pal[0]);
      rr(o, x, y + d / 2, w, d / 2, pal[1]);
      if (!P.night && s >= 1.6)
        ln(o, x + 0.3, y + d / 2, x + w - 0.3, y + d / 2, '#FFFFFF', 0.28, RIDGE);
    } else {
      rr(o, x, y, w / 2, d, pal[0]);
      rr(o, x + w / 2, y, w / 2, d, pal[1]);
      if (!P.night && s >= 1.6)
        ln(o, x + w / 2, y + 0.3, x + w / 2, y + d - 0.3, '#FFFFFF', 0.28, RIDGE);
    }
  }
  function roofHip(o, P, x, y, w, d, pal, s) {
    if (w >= d) {
      const a = x + d / 2,
        b = x + w - d / 2,
        m = y + d / 2;
      poly(
        o,
        [
          [x, y],
          [x + w, y],
          [b, m],
          [a, m],
        ],
        pal[0],
      );
      poly(
        o,
        [
          [x, y + d],
          [x + w, y + d],
          [b, m],
          [a, m],
        ],
        pal[1],
      );
      poly(
        o,
        [
          [x, y],
          [a, m],
          [x, y + d],
        ],
        pal[0],
      );
      poly(
        o,
        [
          [x + w, y],
          [b, m],
          [x + w, y + d],
        ],
        pal[1],
      );
      if (!P.night && s >= 1.6) ln(o, a, m, b, m, '#FFFFFF', 0.28, RIDGE);
    } else {
      const a = y + w / 2,
        b = y + d - w / 2,
        m = x + w / 2;
      poly(
        o,
        [
          [x, y],
          [x, y + d],
          [m, b],
          [m, a],
        ],
        pal[0],
      );
      poly(
        o,
        [
          [x + w, y],
          [x + w, y + d],
          [m, b],
          [m, a],
        ],
        pal[1],
      );
      poly(
        o,
        [
          [x, y],
          [m, a],
          [x + w, y],
        ],
        pal[0],
      );
      poly(
        o,
        [
          [x, y + d],
          [m, b],
          [x + w, y + d],
        ],
        pal[1],
      );
      if (!P.night && s >= 1.6) ln(o, m, a, m, b, '#FFFFFF', 0.28, RIDGE);
    }
  }
  function house(o, P, x, y, w, d, k, s, back, noSide) {
    const pal = P.houses[k % P.houses.length];
    if (s < 1.2) {
      rr(o, x, y, w, d, pal[1], 0.4);
      return;
    }
    const wing =
      k % 5 === 3
        ? [x + w * 0.5, back > 0 ? y + d - 1 : y - d * 0.55 + 1, w * 0.5, d * 0.55]
        : null;
    if (!noSide) {
      rr(o, x + 0.5, y + 1.4, w, d, pal[2], 0.4);
      if (wing) rr(o, wing[0] + 0.5, wing[1] + 1.4, wing[2], wing[3], pal[2], 0.4);
    }
    if (P.win && k % 3 !== 1) {
      rr(o, x + w * 0.2 + 0.5, y + d + 0.4, 1.4, 0.8, P.win);
      rr(o, x + w * 0.62 + 0.5, y + d + 0.4, 1.4, 0.8, P.win);
    }
    if (wing) roofGable(o, P, wing[0], wing[1], wing[2], wing[3], pal, false, s);
    if (k % 3 === 1) roofHip(o, P, x, y, w, d, pal, s);
    else roofGable(o, P, x, y, w, d, pal, w >= d, s);
    if (k % 4 === 0 && s >= 2) {
      rr(o, x + w * 0.72 + 0.25, y + d * 0.18 + 0.4, 1.1, 1.1, pal[2]);
      rr(o, x + w * 0.72, y + d * 0.18, 1.1, 1.1, P.night ? '#555' : '#9C8B7E');
    }
  }
  function flatRoof(o, P, x, y, w, d, roof, par, side, unit, hf, s, r) {
    const n = 1 + Math.floor(r() * 3),
      units = [];
    for (let i = 0; i < n; i++)
      units.push([x + 2 + r() * Math.max(0, w - 6), y + 2 + r() * Math.max(0, d - 5)]);
    if (s < 1.2) {
      rr(o, x, y, w, d, roof);
      return;
    }
    rr(o, x + 0.45 * hf, y + 1.3 * hf, w, d, side, 0.4);
    rr(o, x, y, w, d, par, 0.4);
    rr(o, x + 0.6, y + 0.6, w - 1.2, d - 1.2, roof, 0.3);
    if (s < 1.6) return;
    for (const [ux, uy] of units) {
      rr(o, ux + 0.3, uy + 0.5, 2.2, 1.6, par);
      rr(o, ux, uy, 2.2, 1.6, unit);
    }
  }
  function cluster(trees, cx, cy, n, seed) {
    const r = rng(seed);
    for (let i = 0; i < n; i++)
      trees.push({ x: cx + (r() - 0.5) * 6, y: cy + (r() - 0.5) * 4.5, r: 2.3 + r() * 1.5 });
  }
  function residentialR(o, P, x0, y0, w, h, seed, s, trees) {
    const r = rng(seed * 31 + 7),
      far = s < 1.2;
    const n = Math.max(1, Math.floor((w - 2) / 16)),
      lw = (w - 2) / n;
    const deep = h > 64,
      mid = y0 + h / 2;
    for (const row of deep ? [0, 1] : [0]) {
      for (let k = 0; k < n; k++) {
        const lx = x0 + 1 + k * lw;
        const hw = Math.min(lw - 5, 9 + r() * 3),
          hd = 8 + r() * 2.5,
          set = 5 + r() * 2.5,
          hx = lx + 0.8 + r() * 1.2;
        const hedge = r() < 0.35,
          tr = r(),
          tx = r(),
          ty = r(),
          tn = r();
        const hy = row === 0 ? y0 + set : y0 + h - set - hd;
        const dx = hx + hw + 0.8;
        if (!far && dx + 3 < lx + lw) {
          if (row === 0) rr(o, dx, y0, 2.8, set + hd - 2, P.drive);
          else rr(o, dx, hy + 2, 2.8, y0 + h - hy - 2, P.drive);
        }
        if (!far && hedge)
          rr(
            o,
            lx + 0.4,
            row === 0 ? y0 + 0.5 : y0 + h - 1.4,
            Math.max(0, Math.min(dx, lx + lw) - lx - 0.8),
            0.9,
            P.hedge,
            0.45,
          );
        if (!far && s >= 2 && deep && k > 0)
          ln(
            o,
            lx,
            row === 0 ? hy + hd * 0.5 : mid,
            lx,
            row === 0 ? mid : hy + hd * 0.5,
            P.fence,
            0.25,
          );
        house(o, P, hx, hy, hw, hd, seed * 7 + k * 3 + row, s, row === 0 ? 1 : -1);
        if (deep && tr < 0.65) {
          const cy = row === 0 ? (hy + hd + mid) / 2 : (mid + hy) / 2;
          cluster(
            trees,
            lx + lw * (0.25 + tx * 0.5),
            cy + (ty - 0.5) * 3,
            1 + Math.floor(tn * 3),
            seed * 101 + k * 7 + row,
          );
        }
        if (k % 2 === 0)
          trees.push({ x: lx + 0.5, y: row === 0 ? y0 - 1.3 : y0 + h + 1.3, r: 2.2 + tx * 0.6 });
      }
    }
    if (!far && s >= 2 && deep) ln(o, x0 + 1, mid, x0 + w - 1, mid, P.fence, 0.25);
  }
  function commercialR(o, P, x0, y0, w, h, seed, s, trees) {
    const r = rng(seed * 13 + 3);
    rr(o, x0 + 2, y0 + h * 0.36, w - 4, h * 0.28, P.paving, 1);
    for (const row of [0, 1]) {
      let x = x0 + 1;
      while (x < x0 + w - 10) {
        const bw = Math.min(12 + r() * 14, x0 + w - 1 - x),
          bd = Math.min(16 + r() * 7, h * 0.33),
          ci = Math.floor(r() * 3);
        const y = row === 0 ? y0 : y0 + h - bd;
        flatRoof(
          o,
          P,
          x,
          y,
          bw,
          bd,
          P.shop.roofs[ci],
          P.shop.parapet,
          P.shop.side,
          P.shop.unit,
          1.3,
          s,
          rng(seed * 5 + Math.round(x) + row * 1000),
        );
        if (P.win && s >= 1.2)
          rr(o, x + 1, row === 0 ? y0 - 0.7 : y0 + h + 0.1, bw - 2, 0.6, P.win, 0, ' opacity=".7"');
        x += bw + 0.7;
      }
    }
    for (let i = 0; i < 4; i++)
      trees.push({ x: x0 + 10 + (i * (w - 20)) / 3, y: y0 + h / 2, r: 2.6 });
  }
  function apartmentsR(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, x0 + w / 2 - 1.2, y0, 2.4, h, P.paving);
    rr(o, x0, y0 + h / 2 - 1.2, w, 2.4, P.paving);
    const bw = Math.min(w * 0.4, 48),
      bd = Math.min(h * 0.28, 17);
    flatRoof(
      o,
      P,
      x0 + 5,
      y0 + 6,
      bw,
      bd,
      P.apt.roof,
      P.apt.parapet,
      P.apt.side,
      P.apt.unit,
      3,
      s,
      rng(seed + 1),
    );
    flatRoof(
      o,
      P,
      x0 + w - bw - 5,
      y0 + h - bd - 9,
      bw,
      bd,
      P.apt.roof,
      P.apt.parapet,
      P.apt.side,
      P.apt.unit,
      3,
      s,
      rng(seed + 2),
    );
    flatRoof(
      o,
      P,
      x0 + w - bd - 6,
      y0 + 6,
      bd,
      bw * 0.8,
      P.apt.roof,
      P.apt.parapet,
      P.apt.side,
      P.apt.unit,
      2.4,
      s,
      rng(seed + 3),
    );
    cluster(trees, x0 + w * 0.3, y0 + h * 0.72, 5, seed * 3 + 1);
    cluster(trees, x0 + w * 0.6, y0 + h * 0.3, 3, seed * 3 + 2);
  }
  function parkingR(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, 444, 460, 44, 68, P.asphalt, 1.5);
    rr(o, 462, 528, 8, y0 + h - 528, P.asphalt);
    if (s >= 1.2)
      for (const cy of [470, 488, 500, 518])
        for (let c = 0; c <= 9; c++)
          ln(o, 451.75 + c * 3.1, cy - 2.6, 451.75 + c * 3.1, cy + 2.6, P.mark, 0.15);
    flatRoof(
      o,
      P,
      500,
      y0 + 8,
      x0 + w - 506,
      46,
      P.shop.roofs[1],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.6,
      s,
      rng(seed + 9),
    );
    const bx = x0 + w - 40,
      by = y0 + h - 44;
    rr(o, bx - 8, by - 6, 40, 40, P.asphalt, 7);
    rr(o, bx - 2, by, 28, 28, P.lot.commercial, 4);
    flatRoof(
      o,
      P,
      bx + 4,
      by + 6,
      16,
      14,
      P.shop.roofs[2],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.2,
      s,
      rng(seed + 10),
    );
    for (const [tx, ty] of [
      [441, 456],
      [491, 456],
      [441, 532],
      [491, 532],
      [520, 500],
      [530, 520],
    ])
      trees.push({ x: tx, y: ty, r: 2.6 });
  }
  function schoolR(o, P, x0, y0, w, h, seed, s, trees) {
    const SC = P.school,
      pal = [SC.roof, SC.dark, SC.side];
    rr(o, x0 + 4, y0 + h - 30, 52, 24, P.paving, 4);
    const b = (x, y, ww, dd) => {
      if (s < 1.2) {
        rr(o, x, y, ww, dd, SC.dark);
        return;
      }
      rr(o, x + 0.9, y + 2.6, ww, dd, SC.side, 0.4);
      roofGable(o, P, x, y, ww, dd, pal, ww >= dd, s);
    };
    b(x0 + 6, y0 + 8, 70, 16);
    b(x0 + 6, y0 + 24, 16, 52);
    b(x0 + 54, y0 + 24, 16, 30);
    rr(o, x0 + 26, y0 + 30, 24, 26, P.paving, 2);
    const fx = x0 + w * 0.52,
      fy = y0 + h * 0.36,
      fw = w * 0.44,
      fh = h * 0.58;
    rr(o, fx, fy, fw, fh, P.field, 4);
    if (s >= 1.2) {
      o.push(
        `<rect x="${f(fx + 4)}" y="${f(fy + 4)}" width="${f(fw - 8)}" height="${f(fh - 8)}" rx="${f((fw - 8) / 2)}" fill="none" stroke="${P.fieldLine}" stroke-width="0.6"/>`,
      );
      ln(o, fx + 10, fy + fh / 2, fx + fw - 10, fy + fh / 2, P.fieldLine, 0.4);
    }
    for (let i = 0; i < 6; i++) trees.push({ x: x0 + 4 + i * 9, y: y0 + h - 2, r: 2.4 });
    cluster(trees, x0 + w * 0.86, y0 + 16, 4, seed + 4);
  }
  function hospitalR(o, P, x0, y0, w, h, seed, s, trees) {
    const H = P.hospital;
    rr(o, x0 + 4, y0 + h - 46, w - 8, 40, P.asphalt, 2);
    if (s >= 1.2)
      for (let c = 0; c < 38; c++) {
        ln(o, x0 + 10 + c * 3.1, y0 + h - 44, x0 + 10 + c * 3.1, y0 + h - 38.8, P.mark, 0.15);
        ln(o, x0 + 10 + c * 3.1, y0 + h - 13.2, x0 + 10 + c * 3.1, y0 + h - 8, P.mark, 0.15);
      }
    flatRoof(
      o,
      P,
      x0 + 10,
      y0 + 12,
      w * 0.55,
      h * 0.48,
      H.roof,
      H.side,
      H.side,
      '#F7F5F0',
      3.2,
      s,
      rng(seed),
    );
    flatRoof(
      o,
      P,
      x0 + 8 + w * 0.55,
      y0 + 40,
      30,
      36,
      H.roof,
      H.side,
      H.side,
      '#F7F5F0',
      2.2,
      s,
      rng(seed + 1),
    );
    const cx = x0 + 10 + w * 0.275,
      cy = y0 + 12 + h * 0.24;
    rr(o, cx - 7, cy - 2.2, 14, 4.4, H.cross);
    rr(o, cx - 2.2, cy - 7, 4.4, 14, H.cross);
    const hx = x0 + w - 18,
      hy = y0 + 24;
    o.push(`<circle cx="${f(hx)}" cy="${f(hy)}" r="9" fill="${P.paving}"/>`);
    if (s >= 1.2) {
      o.push(
        `<circle cx="${f(hx)}" cy="${f(hy)}" r="7.4" fill="none" stroke="${P.mark}" stroke-width="0.6"/>`,
      );
      ln(o, hx - 2.4, hy - 3, hx - 2.4, hy + 3, P.mark, 0.8);
      ln(o, hx + 2.4, hy - 3, hx + 2.4, hy + 3, P.mark, 0.8);
      ln(o, hx - 2.4, hy, hx + 2.4, hy, P.mark, 0.8);
    }
    cluster(trees, x0 + w - 16, y0 + h * 0.56, 4, seed + 3);
    for (let i = 0; i < 5; i++) trees.push({ x: x0 + 8 + i * 30, y: y0 + h - 2, r: 2.4 });
  }
  function fireR(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, x0 + 8, y0 + 30, 52, 20, P.paving);
    flatRoof(
      o,
      P,
      x0 + 8,
      y0 + 6,
      52,
      24,
      P.shop.roofs[2],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.6,
      s,
      rng(seed),
    );
    if (s >= 1.2) for (let k = 0; k < 3; k++) rr(o, x0 + 12 + k * 16, y0 + 29, 12, 1.2, P.door);
    vehicle(o, P, { id: 'f1', kind: 'fire', x: x0 + 18, y: y0 + 39, a: 90 }, s);
    residentialR(o, P, x0 + 66, y0, w - 66, h, seed, s, trees);
  }
  function towR(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, x0 + 4, y0 + 4, w * 0.6, h * 0.5, P.paving, 2);
    flatRoof(
      o,
      P,
      x0 + 8,
      y0 + 8,
      22,
      14,
      P.shop.roofs[0],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.2,
      s,
      rng(seed),
    );
    vehicle(o, P, { id: 't1', kind: 'tow', x: x0 + 48, y: y0 + 14, a: 0 }, s);
    vehicle(o, P, { id: 't2', kind: 'tow', x: x0 + 48, y: y0 + 22, a: 0 }, s);
    vehicle(o, P, { id: 't3', kind: 'car', x: x0 + 30, y: y0 + 40, a: 30, crashed: true }, s);
    if (s >= 2)
      o.push(
        `<rect x="${f(x0 + 4)}" y="${f(y0 + 4)}" width="${f(w * 0.6)}" height="${f(h * 0.5)}" rx="2" fill="none" stroke="${P.fence}" stroke-width=".3"/>`,
      );
    cluster(trees, x0 + w * 0.82, y0 + h * 0.3, 4, seed + 1);
    residentialR(o, P, x0, y0 + h * 0.55, w, h * 0.45, seed + 5, s, trees);
  }
  function industrialR(o, P, x0, y0, w, h, seed, s, trees) {
    const I = P.ind;
    rr(o, x0 + 4, y0 + 4, w - 8, h - 8, P.paving, 2);
    const sw = Math.min(w - 20, 90),
      sd = Math.min(h * 0.55, 60),
      sx = x0 + 10,
      sy = y0 + 10;
    if (s >= 1.2) rr(o, sx + 1.2, sy + 3.2, sw, sd, I.side, 0.4);
    rr(o, sx, sy, sw, sd, I.roof, 0.4);
    if (s >= 1.6) {
      for (let x = sx + 4; x < sx + sw - 1; x += 4)
        ln(o, x, sy + 0.5, x, sy + sd - 0.5, I.line, 0.5);
      for (let i = 0; i < 4; i++) rr(o, sx + 6 + i * 10, sy + sd + 3.2, 6, 1.2, I.side);
    }
    vehicle(
      o,
      P,
      { id: 'ind' + seed, kind: 'truck', x: sx + 20, y: sy + sd + 10, a: 90, parked: true },
      s,
    );
    cluster(trees, x0 + w - 16, y0 + h - 16, 3, seed + 2);
  }
  function parkR(o, P, x0, y0, w, h, seed, s, trees) {
    o.push(
      `<path d="M${f(x0)} ${f(y0 + h * 0.62)}C${f(x0 + w * 0.3)} ${f(y0 + h * 0.3)} ${f(x0 + w * 0.6)} ${f(y0 + h * 0.85)} ${f(x0 + w)} ${f(y0 + h * 0.4)}" fill="none" stroke="${P.paving}" stroke-width="2.6"/>`,
    );
    o.push(
      `<path d="M${f(x0 + w * 0.45)} ${f(y0)}C${f(x0 + w * 0.4)} ${f(y0 + h * 0.4)} ${f(x0 + w * 0.6)} ${f(y0 + h * 0.6)} ${f(x0 + w * 0.55)} ${f(y0 + h)}" fill="none" stroke="${P.paving}" stroke-width="2.2"/>`,
    );
    const r = rng(seed);
    for (let i = 0; i < 10; i++)
      cluster(
        trees,
        x0 + 10 + r() * (w - 20),
        y0 + 10 + r() * (h - 20),
        2 + Math.floor(r() * 4),
        seed * 9 + i,
      );
  }
  function vacantR(o, P, x0, y0, w, h, seed, s, trees) {
    const r = rng(seed * 3);
    for (let i = 0; i < 2; i++)
      cluster(
        trees,
        x0 + 8 + r() * (w - 16),
        y0 + 8 + r() * (h - 16),
        2 + Math.floor(r() * 3),
        seed * 11 + i,
      );
  }
  const LUFN = {
    residential: residentialR,
    commercial: commercialR,
    apartments: apartmentsR,
    parking: parkingR,
    school: schoolR,
    hospital: hospitalR,
    fire: fireR,
    tow: towR,
    industrial: industrialR,
    park: parkR,
    vacant: vacantR,
  };
  function blocksR(T, S, P, o, s, view, trees) {
    const roadAt = (ax, c) => T.roads.find((r) => r.ax === ax && r.at === c);
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const L = roadAt('v', GRID[i]),
          R = roadAt('v', GRID[i + 1]),
          Tp = roadAt('h', GRID[j]),
          B = roadAt('h', GRID[j + 1]);
        const x0 = GRID[i] + (L ? hwOf(L) + 2.4 : 0),
          x1 = GRID[i + 1] - (R ? hwOf(R) + 2.4 : 0);
        const y0 = GRID[j] + (Tp ? hwOf(Tp) + 2.4 : 0),
          y1 = GRID[j + 1] - (B ? hwOf(B) + 2.4 : 0);
        if (x1 < view.x0 - 30 || x0 > view.x1 + 30 || y1 < view.y0 - 30 || y0 > view.y1 + 30)
          continue;
        const lu = S.vacant ? 'vacant' : LUR[i + ',' + j] || 'residential';
        rr(o, x0, y0, x1 - x0, y1 - y0, P.lot[lu], 2.5);
        ((P.downtown && DTFN[lu]) || LUFN[lu])(
          o,
          P,
          x0,
          y0,
          x1 - x0,
          y1 - y0,
          i * 7 + j + 1,
          s,
          trees,
        );
      }
    if (P.downtown && !S.vacant) streetTreesR(T, P, trees, ['king', 'main']);
  }
  function drawTrees(o, P, trees, s) {
    const V = VIEW;
    for (const t of trees) if (t.aw) drawAwning(o, P, t, s);
    const vis = trees.filter(
      (t) =>
        !t.aw &&
        (!V || (t.x + t.r > V.x0 && t.x - t.r < V.x1 && t.y + t.r > V.y0 && t.y - t.r < V.y1)),
    );
    if (P.shadowA && s >= 1.2) {
      o.push(`<g fill="${P.shadow}" opacity="${P.shadowA}">`);
      for (const t of vis)
        o.push(`<circle cx="${f(t.x + 0.9)}" cy="${f(t.y + 1.5)}" r="${f(t.r)}"/>`);
      o.push('</g>');
    }
    for (let i = 0; i < vis.length; i++) {
      const t = vis[i];
      o.push(
        `<circle cx="${f(t.x)}" cy="${f(t.y)}" r="${f(t.r)}" fill="${i % 3 === 0 ? P.treeDark : P.tree}"/>`,
      );
    }
    if (s >= 1.6)
      for (const t of vis)
        o.push(
          `<circle cx="${f(t.x - t.r * 0.3)}" cy="${f(t.y - t.r * 0.32)}" r="${f(t.r * 0.42)}" fill="${P.treeHi}"/>`,
        );
  }
  function kerbsR(T, P, o, s) {
    const w = Math.max(0.3, 0.8 / s);
    for (const r of T.roads) {
      const cuts = junctionsOn(T, r).map((x) => {
        const c = crossOf(x.j, r);
        const half = (x.j.ring ? x.j.ring : hwOf(c)) + 2.4 + (x.j.bays ? 46 : 0);
        return [x.p - half, x.p + half];
      });
      let a = r.from;
      const spans = [];
      for (const [c0, c1] of cuts) {
        if (c0 > a) spans.push([a, c0]);
        a = Math.max(a, c1);
      }
      if (a < r.to) spans.push([a, r.to]);
      for (const [a0, a1] of spans)
        for (const sd of [-1, 1]) {
          const off = sd * (hwOf(r) + w / 2);
          if (r.ax === 'h') ln(o, a0, r.at + off, a1, r.at + off, P.curb, w);
          else ln(o, r.at + off, a0, r.at + off, a1, P.curb, w);
        }
    }
  }
  function lightPools(T, P, o) {
    o.push('<g fill="#FFE2A0" opacity=".06">');
    for (const r of T.roads) {
      let side = 1;
      for (let a = r.from + 20; a < r.to; a += 42) {
        const off = side * (hwOf(r) + 1.2);
        const [x, y] = r.ax === 'h' ? [a, r.at + off] : [r.at + off, a];
        if (!VIEW || (x > VIEW.x0 - 12 && x < VIEW.x1 + 12 && y > VIEW.y0 - 12 && y < VIEW.y1 + 12))
          o.push(`<circle cx="${f(x)}" cy="${f(y)}" r="6"/>`);
        side = -side;
      }
    }
    o.push('</g>');
  }
  function congestionFar(T, S, P, o, s, snap) {
    for (const sg of snap.segs) {
      if (sg.level == null) continue;
      const r = sg.r,
        eff = Math.max(hwOf(r), MINPX[r.cls] / 2 / s);
      const off = (offOf(r, sg.d, 0) > 0 ? 1 : -1) * eff * 0.5,
        bw = eff * 0.8;
      const d =
        r.ax === 'h'
          ? `M${f(sg.a0)} ${f(r.at + off)}H${f(sg.a1)}`
          : `M${f(r.at + off)} ${f(sg.a0)}V${f(sg.a1)}`;
      o.push(
        `<path d="${d}" stroke="${P.cong[sg.level]}" stroke-width="${f(sg.level ? bw : bw * 0.45)}"/>`,
      );
      if (sg.level === 3)
        o.push(
          `<path d="${d}" stroke="${P.night ? '#fff' : '#F8E9E0'}" stroke-width="${f(bw * 0.32)}" stroke-dasharray="${f(2 / s)} ${f(3 / s)}"/>`,
        );
    }
  }
  function octPts(cx, cy, R) {
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const t = Math.PI / 8 + (i * Math.PI) / 4;
      pts.push(f(cx + R * Math.cos(t)) + ',' + f(cy + R * Math.sin(t)));
    }
    return pts.join(' ');
  }
  function controlsFar(T, S, P, o, s) {
    const ph = S.phase || 'ew';
    const ew = ph === 'ew' || ph === 'left' ? 'g' : ph === 'ew-amber' ? 'a' : 'r',
      ns = ph === 'ns' ? 'g' : 'r';
    for (const j of T.J) {
      const g = [];
      if (isSig(j))
        g.push(
          `<circle r="6.5" fill="${P.glyph}" stroke="#fff" stroke-width="1.2"/><circle cx="-3" r="1.9" fill="${P.sig[ew]}"/><circle cx="3" r="1.9" fill="${P.sig[ew]}"/><circle cy="-3" r="1.9" fill="${P.sig[ns]}"/><circle cy="3" r="1.9" fill="${P.sig[ns]}"/>`,
        );
      else if (j.ctrl === 'allway')
        g.push(
          `<polygon points="${octPts(0, 0, 5)}" fill="${P.stop}" stroke="#fff" stroke-width="1"/>`,
        );
      else if (j.ctrl === 'stop') {
        const minorV = j.major === 'h';
        for (const [dx, dy, leg] of minorV
          ? [
              [0, -8, 'n'],
              [0, 8, 's'],
            ]
          : [
              [-8, 0, 'w'],
              [8, 0, 'e'],
            ])
          if (j.legs[leg])
            g.push(
              `<polygon points="${octPts(dx, dy, 3.4)}" fill="${P.stop}" stroke="#fff" stroke-width=".9"/>`,
            );
      }
      if (g.length)
        o.push(`<g transform="translate(${j.x} ${j.y}) scale(${f(1 / s)})">${g.join('')}</g>`);
    }
  }
  function refinedLayers(T, S, P, o, s, view, snap) {
    const far = s < 1.2,
      trees = [];
    blocksR(T, S, P, o, s, view, trees);
    if (far) {
      for (const r of T.roads) {
        const w = Math.max(hwOf(r), MINPX[r.cls] / 2 / s);
        o.push(
          r.ax === 'h'
            ? `<rect x="${r.from}" y="${f(r.at - w)}" width="${r.to - r.from}" height="${f(2 * w)}" fill="${P.road[r.cls]}"/>`
            : `<rect x="${f(r.at - w)}" y="${r.from}" width="${f(2 * w)}" height="${r.to - r.from}" fill="${P.road[r.cls]}"/>`,
        );
      }
      for (const j of T.J)
        if (j.ring)
          o.push(
            `<circle cx="${j.x}" cy="${j.y}" r="${j.ring}" fill="${P.road.collector}"/><circle cx="${j.x}" cy="${j.y}" r="${f(j.ring * 0.55)}" fill="${P.lot.park}"/>`,
          );
      drawTrees(o, P, trees, s);
      const el = T.roads.find((r) => r.id === 'elgin');
      if (el && !S.vacant) {
        const w = Math.max(hwOf(el), MINPX.local / 2 / s) + 1.5 / s;
        o.push(
          `<rect x="600" y="${f(600 - w)}" width="150" height="${f(2 * w)}" fill="${P.zone}" opacity=".45"/>`,
        );
      }
      if (S.traffic !== '0') congestionFar(T, S, P, o, s, snap);
      controlsFar(T, S, P, o, s);
    } else {
      roadsFlat(T, S, P, o, s, view);
      if (s >= 1.6) kerbsR(T, P, o, s);
      if (P.night) lightPools(T, P, o);
      drawTrees(o, P, trees, s);
      crossings(T, S, P, o, s);
      zones(T, S, P, o, s);
      congestionFlat(T, S, P, o, s, snap);
      controlsFlat(T, S, P, o, s);
    }
  }
  function vehicleR(o, P, g, s) {
    if (g.kind === 'debris') {
      if (s < 1) return;
      for (let i = 0; i < 6; i++)
        o.push(
          `<circle cx="${f(g.x + Math.cos(i * 1.7) * 2.2)}" cy="${f(g.y + Math.sin(i * 2.3) * 1.8)}" r="0.35" fill="${P.night ? '#bbb' : '#6B6560'}"/>`,
        );
      return;
    }
    if (g.kind === 'ped') {
      if (s < 1.1) return;
      const fill = g.guard ? P.zone : g.chaos ? P.chaos : P.ped;
      o.push(
        `<circle cx="${f(g.x)}" cy="${f(g.y)}" r="${f(Math.max(0.5, 1.6 / s))}" fill="${fill}" stroke="${P.night ? '#0B0C10' : '#fff'}" stroke-width="${f(Math.min(0.25, 0.7 / s))}"/>`,
      );
      return;
    }
    const [L, W] = KIND[g.kind];
    const spotted = g.chaos && (g.emote || g.spot || P.showChaos);
    let body;
    if (g.kind === 'car')
      body = g.crashed
        ? P.crash
        : spotted
          ? P.chaos
          : g.parked && P.night
            ? P.parked
            : carColour(P, g);
    else if (g.kind === 'van') body = g.crashed ? P.crash : spotted ? P.chaos : P.van;
    else if (g.kind === 'truck') body = P.truckCab;
    else body = P[g.kind];
    if (s < 1) {
      if (g.parked) return;
      const Lm = Math.max(L, 2.6 / s),
        Wm = Math.max(W, 1.7 / s);
      o.push(
        `<rect transform="translate(${f(g.x)} ${f(g.y)}) rotate(${f(g.a)})" x="${f(-Lm / 2)}" y="${f(-Wm / 2)}" width="${f(Lm)}" height="${f(Wm)}" rx="${f(Wm / 2)}" fill="${body}"/>`,
      );
      return;
    }
    const ol = ` stroke="${P.vehOutline}" stroke-width="${f(Math.max(0.1, 0.6 / s))}" stroke-linejoin="round"`;
    const x0 = -L / 2,
      y0 = -W / 2,
      F = L / 2;
    const glass = (a0, a1, inset) =>
      `<rect x="${f(a0)}" y="${f(y0 + inset)}" width="${f(a1 - a0)}" height="${f(W - 2 * inset)}" rx="0.3" fill="${P.glass}"/>`;
    const bar = (at, cols) =>
      `<rect x="${f(at)}" y="${f(y0 + 0.25)}" width="0.55" height="${f(W / 2 - 0.25)}" fill="${cols[0]}"/><rect x="${f(at)}" y="0" width="0.55" height="${f(W / 2 - 0.25)}" fill="${cols[1]}"/>`;
    o.push(
      `<g transform="translate(${f(g.x)} ${f(g.y)}) rotate(${f(g.a)})"${g.parked ? ' opacity=".8"' : ''}>`,
    );
    if (P.lights && !g.parked && !g.crashed && !g.broken)
      o.push(
        `<path d="M${F} -0.8L${F + 7} -2.6L${F + 7} 2.6L${F} 0.8Z" fill="#FFE7A6" opacity=".14"/>`,
      );
    if (g.siren || g.lights)
      o.push(
        `<circle r="${f(L * 0.75)}" fill="none" stroke="${g.siren ? P.flash[0] : P.hazard}" stroke-width="${f(Math.max(0.35, 1.5 / s))}" opacity=".55"/>`,
      );
    if (g.broken) {
      const T2 = Math.max(0.9, 4 / s);
      o.push(
        `<path d="M${f(x0 - 2.2)} ${f(-T2)}L${f(x0 - 2.2 - T2 * 1.6)} 0L${f(x0 - 2.2)} ${f(T2)}Z" fill="${P.hazard}" stroke="${P.vehOutline}" stroke-width="${f(Math.max(0.1, 0.6 / s))}" stroke-linejoin="round"/>`,
      );
    }
    switch (g.kind) {
      case 'car': {
        o.push(
          `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="0.85"${ol} fill="${body}"/>`,
        );
        o.push(glass(x0 + 0.85, F - 0.85, 0.22));
        o.push(
          `<rect x="${f(x0 + 1.5)}" y="${f(y0 + 0.25)}" width="${f(L - 3.2)}" height="${f(W - 0.5)}" rx="0.35" fill="${body}"/>`,
        );
        o.push(
          `<rect x="${f(x0 + 1.65)}" y="${f(y0 + 0.42)}" width="${f((L - 3.2) * 0.62)}" height="0.32" rx="0.16" fill="#fff" opacity="${body === '#F2EFE8' ? 0.9 : 0.5}"/>`,
        );
        break;
      }
      case 'van': {
        o.push(
          `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="0.5"${ol} fill="${body}"/>`,
        );
        o.push(glass(F - 1.35, F - 0.5, 0.25));
        o.push(
          `<rect x="${f(x0 + 0.5)}" y="${f(y0 + 0.4)}" width="${f(L - 2.4)}" height="0.32" rx="0.16" fill="#fff" opacity=".6"/>`,
        );
        break;
      }
      case 'truck': {
        o.push(
          `<rect x="${x0}" y="${y0}" width="${f(L - 2.7)}" height="${W}" rx="0.25"${ol} fill="${P.trailer}"/>`,
        );
        if (s >= 2)
          for (let a = x0 + 1.2; a < F - 3; a += 1.2)
            o.push(
              `<path d="M${f(a)} ${f(y0 + 0.2)}V${f(-y0 - 0.2)}" stroke="#000" stroke-opacity=".12" stroke-width=".12"/>`,
            );
        o.push(
          `<rect x="${f(F - 2.4)}" y="${f(y0 + 0.05)}" width="2.4" height="${f(W - 0.1)}" rx="0.55"${ol} fill="${body}"/>`,
        );
        o.push(glass(F - 0.85, F - 0.35, 0.3));
        break;
      }
      case 'amb':
      case 'fire':
      case 'crew': {
        o.push(
          `<rect x="${x0}" y="${y0}" width="${L}" height="${W}" rx="0.5"${ol} fill="${body}"/>`,
        );
        if (g.kind === 'amb')
          o.push(
            `<rect x="${f(x0 + 0.4)}" y="-0.25" width="${f(L - 2.8)}" height="0.5" fill="#D8433A"/>`,
          );
        if (g.kind === 'fire') {
          o.push(
            `<path d="M${f(x0 + 0.6)} -0.45H${f(F - 2.6)}M${f(x0 + 0.6)} 0.45H${f(F - 2.6)}" stroke="#EDE6D8" stroke-width=".18"/>`,
          );
          for (let a = x0 + 1; a < F - 2.6; a += 0.8)
            o.push(`<path d="M${f(a)} -0.45V0.45" stroke="#EDE6D8" stroke-width=".14"/>`);
        }
        if (g.kind === 'crew')
          o.push(
            `<path d="M${f(x0 + 0.4)} ${f(y0 + 0.4)}L${f(x0 + 1.5)} 0L${f(x0 + 0.4)} ${f(-y0 - 0.4)}" fill="none" stroke="#fff" stroke-width=".35"/>`,
          );
        o.push(glass(F - 1.0, F - 0.45, 0.3));
        o.push(
          bar(
            F - 2.0,
            g.siren || g.lights
              ? g.kind === 'crew'
                ? [P.hazard, P.hazard]
                : P.flash
              : ['#9AA0A6', '#9AA0A6'],
          ),
        );
        break;
      }
      case 'tow': {
        o.push(
          `<rect x="${x0}" y="${f(y0 + 0.2)}" width="${f(L - 2.9)}" height="${f(W - 0.4)}" rx="0.25"${ol} fill="${P.night ? '#5A5850' : '#4A4744'}"/>`,
        );
        o.push(`<path d="M${f(F - 3)} 0H${f(x0 - 0.4)}" stroke="${body}" stroke-width=".45"/>`);
        o.push(
          `<rect x="${f(F - 2.8)}" y="${y0}" width="2.8" height="${W}" rx="0.6"${ol} fill="${body}"/>`,
        );
        o.push(glass(F - 0.9, F - 0.4, 0.3));
        if (g.lights) o.push(bar(F - 2.3, [P.hazard, P.hazard]));
        break;
      }
    }
    const lamp = f(Math.max(0.3, 0.9 / s));
    if (g.brake && !g.crashed && !g.parked)
      o.push(
        `<rect x="${f(x0 - 0.05)}" y="${f(y0 + 0.15)}" width="${lamp}" height="0.5" fill="${P.brakeLight}"/><rect x="${f(x0 - 0.05)}" y="${f(-y0 - 0.65)}" width="${lamp}" height="0.5" fill="${P.brakeLight}"/>`,
      );
    const dot = f(Math.max(0.28, 1.1 / s));
    const corners = [];
    if (g.indL) corners.push([F - 0.3, y0 + 0.2], [x0 + 0.3, y0 + 0.2]);
    if (g.indR) corners.push([F - 0.3, -y0 - 0.2], [x0 + 0.3, -y0 - 0.2]);
    if (g.crashed || g.broken)
      corners.push(
        [F - 0.3, y0 + 0.25],
        [F - 0.3, -y0 - 0.25],
        [x0 + 0.3, y0 + 0.25],
        [x0 + 0.3, -y0 - 0.25],
      );
    for (const [cx, cy] of corners)
      o.push(`<circle cx="${f(cx)}" cy="${f(cy)}" r="${dot}" fill="${P.hazard}"/>`);
    if (g.broken)
      o.push(
        `<circle cx="${f(F + 0.8)}" cy="-0.8" r="0.9" fill="#BDB8AE" opacity=".8"/><circle cx="${f(F + 1.9)}" cy="-1.6" r="0.7" fill="#BDB8AE" opacity=".6"/>`,
      );
    o.push('</g>');
    if (g.towing)
      vehicleR(
        o,
        P,
        {
          id: 'towed',
          kind: 'car',
          x: g.x - Math.cos((g.a * Math.PI) / 180) * 6.4,
          y: g.y - Math.sin((g.a * Math.PI) / 180) * 6.4,
          a: g.a,
          crashed: true,
        },
        s,
      );
  }

  // ---------- round 3: downtown ----------
  const R3 = Object.assign({}, RP, {
    downtown: true,
    shop: {
      roofs: ['#D9B5A0', '#B9C6D6', '#DCCB9F', '#BFCDAE', '#D8BFC8', '#C9C1DA', '#E2D6C2'],
      parapet: '#B8B0A2',
      side: '#A09787',
      unit: '#F2EFE8',
    },
    awnings: ['#C98F86', '#8FA9C6', '#CBB884', '#9DB58A', '#B79BB8'],
    plaza: '#E8E2D2',
    bed: '#C3D4A6',
  });
  const R3N = Object.assign({}, RN, {
    downtown: true,
    shop: {
      roofs: ['#4A3D3A', '#3A4250', '#4A4536', '#3C4636', '#4A3C44', '#423E50', '#47423A'],
      parapet: '#2C2C31',
      side: '#202126',
      unit: '#55565C',
    },
    awnings: ['#6B4A47', '#3F5168', '#6A5C3A', '#475A3E', '#5A4560'],
    plaza: '#2E323C',
    bed: '#26352A',
    cong: ['#2A8F5A', '#F7E27A', '#F2994A', '#D63C63'],
    crash: '#B9B2AA',
  });
  PAL.r3 = R3;
  PAL.r3n = R3N;
  // handoff palette = round 3 + fix 1 (paved rear lots) + fix 2 (night moving vs stopped)
  PAL.r4 = Object.assign({}, R3, {
    rear: '#BDBAB2',
    bin: '#8C9A8F',
    water: '#A9C7D3',
    waterEdge: '#93B4C2',
    rail: '#B3AA9A',
    railLine: '#7E776C',
    wood: '#A9C192',
    houses: [
      RP.houses[0],
      RP.houses[1],
      RP.houses[2],
      ['#CDBBA6', '#B8A68F', '#A39079'],
      RP.houses[4],
    ],
    shop: Object.assign({}, R3.shop, {
      roofs: R3.shop.roofs.map((c) => (c === '#BFCDAE' ? '#D6C6B4' : c)),
    }),
  });
  PAL.r4n = Object.assign({}, R3N, {
    rear: '#353841',
    bin: '#4A5A50',
    water: '#22324A',
    waterEdge: '#2B3D57',
    rail: '#2E3038',
    railLine: '#5A5C66',
    wood: '#26382B',
    cong: ['#186630', '#F7E27A', '#F2994A', '#DE5F7F'],
    houses: [
      RN.houses[0],
      RN.houses[1],
      RN.houses[2],
      ['#4A433B', '#413B34', '#2C2824'],
      RN.houses[4],
    ],
    shop: Object.assign({}, R3N.shop, {
      roofs: R3N.shop.roofs.map((c) => (c === '#3C4636' ? '#4A4239' : c)),
    }),
  });
  function awningAt(trees, x, y, w, h, col, dir) {
    trees.push({ aw: true, x, y, w, h, col, dir, r: 0 });
  }
  function drawAwning(o, P, t, s) {
    rr(o, t.x, t.y, t.w, t.h, t.col);
    if (s >= 2) {
      if (t.dir === 'h')
        for (let a = t.x + 0.9; a < t.x + t.w; a += 1.8)
          rr(o, a, t.y, 0.9, t.h, '#FFFFFF', 0, ' opacity=".28"');
      else
        for (let a = t.y + 0.9; a < t.y + t.h; a += 1.8)
          rr(o, t.x, a, t.w, 0.9, '#FFFFFF', 0, ' opacity=".28"');
    }
  }
  function frontage(o, P, side, x0, y0, w, h, a0, a1, seed, s, trees, skip) {
    const r = rng(seed * 23 + side.length * 7 + Math.round(a0));
    let a = a0;
    while (a < a1 - 3) {
      let bw = Math.min(8 + r() * 11, a1 - a);
      if (a1 - a - bw < 6) bw = a1 - a;
      const bd = 15 + r() * 6,
        st = r(),
        ci = Math.floor(r() * P.shop.roofs.length),
        awn = r(),
        awc = Math.floor(r() * P.awnings.length);
      const hf = st < 0.55 ? 1.3 : st < 0.85 ? 2.4 : 3.4;
      let x, y, ww, dd;
      if (side === 'top') {
        x = a;
        y = y0;
        ww = bw;
        dd = bd;
      } else if (side === 'bottom') {
        x = a;
        y = y0 + h - bd;
        ww = bw;
        dd = bd;
      } else if (side === 'left') {
        x = x0;
        y = a;
        ww = bd;
        dd = bw;
      } else {
        x = x0 + w - bd;
        y = a;
        ww = bd;
        dd = bw;
      }
      if (!(skip && skip(x, y, ww, dd))) {
        flatRoof(
          o,
          P,
          x,
          y,
          ww,
          dd,
          P.shop.roofs[ci],
          P.shop.parapet,
          P.shop.side,
          P.shop.unit,
          hf,
          s,
          rng(seed * 7 + Math.round(a) + side.length * 100),
        );
        if (P.win && s >= 1.2 && st < 0.7) {
          if (side === 'top') rr(o, x + 0.8, y0 - 0.6, ww - 1.6, 0.5, P.win, 0, ' opacity=".7"');
          if (side === 'bottom')
            rr(o, x + 0.8, y0 + h + 0.1, ww - 1.6, 0.5, P.win, 0, ' opacity=".7"');
        }
        if (awn < 0.62 && s >= 1.2) {
          const t = 1.5,
            col = P.awnings[awc];
          if (side === 'top') awningAt(trees, x + 0.6, y0 - t, ww - 1.2, t, col, 'h');
          else if (side === 'bottom') awningAt(trees, x + 0.6, y0 + h, ww - 1.2, t, col, 'h');
          else if (side === 'left') awningAt(trees, x0 - t, y + 0.6, t, dd - 1.2, col, 'v');
          else awningAt(trees, x0 + w, y + 0.6, t, dd - 1.2, col, 'v');
        }
      }
      a += bw;
    }
  }
  function downtownR(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, x0, y0, w, h, P.paving, 2.5);
    const square = seed === 18;
    const sq = square ? [x0 + w - 48, y0, x0 + w, y0 + 46] : null;
    const skip = sq
      ? (x, y, ww, dd) => x < sq[2] && x + ww > sq[0] && y < sq[3] && y + dd > sq[1]
      : null;
    const D = 21;
    const my = y0 + h / 2,
      gap =
        P.rear && !sq ? (x, y, ww, dd) => y < my + 3.5 && y + dd > my - 3.5 && x < x0 + D : null;
    const skipL = (x, y, ww, dd) => (skip && skip(x, y, ww, dd)) || (gap && gap(x, y, ww, dd));
    frontage(o, P, 'top', x0, y0, w, h, x0, x0 + w, seed, s, trees, skip);
    frontage(o, P, 'bottom', x0, y0, w, h, x0, x0 + w, seed, s, trees, skip);
    frontage(o, P, 'left', x0, y0, w, h, y0 + D, y0 + h - D, seed, s, trees, skipL);
    frontage(o, P, 'right', x0, y0, w, h, y0 + D, y0 + h - D, seed, s, trees, skip);
    const cx0 = x0 + D + 2,
      cy0 = y0 + D + 2,
      cw = w - 2 * D - 4,
      ch = h - 2 * D - 4;
    if (P.rear && cw > 20 && ch > 20) rearLots(o, P, x0, my, cx0, cy0, cw, ch, seed, s, trees, !sq);
    else if (cw > 20 && ch > 20) {
      const r = rng(seed * 41);
      for (let y = cy0 + 10; y < cy0 + ch - 6; y += 26) {
        rr(o, cx0 + 4, y, cw - 8, 4, P.bed, 2);
        for (let x = cx0 + 10; x < cx0 + cw - 6; x += 13)
          trees.push({ x, y: y + 2, r: 2.1 + r() * 0.6 });
      }
      flatRoof(
        o,
        P,
        cx0 + cw * 0.15,
        cy0 + ch * 0.3,
        Math.min(30, cw * 0.4),
        14,
        P.shop.roofs[(seed + 2) % P.shop.roofs.length],
        P.shop.parapet,
        P.shop.side,
        P.shop.unit,
        2.4,
        s,
        rng(seed + 77),
      );
      if (s >= 1.2)
        for (let x = cx0 + cw * 0.55; x < cx0 + cw - 6; x += 3.1) {
          ln(o, x, cy0 + ch * 0.36, x, cy0 + ch * 0.36 + 5.2, P.mark, 0.15);
        }
    }
    if (sq) {
      rr(o, sq[0] + 1, sq[1] + 1, sq[2] - sq[0] - 1, sq[3] - sq[1] - 1, P.plaza, 2);
      rr(o, sq[0] + 3, sq[1] + 3, 12, 12, P.bed, 3);
      rr(o, sq[2] - 15, sq[1] + 3, 12, 12, P.bed, 3);
      rr(o, sq[0] + 3, sq[3] - 15, 12, 12, P.bed, 3);
      rr(o, sq[2] - 15, sq[3] - 15, 12, 12, P.bed, 3);
      const mx = (sq[0] + sq[2]) / 2,
        my = (sq[1] + sq[3]) / 2;
      o.push(
        `<circle cx="${f(mx)}" cy="${f(my)}" r="5.5" fill="${P.shop.parapet}"/><circle cx="${f(mx)}" cy="${f(my)}" r="4.2" fill="${P.night ? '#3A4A5A' : '#C9D6DA'}"/>`,
      );
      for (const [tx, ty] of [
        [sq[0] + 9, sq[1] + 9],
        [sq[2] - 9, sq[1] + 9],
        [sq[0] + 9, sq[3] - 9],
        [sq[2] - 9, sq[3] - 9],
        [mx, sq[1] + 6],
        [mx, sq[3] - 6],
        [sq[0] + 6, my],
        [sq[2] - 6, my],
      ])
        trees.push({ x: tx, y: ty, r: 3 });
    }
  }
  function rearLots(o, P, x0, my, cx0, cy0, cw, ch, seed, s, trees, lane) {
    const r = rng(seed * 41 + 3);
    rr(o, cx0 - 1, cy0 - 1, cw + 2, ch + 2, P.rear, 1.5);
    if (lane) {
      rr(o, x0, my - 3, cx0 - x0, 6, P.rear);
      if (s >= 1.6)
        ln(o, x0 + 0.6, my - 2.6, x0 + 0.6, my + 2.6, P.mark, 0.25, ' stroke-dasharray="0.6 0.5"');
    }
    const lw = Math.round(cw * 0.6),
      lx = cx0,
      ST = 2.75,
      SD = 5.2,
      AI = 6.6;
    let y = cy0 + 1.5,
      mod = 0;
    while (y + 2 * SD + AI <= cy0 + ch - 1.5) {
      for (const [ry, dirDown] of [
        [y, true],
        [y + SD + AI, false],
      ]) {
        if (s >= 1.2)
          for (let x = lx + 1.5; x <= lx + lw - 1.5 + 0.01; x += ST)
            ln(o, x, ry, x, ry + SD, P.mark, 0.15);
        if (s >= 1.2)
          ln(
            o,
            lx + 1.5,
            dirDown ? ry : ry + SD,
            lx + lw - 1.5,
            dirDown ? ry : ry + SD,
            P.mark,
            0.15,
          );
        for (let x = lx + 1.5 + ST / 2; x < lx + lw - 1.5; x += ST)
          if (r() < 0.55)
            vehicleR(
              o,
              P,
              {
                id: 'rl' + seed + '_' + Math.round(x) + '_' + Math.round(ry),
                kind: r() < 0.15 ? 'van' : 'car',
                x,
                y: ry + SD / 2,
                a: dirDown ? -90 : 90,
                parked: true,
              },
              s,
            );
      }
      y += 2 * SD + AI;
      mod++;
      if (y + 2 * SD + AI + 4 <= cy0 + ch - 1.5) {
        rr(o, lx + 1.5, y + 0.4, lw - 3, 3, P.bed, 1.5);
        for (let x = lx + 6; x < lx + lw - 4; x += 11) trees.push({ x, y: y + 1.9, r: 2.2 });
        y += 3.8;
      }
    }
    const yx = lx + lw + 2,
      yw = cx0 + cw - yx,
      yh = ch * 0.48;
    if (yw > 8) {
      rr(o, yx, cy0, yw, yh, P.paving, 1);
      flatRoof(
        o,
        P,
        yx + 2,
        cy0 + 2,
        Math.min(16, yw - 6),
        10,
        P.shop.roofs[(seed + 4) % P.shop.roofs.length],
        P.shop.parapet,
        P.shop.side,
        P.shop.unit,
        1.1,
        s,
        rng(seed + 31),
      );
      flatRoof(
        o,
        P,
        yx + 2,
        cy0 + yh - 13,
        Math.min(11, yw - 8),
        9,
        P.shop.roofs[(seed + 6) % P.shop.roofs.length],
        P.shop.parapet,
        P.shop.side,
        P.shop.unit,
        1,
        s,
        rng(seed + 32),
      );
      if (s >= 1.6)
        for (let k = 0; k < 3; k++) rr(o, yx + yw - 4, cy0 + 4 + k * 2.2, 1.6, 1.6, P.bin, 0.3);
      const gy = cy0 + yh + 2,
        gh = ch - yh - 2;
      rr(o, yx, gy, yw, gh, P.lot.residential, 1);
      if (s >= 1.6) {
        o.push(
          `<rect x="${f(yx + 0.3)}" y="${f(gy + 0.3)}" width="${f(yw - 0.6)}" height="${f(gh - 0.6)}" rx="1" fill="none" stroke="${P.fence}" stroke-width=".3"/>`,
        );
        ln(o, yx + 0.3, gy + gh / 2, yx + yw - 0.3, gy + gh / 2, P.fence, 0.25);
      }
      rr(o, yx + 2, gy + 2, Math.min(8, yw - 4), 4, P.bed, 1.5);
      cluster(trees, yx + yw * 0.6, gy + gh * 0.28, 2, seed * 5 + 1);
      cluster(trees, yx + yw * 0.4, gy + gh * 0.76, 3, seed * 5 + 2);
    }
  }
  function parkingR3(o, P, x0, y0, w, h, seed, s, trees) {
    rr(o, x0, y0, w, h, P.rear || P.paving, 2.5);
    frontage(
      o,
      P,
      'top',
      x0,
      y0,
      w,
      h,
      x0,
      x0 + w,
      seed,
      s,
      trees,
      (x, y, ww) => x < 474 && x + ww > 458,
    );
    frontage(o, P, 'bottom', x0, y0, w, h, x0, x0 + 110, seed, s, trees, null);
    rr(o, 458, y0 + 18, 16, 458 - y0 - 18, P.asphalt);
    rr(o, 444, 458, 44, 72, P.asphalt, 1.5);
    rr(o, 438, 458, 6, 72, P.bed, 2);
    rr(o, 488, 458, 6, 72, P.bed, 2);
    rr(o, 444, 491.2, 44, 5.6, P.bed, 2.5);
    if (s >= 1.2)
      for (const cy of [470, 488, 500, 518])
        for (let c = 0; c <= 9; c++)
          ln(o, 451.75 + c * 3.1, cy - 2.6, 451.75 + c * 3.1, cy + 2.6, P.mark, 0.15);
    for (const tx of [450, 462, 474, 484]) trees.push({ x: tx, y: 494, r: 2.4 });
    for (let ty = 462; ty < 530; ty += 11) {
      trees.push({ x: 441, y: ty, r: 2.3 });
      trees.push({ x: 491, y: ty, r: 2.3 });
    }
    for (let ty = y0 + 26; ty < y0 + h - 22; ty += 10) trees.push({ x: x0 + 5, y: ty, r: 2.6 });
    rr(o, 444, 530, 44, 2, P.asphalt);
    rr(o, 462, 530, 8, y0 + h - 18 - 530, P.asphalt);
    flatRoof(
      o,
      P,
      500,
      458,
      x0 + w - 506,
      50,
      P.shop.roofs[1],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.6,
      s,
      rng(seed + 9),
    );
    const bx = x0 + w - 40,
      by = y0 + h - 44;
    rr(o, bx - 8, by - 6, 40, 40, P.asphalt, 7);
    rr(o, bx - 2, by, 28, 28, P.bed, 4);
    flatRoof(
      o,
      P,
      bx + 4,
      by + 6,
      16,
      14,
      P.shop.roofs[2],
      P.shop.parapet,
      P.shop.side,
      P.shop.unit,
      1.2,
      s,
      rng(seed + 10),
    );
    for (let tx = 500; tx < bx - 12; tx += 10) trees.push({ x: tx, y: 518, r: 2.4 });
    trees.push({ x: 520, y: 545, r: 3 }, { x: 532, y: 552, r: 2.6 }, { x: 515, y: 560, r: 2.8 });
  }
  function streetTreesR(T, P, trees, ids) {
    for (const id of ids) {
      const r = T.roads.find((x) => x.id === id);
      if (!r) continue;
      const js = junctionsOn(T, r);
      for (let a = r.from + 6; a < r.to - 6; a += 12) {
        if (js.some((x) => Math.abs(a - x.p) < (x.j.bays ? 54 : isSig(x.j) ? 24 : 14))) continue;
        for (const sd of [-1, 1]) {
          const off = sd * (hwOf(r) + 1.15);
          trees.push(
            r.ax === 'h' ? { x: a, y: r.at + off, r: 1.9 } : { x: r.at + off, y: a, r: 1.9 },
          );
        }
      }
    }
  }
  const DTFN = { commercial: downtownR, parking: parkingR3 };

  // ---------- stand-in neighbourhood with irregular, OSM-like geometry ----------
  const hwR = (r) => NL[r.cls] * LW[r.cls];
  function dist(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }
  function segDist(p, a, b) {
    const vx = b[0] - a[0],
      vy = b[1] - a[1],
      L2 = vx * vx + vy * vy;
    let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
  }
  function plDist(p, pts) {
    let m = 1e9;
    for (let i = 1; i < pts.length; i++) m = Math.min(m, segDist(p, pts[i - 1], pts[i]));
    return m;
  }
  function offsetPl(pts, d) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)],
        b = pts[i],
        c = pts[Math.min(pts.length - 1, i + 1)];
      const n1 = i > 0 ? norm([-(b[1] - a[1]), b[0] - a[0]]) : null,
        n2 = i < pts.length - 1 ? norm([-(c[1] - b[1]), c[0] - b[0]]) : null;
      let n = n1 && n2 ? norm([n1[0] + n2[0], n1[1] + n2[1]]) : n1 || n2;
      const k = n1 && n2 ? 1 / Math.max(0.5, n[0] * n1[0] + n[1] * n1[1]) : 1;
      out.push([b[0] + n[0] * d * k, b[1] + n[1] * d * k]);
    }
    return out;
  }
  function norm(v) {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  }
  function along(pts, sDist) {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const L = dist(pts[i - 1], pts[i]);
      if (acc + L >= sDist) {
        const t = (sDist - acc) / L;
        const u = norm([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
        return { p: [pts[i - 1][0] + u[0] * L * t, pts[i - 1][1] + u[1] * L * t], u };
      }
      acc += L;
    }
    const n = pts.length;
    return {
      p: pts[n - 1],
      u: norm([pts[n - 1][0] - pts[n - 2][0], pts[n - 1][1] - pts[n - 2][1]]),
    };
  }
  function plLen(pts) {
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
    return L;
  }
  function projS(pts, p) {
    let best = 1e9,
      bs = 0,
      acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i],
        L = dist(a, b);
      const vx = b[0] - a[0],
        vy = b[1] - a[1];
      let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (L * L);
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(p[0] - a[0] - t * vx, p[1] - a[1] - t * vy);
      if (d < best) {
        best = d;
        bs = acc + t * L;
      }
      acc += L;
    }
    return bs;
  }
  let OSM_MODEL = null;
  function osmModel() {
    if (OSM_MODEL) return OSM_MODEL;
    const roads = [
      {
        id: 'main',
        cls: 'arterial',
        pts: [
          [-40, 345],
          [180, 268],
          [380, 200],
          [640, 112],
        ],
      },
      {
        id: 'a',
        cls: 'local',
        pts: [
          [70, -30],
          [86, 120],
          [104, 300],
          [120, 520],
        ],
      },
      {
        id: 'b',
        cls: 'collector',
        pts: [
          [250, -30],
          [262, 140],
          [279, 236],
          [300, 520],
        ],
      },
      {
        id: 'c',
        cls: 'local',
        pts: [
          [430, -30],
          [440, 100],
          [452, 175.6],
        ],
      },
      {
        id: 'd',
        cls: 'local',
        pts: [
          [-40, 72],
          [90, 62],
          [180, 74],
          [262, 86],
          [350, 72],
          [440, 60],
          [640, 40],
        ],
      },
      {
        id: 'e',
        cls: 'local',
        pts: [
          [-40, 430],
          [110, 402],
          [200, 400],
          [290, 410],
          [420, 392],
          [640, 350],
        ],
      },
      {
        id: 'g',
        cls: 'local',
        pts: [
          [380, 200],
          [404, 300],
          [420, 392],
        ],
      },
    ];
    for (const r of roads) r.len = plLen(r.pts);
    const J = [];
    for (let i = 0; i < roads.length; i++)
      for (let k = i + 1; k < roads.length; k++) {
        const A = roads[i].pts,
          B = roads[k].pts;
        for (let m = 1; m < A.length; m++)
          for (let n = 1; n < B.length; n++) {
            const p = A[m - 1],
              r2 = [A[m][0] - p[0], A[m][1] - p[1]],
              q = B[n - 1],
              s2 = [B[n][0] - q[0], B[n][1] - q[1]];
            const den = r2[0] * s2[1] - r2[1] * s2[0];
            if (Math.abs(den) < 1e-9) continue;
            const t = ((q[0] - p[0]) * s2[1] - (q[1] - p[1]) * s2[0]) / den,
              u = ((q[0] - p[0]) * r2[1] - (q[1] - p[1]) * r2[0]) / den;
            if (t < -0.01 || t > 1.01 || u < -0.01 || u > 1.01) continue;
            const x = p[0] + t * r2[0],
              y = p[1] + t * r2[1];
            if (J.some((j) => Math.hypot(j.x - x, j.y - y) < 3)) continue;
            J.push({ x, y, roads: [roads[i], roads[k]] });
          }
      }
    for (const j of J) {
      const [r1, r2] = j.roads,
        a = RK[r1.cls],
        b = RK[r2.cls];
      j.ctrl =
        a === 0 && b === 0
          ? 'none'
          : a !== b
            ? a + b >= 3
              ? 'signal'
              : 'stop'
            : a === 1
              ? 'allway'
              : 'signal';
      j.major = a >= b ? r1 : r2;
      j.id = r1.id + '*' + r2.id;
      j.maxHw = Math.max(hwR(r1), hwR(r2));
    }
    const r = rng(4242),
      blds = [];
    const ok = (c, rad, own, half) => {
      if (c[0] < -30 || c[0] > 630 || c[1] < -20 || c[1] > 510) return false;
      for (const rd of roads)
        if (plDist(c, rd.pts) < hwR(rd) + 2.4 + (rd === own ? half * 0.9 : rad * 0.92))
          return false;
      for (const j of J) if (Math.hypot(c[0] - j.x, c[1] - j.y) < j.maxHw + 4 + rad) return false;
      for (const b of blds)
        if (Math.hypot(c[0] - b.c[0], c[1] - b.c[1]) < (rad + b.rad) * 0.86) return false;
      return true;
    };
    for (const rd of roads)
      for (const side of [-1, 1]) {
        let sd = 6;
        while (sd < rd.len - 6) {
          const shop = rd.cls === 'arterial',
            apt = rd.cls === 'collector' && r() < 0.3;
          const w = shop ? 12 + r() * 12 : apt ? 26 + r() * 10 : 9 + r() * 3.5,
            dd = shop ? 14 + r() * 5 : apt ? 15 : 8 + r() * 2.5,
            set = shop ? 0.6 : apt ? 6 : 5 + r() * 2.5;
          const { p, u } = along(rd.pts, sd + w / 2),
            n = [-u[1] * side, u[0] * side];
          const off = hwR(rd) + 2.4 + set + dd / 2,
            c = [p[0] + n[0] * off, p[1] + n[1] * off];
          const rad = Math.hypot(w, dd) / 2;
          if (ok(c, rad, rd, dd / 2))
            blds.push({
              c,
              w,
              d: dd,
              ang: (Math.atan2(u[1], u[0]) * 180) / Math.PI,
              kind: shop ? 'shop' : apt ? 'apt' : 'house',
              k: blds.length * 7 + 3,
              rad,
              n,
              setDist: hwR(rd) + 2.4,
            });
          sd += w + (shop ? 0.8 : 4 + r() * 3);
        }
      }
    const trees = [];
    for (let i = 0; i < 160; i++) {
      const c = [-30 + r() * 660, -20 + r() * 530];
      let bad = false;
      for (const rd of roads) if (plDist(c, rd.pts) < hwR(rd) + 2.4 + 3) bad = true;
      for (const b of blds) if (Math.hypot(c[0] - b.c[0], c[1] - b.c[1]) < b.rad + 2.5) bad = true;
      if (!bad) {
        const n = 1 + Math.floor(r() * 3);
        for (let m = 0; m < n; m++)
          trees.push({ x: c[0] + (r() - 0.5) * 5, y: c[1] + (r() - 0.5) * 5, r: 2.3 + r() * 1.5 });
      }
    }
    for (const rd of roads)
      if (rd.cls !== 'arterial')
        for (let sd = 10; sd < rd.len - 10; sd += 22)
          for (const side of [-1, 1]) {
            const { p, u } = along(rd.pts, sd);
            const n = [-u[1] * side, u[0] * side],
              o2 = hwR(rd) + 1.2;
            const c = [p[0] + n[0] * o2, p[1] + n[1] * o2];
            if (!J.some((j) => Math.hypot(c[0] - j.x, c[1] - j.y) < j.maxHw + 8))
              trees.push({ x: c[0], y: c[1], r: 2.3 });
          }
    const atrees = [];
    {
      const rd = roads[0];
      for (let sd = 8; sd < rd.len - 8; sd += 12)
        for (const side of [-1, 1]) {
          const { p, u } = along(rd.pts, sd);
          const n = [-u[1] * side, u[0] * side],
            o2 = hwR(rd) + 1.15;
          const c = [p[0] + n[0] * o2, p[1] + n[1] * o2];
          if (!J.some((j) => Math.hypot(c[0] - j.x, c[1] - j.y) < j.maxHw + 14))
            atrees.push({ x: c[0], y: c[1], r: 1.9 });
        }
    }
    OSM_MODEL = { roads, J, blds, trees, atrees };
    return OSM_MODEL;
  }
  function plStroke(o, pts, w, col, extra) {
    o.push(
      `<polyline points="${pts.map((p) => f(p[0]) + ',' + f(p[1])).join(' ')}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linejoin="round"${extra || ''}/>`,
    );
  }
  function renderOSM(attrs) {
    const S = Object.assign({}, attrs, kv(attrs.cfg));
    const P = Object.assign({}, PAL[S.variant || 'r']);
    const W = Number(S.w || 390),
      H = Number(S.h || 600),
      s = Number(S.scale || 2.2),
      cx = Number(S.cx || 290),
      cy = Number(S.cy || 240);
    const vw = W / s,
      vh = H / s,
      view = { x0: cx - vw / 2, y0: cy - vh / 2, x1: cx + vw / 2, y1: cy + vh / 2 };
    const M = osmModel(),
      o = [];
    o.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(view.x0)} ${f(view.y0)} ${f(vw)} ${f(vh)}" width="${W}" height="${H}" font-family='${P.font}' style="display:block;background:${P.ground}">`,
    );
    o.push(
      `<rect x="${f(view.x0)}" y="${f(view.y0)}" width="${f(vw)}" height="${f(vh)}" fill="${P.lot.residential}"/>`,
    );
    VIEW = null;
    for (const b of M.blds) {
      if (
        b.c[0] + b.rad < view.x0 ||
        b.c[0] - b.rad > view.x1 ||
        b.c[1] + b.rad < view.y0 ||
        b.c[1] - b.rad > view.y1
      )
        continue;
      const hf = b.kind === 'apt' ? 3 : b.kind === 'shop' ? 1.3 : 1;
      const rad = (b.ang * Math.PI) / 180,
        ux = [Math.cos(rad), Math.sin(rad)],
        uy = [-Math.sin(rad), Math.cos(rad)];
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([a, c]) => [
        b.c[0] + (ux[0] * a * b.w) / 2 + (uy[0] * c * b.d) / 2,
        b.c[1] + (ux[1] * a * b.w) / 2 + (uy[1] * c * b.d) / 2,
      ]);
      if (b.kind === 'house' && s >= 1.2) {
        const fr = [b.c[0] + b.n[0] * (b.d / 2 + 0.2), b.c[1] + b.n[1] * (b.d / 2 + 0.2)];
        const dl = b.n[0] * (b.c[0] - fr[0]) + b.n[1] * (b.c[1] - fr[1]);
      }
      const pal = P.houses[b.k % P.houses.length];
      const side = b.kind === 'house' ? pal[2] : b.kind === 'shop' ? P.shop.side : P.apt.side;
      if (s >= 1.2)
        poly(
          o,
          corners.map(([x, y]) => [x + 0.45 * hf, y + 1.3 * hf]),
          side,
        );
      o.push(`<g transform="translate(${f(b.c[0])} ${f(b.c[1])}) rotate(${f(b.ang)})">`);
      if (b.kind === 'house') house(o, P, -b.w / 2, -b.d / 2, b.w, b.d, b.k, s, 1, true);
      else if (b.kind === 'shop') {
        flatRoof(
          o,
          P,
          -b.w / 2,
          -b.d / 2,
          b.w,
          b.d,
          P.shop.roofs[b.k % P.shop.roofs.length],
          P.shop.parapet,
          P.shop.side,
          P.shop.unit,
          0,
          s,
          rng(b.k),
        );
        if (P.downtown && s >= 1.2 && b.k % 5 < 3) {
          const front = b.n[0] * uy[0] + b.n[1] * uy[1] > 0 ? -1 : 1;
          const ay = front < 0 ? -b.d / 2 - 1.5 : b.d / 2;
          o.push(
            `<rect x="${f(-b.w / 2 + 0.6)}" y="${f(ay)}" width="${f(b.w - 1.2)}" height="1.5" fill="${P.awnings[b.k % P.awnings.length]}"/>`,
          );
        }
      } else
        flatRoof(
          o,
          P,
          -b.w / 2,
          -b.d / 2,
          b.w,
          b.d,
          P.apt.roof,
          P.apt.parapet,
          P.apt.side,
          P.apt.unit,
          0,
          s,
          rng(b.k),
        );
      o.push('</g>');
    }
    for (const r of M.roads) plStroke(o, r.pts, 2 * (hwR(r) + 2.4), P.walk);
    for (const r of M.roads) plStroke(o, r.pts, 2 * hwR(r) + Math.max(0.6, 1.6 / s), P.curb);
    for (const r of M.roads) plStroke(o, r.pts, 2 * hwR(r), P.road[r.cls]);
    const mw = Math.max(0.15, 0.7 / s);
    for (const r of M.roads) {
      if (r.cls === 'arterial') {
        plStroke(o, offsetPl(r.pts, 0.22), mw, P.mark);
        plStroke(o, offsetPl(r.pts, -0.22), mw, P.mark);
        plStroke(o, offsetPl(r.pts, LW.arterial), mw, P.mark, ' stroke-dasharray="3 6"');
        plStroke(o, offsetPl(r.pts, -LW.arterial), mw, P.mark, ' stroke-dasharray="3 6"');
      } else if (r.cls === 'collector') plStroke(o, r.pts, mw, P.mark);
    }
    for (const j of M.J)
      o.push(
        `<circle cx="${f(j.x)}" cy="${f(j.y)}" r="${f(j.maxHw + 0.6)}" fill="${P.road[j.major.cls]}"/>`,
      );
    const ph = S.phase || 'ew';
    const sigs = [];
    for (const j of M.J)
      for (const rd of j.roads) {
        const other = rd === j.roads[0] ? j.roads[1] : j.roads[0];
        const sJ = projS(rd.pts, [j.x, j.y]);
        for (const dir of [1, -1]) {
          if (dir === 1 && sJ < 6) continue;
          if (dir === -1 && sJ > rd.len - 6) continue;
          const { u: u0 } = along(rd.pts, Math.max(0.1, Math.min(rd.len - 0.1, sJ - dir * 2)));
          const u = [u0[0] * dir, u0[1] * dir],
            n = [-u[1], u[0]];
          const isMajor = rd === j.major;
          const dB = hwR(other) + (j.ctrl === 'signal' ? 5 : 1.6);
          const p = [j.x - u[0] * dB, j.y - u[1] * dB],
            hw = hwR(rd);
          if (j.ctrl === 'signal') {
            const zp = [j.x - u[0] * (hwR(other) + 2.5), j.y - u[1] * (hwR(other) + 2.5)];
            ln(
              o,
              zp[0] - n[0] * hw,
              zp[1] - n[1] * hw,
              zp[0] + n[0] * hw,
              zp[1] + n[1] * hw,
              P.mark,
              3,
              ' stroke-dasharray="0.6 0.6"',
            );
            const st = (isMajor ? ph === 'ew' : ph === 'ns') ? 'g' : 'r';
            sigs.push(
              `<path d="M${f(p[0])} ${f(p[1])}L${f(p[0] + n[0] * hw)} ${f(p[1] + n[1] * hw)}" stroke="${P.sig[st]}" stroke-width="${f(Math.max(0.9, 3 / s))}" stroke-linecap="round"/>`,
            );
          } else if ((j.ctrl === 'stop' && !isMajor) || j.ctrl === 'allway') {
            ln(o, p[0], p[1], p[0] + n[0] * hw, p[1] + n[1] * hw, P.mark, Math.max(0.4, 1.4 / s));
            const sp = [p[0] + n[0] * (hw + 1.6), p[1] + n[1] * (hw + 1.6)];
            sigs.push(
              `<polygon points="${octPts(sp[0], sp[1], Math.max(1.4, 5 / s))}" fill="${P.stop}" stroke="#fff" stroke-width="${f(Math.max(0.2, 1 / s))}"/>`,
            );
          }
        }
      }
    drawTrees(o, P, P.downtown ? M.trees.concat(M.atrees) : M.trees, s);
    if (S.traffic !== '0') {
      const main = M.roads[0],
        jb = M.J.find((j) => j.roads.includes(main) && j.roads.some((x) => x.id === 'b'));
      const sJ = projS(main.pts, [jb.x, jb.y]);
      const band = (pts, L) => seg(o, pts, P.cong[L], Math.min(2.4, Math.max(1.1, 4 / s)), L, P, s);
      const lane = (side, k) => side * LW.arterial * (k + 0.5);
      const cut = (pts, a0, a1) => {
        const out = [];
        for (let d = a0; d <= a1; d += 4) out.push(along(pts, d).p);
        out.push(along(pts, a1).p);
        return out;
      };
      for (const k of [0, 1]) {
        const eb = offsetPl(main.pts, lane(1, k)),
          wb = offsetPl(main.pts, lane(-1, k));
        band(cut(eb, 0, sJ - 130), 2);
        band(cut(eb, sJ - 126, sJ - 13), 3);
        band(cut(eb, sJ + 13, main.len), 1);
        band(cut(wb, 0, sJ - 13), 1);
        band(cut(wb, sJ + 13, main.len), 1);
      }
      const bR = M.roads[2];
      const sb = projS(bR.pts, [jb.x, jb.y]);
      band(cut(offsetPl(bR.pts, LW.collector * 0.5), 0, sb - 14), 1);
      band(cut(offsetPl(bR.pts, -LW.collector * 0.5), sb + 14, bR.len), 0);
      const cars = [];
      for (const k of [0, 1]) {
        const eb = offsetPl(main.pts, lane(1, k));
        let d = sJ - 13 - 2.5,
          i = 0;
        while (d > sJ - 124) {
          const { p, u } = along(eb, d);
          cars.push({
            id: 'oq' + k + i,
            kind: i % 9 === 4 ? 'van' : 'car',
            x: p[0],
            y: p[1],
            a: (Math.atan2(u[1], u[0]) * 180) / Math.PI,
            brake: true,
            tail: d < sJ - 117,
            emote: k === 0 && d < sJ - 117 ? 'queue' : null,
          });
          d -= 6.9 + (i % 9 === 4 ? 1.5 : 0);
          i++;
        }
        const wb = offsetPl(main.pts, lane(-1, k));
        for (let d2 = 30 + k * 18; d2 < main.len - 10; d2 += 34 + ((d2 * 7) % 13)) {
          const { p, u } = along(wb, d2);
          cars.push({
            id: 'ow' + k + d2,
            kind: 'car',
            x: p[0],
            y: p[1],
            a: (Math.atan2(-u[1], -u[0]) * 180) / Math.PI,
          });
        }
      }
      for (let d2 = 20; d2 < sb - 16; d2 += 26) {
        const { p, u } = along(offsetPl(bR.pts, LW.collector * 0.5), d2);
        cars.push({
          id: 'ob' + d2,
          kind: 'car',
          x: p[0],
          y: p[1],
          a: (Math.atan2(u[1], u[0]) * 180) / Math.PI,
          brake: d2 > sb - 60,
        });
      }
      o.push(sigs.join(''));
      for (const g of cars)
        if (g.x > view.x0 - 10 && g.x < view.x1 + 10 && g.y > view.y0 - 10 && g.y < view.y1 + 10)
          vehicleR(o, P, g, s);
      if (S.emotes !== '0')
        for (const g of cars)
          if (g.emote && g.x > view.x0 && g.x < view.x1 && g.y > view.y0 && g.y < view.y1)
            o.push(
              `<g transform="translate(${f(g.x)} ${f(g.y)}) scale(${f(1 / s)}) translate(0 -6)">${bubble(g.emote, P, 26)}</g>`,
            );
      if (S.pin) {
        const [tone, text] = S.pin.split(':');
        pinsLayer(
          { pins: `${f(jb.x)},${f(jb.y - 10)},${tone === 'd' ? '!' : '?'},${tone},${text || ''}` },
          P,
          o,
          s,
        );
      }
    } else o.push(sigs.join(''));
    o.push('</svg>');
    VIEW = null;
    return o.join('');
  }

  // ---------- main render ----------
  function render(attrs) {
    const S = Object.assign({}, attrs, kv(attrs.cfg));
    const variant = S.variant || 'a';
    const P = Object.assign({}, PAL[variant] || PAL.a);
    if (S.chaos === '1') P.showChaos = true;
    const W = Number(S.w || 390),
      H = Number(S.h || 844);
    const s = Number(S.scale || 2),
      cx = Number(S.cx || 420),
      cy = Number(S.cy || 420);
    S.jam = Number(S.jam != null ? S.jam : 2);
    S.vacant = S.vacant === '1';
    S.pxo = S.pxo === '1';
    const vw = W / s,
      vh = H / s;
    const view = { x0: cx - vw / 2, y0: cy - vh / 2, x1: cx + vw / 2, y1: cy + vh / 2 };
    VIEW = view;
    const T = buildTown(S);
    S.T = T;
    const snap = snapshot(T, S);
    const o = [];
    o.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(view.x0)} ${f(view.y0)} ${f(vw)} ${f(vh)}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice" font-family='${P.font}' style="display:block;background:${P.bg}">`,
    );
    o.push(`<rect x="0" y="0" width="990" height="990" fill="${P.ground}"/>`);
    if (P.refined) refinedLayers(T, S, P, o, s, view, snap);
    else {
      blocks(T, S, P, o, s, view);
      const detail = P.mode !== 'schem' || s >= 2.2;
      if (P.mode === 'schem' && !detail) {
        schematic(T, S, P, o, s, snap);
      } else {
        const PP = P.mode === 'schem' ? Object.assign({}, P, { mode: 'flat', edge: false }) : P;
        roadsFlat(T, S, PP, o, s, view);
        crossings(T, S, PP, o, s);
        zones(T, S, PP, o, s);
        congestionFlat(T, S, PP, o, s, snap);
        controlsFlat(T, S, PP, o, s);
      }
    }
    const margin = 20;
    if (S.cars !== '0')
      for (const g of snap.A)
        if (
          g.x > view.x0 - margin &&
          g.x < view.x1 + margin &&
          g.y > view.y0 - margin &&
          g.y < view.y1 + margin
        )
          vehicle(o, P.mode === 'schem' && detail ? Object.assign({}, P) : P, g, s);
    overlays(T, S, P, o, s, snap, view);
    emotesLayer(S, P, o, s, snap, view);
    streetLabels(T, S, P, o, s, view);
    pinsLayer(S, P, o, s);
    if (S.finger) {
      const [x, y] = S.finger.split(',').map(Number);
      o.push(
        `<g transform="translate(${x} ${y}) scale(${f(1 / s)})"><circle r="20" fill="#1D1F1E" opacity=".22"/><circle r="20" fill="none" stroke="#fff" stroke-width="2.5"/><circle r="5" fill="#fff"/></g>`,
      );
    }
    if (S.drag) {
      const [x1, y1, x2, y2] = S.drag.split(',').map(Number);
      o.push(
        `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#1D1F1E" stroke-width="${f(3 / s)}" opacity=".45" stroke-dasharray="${f(2 / s)} ${f(5 / s)}" stroke-linecap="round"/><g transform="translate(${x2} ${y2}) scale(${f(1 / s)})"><circle r="20" fill="#1D1F1E" opacity=".22"/><circle r="20" fill="none" stroke="#fff" stroke-width="2.5"/><circle r="5" fill="#fff"/></g>`,
      );
    }
    if (S.spot) {
      const [x, y, r] = S.spot.split(',').map(Number);
      const R = r / s;
      o.push(
        `<path fill-rule="evenodd" d="M${f(view.x0 - 10)} ${f(view.y0 - 10)}H${f(view.x1 + 10)}V${f(view.y1 + 10)}H${f(view.x0 - 10)}Z M${f(x - R)} ${y}a${f(R)} ${f(R)} 0 1 0 ${f(2 * R)} 0a${f(R)} ${f(R)} 0 1 0 ${f(-2 * R)} 0Z" fill="#141917" opacity=".5"/><circle cx="${x}" cy="${y}" r="${f(R)}" fill="none" stroke="#fff" stroke-width="${f(3 / s)}"/>`,
      );
    }
    o.push('</svg>');
    return o.join('');
  }

  const ATTRS = [
    'variant',
    'w',
    'h',
    'cfg',
    'cx',
    'cy',
    'scale',
    'jam',
    'phase',
    'ctrl',
    'incident',
    'select',
    'pins',
    'finger',
    'drag',
    'ghost',
    'ghostbad',
    'spot',
    'emotes',
    'traffic',
    'labels',
    'vacant',
    'roads',
    'zones',
    'link',
    'preview',
    'cars',
    'chaos',
    'pxo',
    'drop',
  ];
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
    const t0 = performance.now();
    for (const el of QUEUE) {
      QUEUE.delete(el);
      if (el.isConnected) el._r();
      if (performance.now() - t0 > 40) break;
    }
    if (QUEUE.size) setTimeout(pump, 0);
    else pumping = false;
  }
  class GnMap extends HTMLElement {
    static get observedAttributes() {
      return ATTRS;
    }
    connectedCallback() {
      this.style.display = 'block';
      this.style.overflow = 'hidden';
      if (!this.style.width) this.style.width = '100%';
      if (!this.style.height) this.style.height = '100%';
      enqueue(this);
    }
    attributeChangedCallback() {
      if (!this.isConnected) return;
      enqueue(this);
    }
    _r() {
      const a = {};
      for (const n of ATTRS) {
        const v = this.getAttribute(n);
        if (v != null && v !== '') a[n] = v;
      }
      if (a.ghostbad) a.ghostBad = a.ghostbad;
      const c = kv(a.cfg);
      if (c.ghostbad) a.ghostBad = c.ghostbad;
      if (c.ghostat) a.ghostAt = c.ghostat;
      try {
        const svg = render(a);
        this.innerHTML =
          '<img alt="" draggable="false" style="display:block;width:100%;height:100%;object-fit:cover" src="data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(svg) +
          '">';
      } catch (e) {
        this.innerHTML =
          '<pre style="font:11px monospace;color:#b00;padding:8px">gn-map: ' +
          esc(e.message) +
          '</pre>';
        console.error(e);
      }
    }
  }
  customElements.define('gn-map', GnMap);

  // one vehicle / pedestrian sprite, centred; attrs: variant, kind, state (comma list), px (pixels per metre), w, h, a
  class GnSprite extends HTMLElement {
    static get observedAttributes() {
      return ['variant', 'kind', 'state', 'px', 'w', 'h', 'a', 'bg'];
    }
    connectedCallback() {
      this._r();
    }
    attributeChangedCallback() {
      if (this.isConnected) this._r();
    }
    _r() {
      const P = Object.assign({}, PAL[this.getAttribute('variant') || 'a']);
      const px = Number(this.getAttribute('px') || 8),
        w = Number(this.getAttribute('w') || 80),
        h = Number(this.getAttribute('h') || 40);
      const g = {
        id: this.getAttribute('kind') + (this.getAttribute('state') || ''),
        kind: this.getAttribute('kind') || 'car',
        x: 0,
        y: 0,
        a: Number(this.getAttribute('a') || 0),
      };
      for (const st of (this.getAttribute('state') || '').split(',').filter(Boolean)) g[st] = true;
      if (g.chaos) g.spot = true;
      const o = [];
      vehicle(o, P, g, px);
      if (g.emote) {
      }
      const vw = w / px,
        vh = h / px;
      const bg = this.getAttribute('bg') || P.road.local;
      this.innerHTML = `<svg viewBox="${f(-vw / 2)} ${f(-vh / 2)} ${f(vw)} ${f(vh)}" width="${w}" height="${h}" style="display:block;background:${bg}">${o.join('')}</svg>`;
    }
  }
  customElements.define('gn-sprite', GnSprite);
  class GnOsm extends HTMLElement {
    static get observedAttributes() {
      return ['variant', 'w', 'h', 'cfg'];
    }
    connectedCallback() {
      this.style.display = 'block';
      this.style.overflow = 'hidden';
      if (!this.style.position) this.style.position = 'relative';
      if (!this.style.width) this.style.width = '100%';
      if (!this.style.height) this.style.height = '100%';
      enqueue(this);
    }
    attributeChangedCallback() {
      if (this.isConnected) enqueue(this);
    }
    _r() {
      const a = {};
      for (const n of ['variant', 'w', 'h', 'cfg']) {
        const v = this.getAttribute(n);
        if (v) a[n] = v;
      }
      try {
        const svg = renderOSM(a);
        const night = (a.variant || '').endsWith('n');
        this.innerHTML =
          '<img alt="" draggable="false" style="display:block;width:100%;height:100%;object-fit:cover" src="data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(svg) +
          '"><div style="position:absolute;right:6px;bottom:4px;font:11px system-ui,sans-serif;color:' +
          (night ? '#C9CCD6' : '#4A4757') +
          ';background:' +
          (night ? 'rgba(23,26,34,.85)' : 'rgba(255,253,247,.88)') +
          ';padding:2px 7px;border-radius:5px">© OpenStreetMap contributors</div>';
      } catch (e) {
        this.innerHTML =
          '<pre style="font:11px monospace;color:#b00;padding:8px">gn-osm: ' +
          esc(e.message) +
          '</pre>';
        console.error(e);
      }
    }
  }
  customElements.define('gn-osm', GnOsm);

  class GnEmote extends HTMLElement {
    static get observedAttributes() {
      return ['variant', 'emote', 'size'];
    }
    connectedCallback() {
      this._r();
    }
    attributeChangedCallback() {
      if (this.isConnected) this._r();
    }
    _r() {
      const P = PAL[this.getAttribute('variant') || 'a'];
      const size = Number(this.getAttribute('size') || 24);
      const box = size + 12;
      this.innerHTML = `<svg viewBox="${-box / 2} ${-box - 2} ${box} ${box + 4}" width="${box}" height="${box + 4}" style="display:block;overflow:visible">${bubble(this.getAttribute('emote') || 'queue', P, size)}</svg>`;
    }
  }
  customElements.define('gn-emote', GnEmote);
  window.GN = {
    EMOTES,
    PAL,
    ROADS,
    render,
    renderOSM,
    lib: {
      f,
      rng,
      hash,
      rr,
      poly,
      ln,
      flatRoof,
      roofGable,
      house,
      drawTrees,
      vehicleR,
      bubble,
      seg,
      octPts,
      pinsLayer,
      label,
      offsetPl,
      along,
      plLen,
      projS,
      plDist,
      cluster,
      esc,
      KIND,
      LW,
      MINPX,
      setView: (v) => {
        VIEW = v;
      },
    },
  };
})();
