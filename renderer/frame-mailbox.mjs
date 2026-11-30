const EMPTY = 0;
const WRITING = 1;
const READY = 2;
const READING = 3;
// Both WASM's frame allocation and ImageData start on a machine-word boundary.
// Keep the shared view aligned too so engines can copy whole words into it.
const HEADER_BYTES = 8;
const OPAQUE_ALPHA = new Uint32Array(Uint8Array.of(0, 0, 0, 255).buffer)[0];

// A producer can replace an unseen frame. A reader holds the slot only while
// copying pixels into its own ImageData, so neither thread waits for the other.
export function frameMailbox(buffer) {
  const state = new Int32Array(buffer, 0, 1);
  const pixels = new Uint8Array(buffer, HEADER_BYTES);
  const words = new Uint32Array(buffer, HEADER_BYTES);
  return {
    write(source) {
      const previous = Atomics.load(state, 0);
      if (previous !== EMPTY && previous !== READY) return false;
      if (Atomics.compareExchange(state, 0, previous, WRITING) !== previous) return false;
      // The game blends into an opaque display. SGL's internal alpha values
      // must not reach ImageData, where a browser can composite them again.
      if (source.byteOffset % 4 === 0) {
        const rgba = new Uint32Array(source.buffer, source.byteOffset, words.length);
        for (let i = 0; i < words.length; i++) words[i] = rgba[i] | OPAQUE_ALPHA;
      } else {
        pixels.set(source);
        for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
      }
      Atomics.store(state, 0, READY);
      return true;
    },
    readInto(destination) {
      if (Atomics.compareExchange(state, 0, READY, READING) !== READY) return false;
      destination.set(pixels);
      Atomics.store(state, 0, EMPTY);
      return true;
    },
  };
}

export function createFrameMailbox(width, height) {
  const buffer = new SharedArrayBuffer(HEADER_BYTES + width * height * 4);
  return {buffer, ...frameMailbox(buffer)};
}
