// The WASM host reads resources synchronously by offset. Mount an in-memory
// suffix without copying the player's 240 MB archive or changing OPFS.
export function withSuffix(file, suffix) {
  const extra = new Uint8Array(suffix);
  const start = file?.getSize() || 0;
  return {
    getSize: () => start + extra.length,
    close: () => file?.close(),
    read(target, {at}) {
      let count=0;
      if (at < start) {
        const n=Math.min(start-at,target.length);
        count=file.read(target.subarray(0,n), {at});
        if (count<n) return count;
      }
      const pos=at+count-start;
      if (count<target.length && pos>=0 && pos<extra.length) {
        const chunk=extra.subarray(pos,pos+target.length-count);
        target.set(chunk,count); count+=chunk.length;
      }
      return count;
    }
  };
}
