import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ExternalLink } from '@msp-live/model'
import { listenAdvice } from '../src/ui/radio.ts'

const link = (kind: ExternalLink['kind'], label: string, url: string): ExternalLink => ({ id: label, label, kind, url, opensIn: 'tab' })
const tower = link('audio', 'Tower', 'https://www.audio.example/listen?mount=tower')

test('the advice names the airport and Play, and does not say why it is silent, which nobody here can know', () => {
  const words = listenAdvice('XTFD', [tower])
  assert.match(words, /^Press Play there, and check that it shows XTFD\./)
  assert.match(words, /The channel may be quiet or gone; the app cannot tell which\.$/)
})

test('only a page of a radio provider counts as its list of channels', () => {
  const messages = link('page', 'Messages', 'https://messages.example/'), all = link('page', 'All channels', 'https://audio.example/all')
  assert.doesNotMatch(listenAdvice('XTFD', [tower, messages]), /Messages/)
  assert.match(listenAdvice('XTFD', [messages, tower, all]), / "All channels" has the current ones\.$/)
  assert.doesNotMatch(listenAdvice('XTFD', [all]), /All channels/, 'nothing to listen to')
})
