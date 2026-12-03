// torno.luisg.me (`site/`) is one page. The addresses the old site had still answer: with that page, with a redirect to
// the manual on MOLDA's site, or with a file at the same path. This walks them, as GitHub Pages would serve them.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MASCOT, sceneSVG, watchScene } from '../site/assets/mascot.js'

const site = fileURLToPath(new URL('../site/', import.meta.url))
const ORIGIN = 'https://torno.luisg.me'
const MOLDA = 'https://molda.luisg.me/'
const CHAPTER = 'https://molda.luisg.me/torno/'

const PAGE = ['/', '/index.html']

/** Old pages that are now the manual's chapter. `/demo/` was on the site until the story took its place. */
const MOVED = ['/manual/', '/manual/index.html', '/stories/simracing-panel.html', '/demo/', '/demo/index.html']

const images = (at, names) => names.split(' ').map((name) => `${at}/${name}`)

/** Every other address the old site answered. */
const FILES = [
  ...images('/assets', 'site.css site.js story.css story.js manual.css torno.svg pino.svg'),
  ...images('/assets/fonts', 'instrument-sans-400.woff2 instrument-sans-500.woff2 instrument-sans-600.woff2 martian-mono-400.woff2'),
  ...images('/assets/img', 'hero.png hero-dark.png marks.png chat.png export.png sketch.png review.png tracing.png site-preview.png social-preview.png demo.mp4'),
  '/stories/simracing-panel.js',
  // The manual's page was published with the whole of the repository's docs/images beside it.
  ...images('/manual/images', 'README.md chat.png demo.gif demo.mp4 export.png first-screen.png hero-dark.png hero.png how-it-works.svg loop.svg marks.png objects.png review.png section.png site-preview.png sketch.png social-preview.png story-dark.gif story.gif tracing.png'),
  ...images('/manual/images/demo-frames', 'frame-01.png frame-02.png frame-03.png frame-04.png frame-05.png frame-06.png frame-07.png frame-08.png make.sh')
]

/** What the new site has that the old one did not. */
const NEW = ['/assets/mascot.js', '/assets/fonts/LICENSE-instrument-sans.txt', '/assets/fonts/LICENSE-martian-mono.txt']

/** The file GitHub Pages answers an address with, or null for its 404. */
function served(address) {
  const path = address.endsWith('/') ? `${address}index.html` : address
  const file = join(site, path)
  return existsSync(file) && statSync(file).isFile() ? file : null
}

const text = (address) => readFileSync(served(address), 'utf8')

const allFiles = () =>
  readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/${relative(site, join(entry.parentPath, entry.name)).split(sep).join('/')}`)

const SIGNATURES = { '.png': '89504e47', '.gif': '47494638', '.woff2': '774f4632' }

describe('every old address', () => {
  it.each([...PAGE, ...MOVED, ...FILES])('%s answers', (address) => {
    expect(served(address)).not.toBeNull()
    const signature = SIGNATURES[extname(address)]
    if (signature) expect(readFileSync(served(address)).subarray(0, 4).toString('hex')).toBe(signature)
  })

  it.each(PAGE)('%s is the one page', (address) => {
    expect(text(address)).toContain('<h1 id="title">torno is now a toolkit for MOLDA</h1>')
  })

  it.each(MOVED)('%s sends to the manual chapter, with a link for who is not sent', (address) => {
    const html = text(address)
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${CHAPTER}">`)
    expect(html).toContain(`<a href="${CHAPTER}">`)
    expect(html).toContain(`<link rel="canonical" href="${CHAPTER}">`)
  })

  it('lists every file the site publishes', () => {
    const known = new Set([...PAGE, ...MOVED, ...FILES, ...NEW, '/.nojekyll'])
    expect(allFiles().filter((file) => !known.has(file))).toEqual([])
  })
})

describe('the page', () => {
  const html = () => text('/')

  it('has a button to MOLDA and one to the manual chapter', () => {
    expect(html()).toMatch(new RegExp(`<a class="button[^"]*" href="${MOLDA}">`))
    expect(html()).toMatch(new RegExp(`<a class="button[^"]*" href="${CHAPTER}">`))
  })

  it('tells who has the old app where its last release is', () => {
    expect(html()).toContain('href="https://github.com/luisg0nc/torno/releases/tag/standalone-final"')
  })

  it('says whose the mascot is', () => {
    const footer = html().match(/<footer[\s\S]*<\/footer>/)[0].replace(/\s+/g, ' ')
    expect(footer).toContain('The Claude Code mascot is Anthropic’s.')
    expect(footer).toContain('MOLDA is not affiliated with Anthropic.')
  })

  it('has no long dash', () => {
    for (const address of [...PAGE, ...MOVED]) expect(text(address)).not.toMatch(/[–—]/)
  })
})

