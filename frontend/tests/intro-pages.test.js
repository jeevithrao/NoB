import test from 'node:test'
import assert from 'node:assert/strict'
import { INTRO_PAGES } from '../src/intro-pages.js'
import { afterSplash, afterIntro } from '../src/entry-flow.js'

test('the new introduction has four pages and all nine owner-provided paragraphs in order', () => {
  assert.equal(INTRO_PAGES.length, 4)
  const blocks = INTRO_PAGES.flatMap(({ heading, paragraphs }) => [...(heading ? [heading] : []), ...paragraphs])
  assert.equal(blocks.length, 9)
  assert.match(blocks[0], /^Footnotes are often brief pieces of information/)
  assert.match(blocks[1], /^Similarly, Footnotes of Bangalore/)
  assert.match(blocks[2], /^We are a group of Bangaloreans/)
  assert.equal(blocks[3], 'So, how does it work?')
  assert.match(blocks[4], /^Pick a neighbourhood, choose a time that suits you/)
  assert.equal(blocks[5], 'All you need is your curiosity, a pair of headphones, and a sense of wonder.')
  assert.equal(blocks[6], 'Is it a walk? Yes. Is it time travel? In a way, absolutely!')
  assert.match(blocks[7], /^It's an opportunity to step into the past/)
  assert.match(blocks[8], /Let's discover the stories that make this city what it is\.$/)
})

test('the intro pages are short enough to read as individual sections', () => {
  for (const page of INTRO_PAGES) {
    assert.ok(page.paragraphs.length > 0)
    const words = [page.heading, ...page.paragraphs].filter(Boolean).join(' ').split(/\s+/)
    assert.ok(words.length < 100)
  }
})

test('finishing or skipping the updated introduction retains account routing', () => {
  assert.equal(afterSplash({ live: true, signedIn: false }), 'about')
  assert.equal(afterIntro({ live: true, signedIn: false }), 'welcome')
  assert.equal(afterIntro({ live: true, signedIn: true }), 'home')
})
