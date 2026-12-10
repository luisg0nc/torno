// torno's pieces on the bench: where each lies, which cable plugs it in and when, what it shows as the words reach it,
// and the core's life: the box with a lid from torno's manual, cut by the Section tool's plane as it is dragged.
// js/bench.js, the same on each toolkit's site, reads this. Nothing here is fetched and nothing is kept.
window.BENCH = (() => {
  'use strict'

  // The box of the manual's worked part, in millimetres: a tub 60 by 40 by 30 with 2 mm walls, and a lid of a 2 mm
  // plate with a 2 mm lip inside the tub, 0.2 mm clear of it on each side. x runs along the width, and the cut keeps
  // what is below `t`. Drawn as torno's view would show it, in an isometric view; the soft edges are left out.
  const W = 60, D = 40, H = 30, WALL = 2, LIP = 2, GAP = 0.2
  const K = 2, OX = 94, OY = 74, C30 = Math.cos(Math.PI / 6)
  const P = (x, y, z) => `${(OX + (x - y) * C30 * K).toFixed(1)} ${(OY + (x + y) * 0.5 * K - z * K).toFixed(1)}`
  const poly = pts => `M${pts.map(p => P(...p)).join('L')}Z`
  const quadX = (x, y0, y1, z0, z1) => poly([[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]])
  const quadY = (y, x0, x1, z0, z1) => poly([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]])
  const quadZ = (z, x0, x1, y0, y1) => poly([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]])

  function geometry (t) {
    const cut = t < W - 0.01
    const top = H + WALL
    const out = []
    const hole = cut && t > WALL && t < W - WALL
    if (hole) {
      // Inside the tub, seen through the cut: its far wall, its side wall, its floor.
      out.push(`<path class="in-back" d="${quadX(WALL, WALL, D - WALL, WALL, H - LIP)}"/>`)
      out.push(`<path class="in-side" d="${quadY(WALL, WALL, t, WALL, H - LIP)}"/>`)
      out.push(`<path class="in-floor" d="${quadZ(WALL, WALL, t, WALL, D - WALL)}"/>`)
    }
    // The outside: the long side, then the lid's top.
    out.push(`<path class="side" d="${quadY(D, 0, t, 0, H)}"/>`)
    out.push(`<path class="side lid" d="${quadY(D, 0, t, H, top)}"/>`)
    out.push(`<path class="top" d="${quadZ(top, 0, t, 0, D)}"/>`)
    if (cut) {
      // The cut face, hatched: the tub's U, the lid's plate, and the lip between the walls.
      const tub = quadX(t, 0, D, 0, H) + (hole ? quadX(t, WALL, D - WALL, WALL, H) : '')
      out.push(`<path class="cut" fill-rule="evenodd" d="${tub}"/>`)
      out.push(`<path class="cut" d="${quadX(t, 0, D, H, top)}"/>`)
      if (t > WALL + GAP && t < W - WALL - GAP) out.push(`<path class="cut" d="${quadX(t, WALL + GAP, D - WALL - GAP, H - LIP, H)}"/>`)
    } else {
      out.push(`<path class="end" d="${quadX(W, 0, D, 0, H)}"/>`)
      out.push(`<path class="end lid" d="${quadX(W, 0, D, H, top)}"/>`)
    }
    // The plane, a little larger than the part, and its handle.
    out.push(`<path class="plane" d="${poly([[t, -10, -6], [t, D + 10, -6], [t, D + 10, top + 6], [t, -10, top + 6]])}"/>`)
    const [hx, hy] = P(t, D + 10, top + 6).split(' ')
    out.push(`<g class="handle" transform="translate(${hx} ${hy})"><circle r="6"/><path d="M-11 6.4L-15 8.7M11 -6.4L15 -8.7"/></g>`)
    return out.join('')
  }
  // The card's offset is from the part's centre, as build123d places a Box.
  const offset = t => `${(t - W / 2).toFixed(1)} mm`

  function draw (core, t) {
    core.querySelector('.cutaway').innerHTML = geometry(t)
    core.querySelector('[data-offset]').textContent = offset(t)
  }

  function alive (core) {
    const ease = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
    // The drag: from the whole part in to near its far wall, back out a little, then off the end again. Seconds, and
    // where the plane is at the end of each stretch.
    const PATH = [[1.2, 60], [3.2, 14], [1.4, 14], [1.8, 36], [1.6, 36], [2.0, 60]]
    const TURN = PATH.reduce((a, [s]) => a + s, 0)
    let raf = 0, t0 = 0
    function tick (now) {
      let s = ((now - t0) / 1000) % TURN, from = 60, t = 60
      for (const [len, to] of PATH) {
        if (s <= len) { t = from + (to - from) * ease(s / len); break }
        s -= len; from = to
      }
      draw(core, t)
      raf = requestAnimationFrame(tick)
    }
    return {
      start () { t0 = performance.now(); raf = requestAnimationFrame(tick) },
      stop () { cancelAnimationFrame(raf); draw(core, STILL) }
    }
  }
  const STILL = 26

  const buildTo = (api, n) => {
    const el = api.el('builds')
    el.dataset.at = n
    api.$('[data-build-says]', el).textContent = n === 1 ? '#6 failed: #5 stays on screen, marked stale' : n === 2 ? '#7 built. The part is up to date.' : '#5 built. The part is up to date.'
  }
  const paramTo = (api, n) => {
    const el = api.el('params')
    el.dataset.trying = n
    api.$('[data-wall]', el).textContent = n ? '2.4' : '2'
  }
  const toolTo = (api, i) => {
    api.$$('.tools li', api.el('tools')).forEach((li, k) => li.classList.toggle('on', k === i))
    api.el('tools').dataset.tool = i
  }
  const checkTo = (api, st) => { api.$('.entry').dataset.state = st }
  const pointTo = (api, on) => api.el('point').classList.toggle('picked', on)

  return {
    core: 'part',
    board: [1180, 1040],
    geometry,
    still: STILL,
    lay: {
      part: { x: 330, y: 330, cx: 550, cy: 465, r: 0, s: 1 },
      model: { x: 20, y: 30, cx: 480, cy: 440, r: -6, s: 0.82 },
      point: { x: 30, y: 400, cx: 470, cy: 500, r: 4, s: 0.82 },
      mesh: { x: 30, y: 690, cx: 500, cy: 480, r: -3, s: 0.82 },
      builds: { x: 420, y: 40, cx: 560, cy: 430, r: 2, s: 0.82 },
      params: { x: 410, y: 690, cx: 590, cy: 520, r: -2, s: 0.82 },
      tools: { x: 880, y: 30, cx: 630, cy: 440, r: 5, s: 0.82 },
      check: { x: 880, y: 360, cx: 640, cy: 520, r: 4, s: 0.82 },
      export: { x: 880, y: 580, cx: 560, cy: 515, r: -4, s: 0.82 },
      molda: { x: 420, y: 960, cx: 550, cy: 1005, r: 0, s: 1 }
    },
    order: ['model', 'builds', 'point', 'params', 'tools', 'check', 'export', 'mesh'],
    cables: [
      { from: 'model', fs: 'right', fa: 0.5, to: 'part', ts: 'left', ta: 0.24, at: 1 },
      { from: 'builds', fs: 'bottom', fa: 0.5, to: 'part', ts: 'top', ta: 0.5, at: 2 },
      { from: 'point', fs: 'right', fa: 0.5, to: 'part', ts: 'left', ta: 0.56, at: 3 },
      { from: 'params', fs: 'top', fa: 0.5, to: 'part', ts: 'bottom', ta: 0.5, at: 4 },
      { from: 'tools', fs: 'left', fa: 0.5, to: 'part', ts: 'right', ta: 0.24, at: 5 },
      { from: 'check', fs: 'left', fa: 0.5, to: 'part', ts: 'right', ta: 0.56, at: 6, check: true },
      { from: 'export', fs: 'left', fa: 0.5, to: 'part', ts: 'bottom', ta: 0.86, at: 7 },
      { from: 'mesh', fs: 'right', fa: 0.3, to: 'part', ts: 'left', ta: 0.84, at: 8 }
    ],
    focus: [['part'], ['part', 'model'], ['builds'], ['point'], ['params'], ['tools'], ['check'], ['export'], ['mesh'], ['molda', 'part']],
    checkAt: 6.05,
    alive,

    step (s, set, api) {
      set('build', s < 1.8 ? 0 : s < 2.15 ? 1 : 2, n => buildTo(api, n))
      set('point', s > 2.85 && s < 3.6, on => pointTo(api, on))
      set('param', s > 3.9 && s < 4.4 ? 1 : 0, n => paramTo(api, n))
      set('tool', s < 4.7 ? 0 : s < 5.0 ? 0 : s < 5.25 ? 1 : s < 5.5 ? 3 : 0, i => toolTo(api, i))
      set('check', s >= 6.05 ? 'passing' : 'unchecked', st => checkTo(api, st))
    },
    reset (api) { buildTo(api, 2); pointTo(api, true); paramTo(api, 0); toolTo(api, 0); checkTo(api, 'passing') },
    seen (id, on, api) {
      if (!on) return this.reset(api)
      if (id === 'builds') api.play(id, [[10, () => buildTo(api, 0)], [1200, () => buildTo(api, 1)], [1600, () => buildTo(api, 2)], [2600, () => {}]])
      if (id === 'point') api.play(id, [[10, () => pointTo(api, false)], [900, () => pointTo(api, true)], [3000, () => {}]])
      if (id === 'params') api.play(id, [[1200, () => paramTo(api, 1)], [1800, () => paramTo(api, 0)], [1200, () => {}]])
      if (id === 'tools') api.play(id, [[1300, () => toolTo(api, 1)], [1300, () => toolTo(api, 3)], [1300, () => toolTo(api, 0)]])
      if (id === 'check') api.play(id, [[10, () => checkTo(api, 'unchecked')], [1800, () => checkTo(api, 'passing')], [3000, () => {}]])
    }
  }
})()
