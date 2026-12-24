// GND-3, the rule alone: the sentence on metering, pushback or taxi in a broadcast (js/ground.js:143-153). All text invented.
import assert from 'node:assert/strict'
import { groundNotice } from '@msp-live/viewer'
import { acceptance } from '../harness/index.ts'

acceptance('GND-3', 'the sentence that matters on the ground is taken out of a broadcast', { samples: 7 }, (check) => {
  const bare = (text: string): string | undefined => groundNotice(text)?.trim().replace(/\.$/, '') // with or without its full stop
  for (const [text, want] of [
    ['SAMPLE FIELD INFO B 1753Z. LANDING RUNWAY 30L. DEPARTURE METERING IN EFFECT. ADVISE YOU HAVE INFO B.', 'DEPARTURE METERING IN EFFECT'],
    ['SAMPLE FIELD INFO C. CALL FOR PUSHBACK ON 121.8. BIRDS NEAR THE FIELD.', 'CALL FOR PUSHBACK ON 121.8'], // the point in a frequency ends no sentence
    ['SAMPLE FIELD INFO D. TAXI WITH CAUTION NEAR GATE C5.', 'TAXI WITH CAUTION NEAR GATE C5'],
    ['TAXI SLOWLY. METERING IN EFFECT.', 'TAXI SLOWLY'], // the first of two
    ['SAMPLE FIELD INFO E. TAXIWAY A CLOSED. WIND CALM.', undefined], ['SAMPLE FIELD INFO F. WIND CALM.', undefined], ['', undefined],
  ] as const) { assert.equal(bare(text), want, text); check.sample() }
})
