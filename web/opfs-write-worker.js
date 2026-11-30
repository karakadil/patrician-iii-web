function write(access, bytes, offset) {
  let written = 0;
  while (written < bytes.byteLength) {
    const length = access.write(bytes.subarray(written), {at:offset+written});
    if (!length) throw new Error('Не удалось записать файл.');
    written += length;
  }
  return offset+written;
}

self.onmessage = async ({data:{path,port,preserve}}) => {
  const pull = () => new Promise(resolve => {
    port.onmessage = event => resolve(event.data);
    port.postMessage({pull:true});
  });
  let access, previous, outcome = {};
  try {
    let directory = await navigator.storage.getDirectory();
    for (const name of path.slice(0,-1)) directory = await directory.getDirectoryHandle(name);
    const file = await directory.getFileHandle(path.at(-1));
    if (preserve) previous = new Uint8Array(await (await file.getFile()).arrayBuffer());
    access = await file.createSyncAccessHandle();
    let offset = 0;
    while (true) {
      const {done,value,error,name} = await pull();
      if (error) throw new DOMException(error,name);
      if (done) break;
      offset = write(access,value,offset);
    }
    access.truncate(offset);
    access.flush();
  } catch (error) {
    if (access && previous) {
      try {
        // Release any newly allocated space before restoring the previous bytes.
        access.truncate(previous.byteLength);
        write(access,previous,0);
        access.flush();
      } catch {}
    }
    outcome = {error:error.message,name:error.name};
  } finally {
    try { await access?.close(); }
    catch (error) { outcome = {error:error.message,name:error.name}; }
    port.postMessage(outcome);
    port.close();
  }
};