describe('what the site loads', () => {
  const sheets = () => allFiles().filter((file) => file.endsWith('.css'))
  const scripts = () => allFiles().filter((file) => file.endsWith('.js'))
  const htmls = () => allFiles().filter((file) => file.endsWith('.html'))

  /** The addresses a browser fetches by itself: not a link to follow, nor what a preview of the link reads. */
  function fetched(file) {
    const body = text(file)
    if (file.endsWith('.css')) return [...body.matchAll(/url\(\s*['"]?([^'")]+)/g)].map((m) => m[1])
    if (file.endsWith('.js')) return [...body.matchAll(/(?:from\s+|import\s*\(?\s*|href=\\?["'])['"]?([\w./-]+\.(?:js|svg|png|css))/g)].map((m) => m[1])
    return [
      ...[...body.matchAll(/<(?:img|script|source|video|image|iframe|audio)\b[^>]*?\s(?:src|srcset|href|poster)="([^"]+)"/g)].map((m) => m[1]),
      ...[...body.matchAll(/<link\b(?![^>]*rel="canonical")[^>]*?\shref="([^"]+)"/g)].map((m) => m[1])
    ]
  }

  it('is all its own, and all there', () => {
    for (const file of [...htmls(), ...sheets(), ...scripts()]) {
      for (const address of fetched(file)) {
        expect(address, file).not.toMatch(/^([a-z]+:|\/\/)/i)
        // The mascot's addresses are the page's, since the page is what draws them.
        const base = file.endsWith('mascot.js') ? '/index.html' : file
        expect(served(posix.resolve(posix.dirname(base), address)), `${address} of ${file}`).not.toBeNull()
      }
    }
  })

  it('asks nothing of the network from a sheet or a script', () => {
    for (const file of sheets()) expect(text(file), file).not.toContain('@import')
    for (const file of scripts()) {
      expect(text(file), file).not.toMatch(/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|document\.cookie|localStorage/)
      expect(text(file).replaceAll('http://www.w3.org/2000/svg', ''), file).not.toMatch(/https?:/)
    }
  })

  it('names its own address in full only to a preview of the link', () => {
    for (const [, address] of text('/').matchAll(new RegExp(`content="(${ORIGIN}[^"]*)"`, 'g'))) {
      expect(served(address.slice(ORIGIN.length))).not.toBeNull()
    }
  })
})

describe('the mascot', () => {
  it('is on, and the word stands in its place when off', () => {
    expect(MASCOT).toBe(true)
    expect(sceneSVG(true)).toContain('class="cc-critter"')
    expect(sceneSVG(true)).not.toContain('class="cc-word"')
    expect(sceneSVG(false)).not.toContain('class="cc-critter"')
    expect(sceneSVG(false)).toMatch(/<text class="cc-word"[^>]*>Claude<\/text>/)
  })

  it('carries a box with the toolkit’s logo, drawn or in a word', () => {
    for (const on of [true, false]) expect(sceneSVG(on)).toMatch(/<g class="cc-box">[\s\S]*<image href="assets\/torno\.svg"/)
  })

  function watched(reduced) {
    const classes = new Set()
    const figure = {
      innerHTML: '',
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) }
    }
    const listeners = []
    const less = { matches: reduced, addEventListener: (_type, listener) => listeners.push(listener) }
    const seen = { callback: null, watching: false }
    class Observer {
      constructor(callback) {
        seen.callback = callback
      }
      observe() {
        seen.watching = true
      }
      disconnect() {
        seen.watching = false
      }
    }
    watchScene({ figure, less, Observer, on: true })
    return {
      classes,
      figure,
      seen,
      onScreen: (isIntersecting) => seen.callback([{ isIntersecting }]),
      ask: (matches) => {
        less.matches = matches
        for (const listener of listeners) listener()
      }
    }
  }

  it('moves only while on screen', () => {
    const scene = watched(false)
    expect(scene.figure.innerHTML).toContain('<svg')
    expect([...scene.classes]).toEqual(['moving'])
    scene.onScreen(true)
    expect(scene.classes.has('on-screen')).toBe(true)
    scene.onScreen(false)
    expect(scene.classes.has('on-screen')).toBe(false)
  })

  it('is a still for who asks for less motion, then and later', () => {
    const scene = watched(true)
    expect(scene.figure.innerHTML).toContain('<svg')
    expect(scene.classes.size).toBe(0)
    expect(scene.seen.watching).toBe(false)
    scene.ask(false)
    scene.onScreen(true)
    scene.ask(true)
    expect(scene.classes.size).toBe(0)
    expect(scene.seen.watching).toBe(false)
  })

  it('has no movement outside the class a script gives it', () => {
    const css = text('/assets/site.css').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/(^|;)\s*animation(-name)?\s*:(?!\s*none)/.test(body)) expect(selector.trim()).toMatch(/\.moving\b/)
    }
    expect(css).toMatch(/\.moving:not\(\.on-screen\) \*\s*\{\s*animation-play-state: paused !important/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none !important/)
  })
})
