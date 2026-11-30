import test from 'node:test';
import assert from 'node:assert/strict';
import {createFrameMailbox, frameMailbox} from '../renderer/frame-mailbox.mjs';

test('frame mailbox publishes just the latest frame and consumes it once', () => {
  const output = createFrameMailbox(2, 1);
  const input = frameMailbox(output.buffer);
  const pixels = new Uint8ClampedArray(8);
  assert.equal(input.readInto(pixels), false);
  assert.equal(output.write(Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255)), true);
  const newest = Uint8Array.of(7, 8, 9, 255, 10, 11, 12, 255);
  assert.equal(output.write(newest), true);
  assert.equal(input.readInto(pixels), true);
  assert.deepEqual(Array.from(pixels), Array.from(newest));
  assert.equal(input.readInto(pixels), false);
});

test('only RGB is presented when SGL uses different alpha values for fog and sprites', () => {
  const output = createFrameMailbox(3, 1);
  const input = frameMailbox(output.buffer);
  const frame = Uint8Array.of(120, 115, 110, 198, 120, 115, 110, 255, 10, 20, 30, 0);
  const expected = [120, 115, 110, 255, 120, 115, 110, 255, 10, 20, 30, 255];
  const result = new Uint8ClampedArray(frame.length);
  const unaligned = new Uint8Array(frame.length + 1).subarray(1);
  unaligned.set(frame);
  for (const source of [frame, unaligned]) {
    assert.equal(output.write(source), true);
    assert.equal(input.readInto(result), true);
    assert.deepEqual(Array.from(result), expected);
    assert.equal(source[3], 198);
    assert.equal(source[11], 0);
  }
});
