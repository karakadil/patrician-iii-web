let writer;

export async function writeOpfs(file, source, preserve = false) {
  if (typeof file.createWritable === 'function') {
    await source.pipeTo(await file.createWritable());
    return;
  }

  // Safari can reopen an OPFS file by path even when it cannot clone the handle.
  const root = await navigator.storage.getDirectory();
  const path = await root.resolve(file);
  if (!path?.length) throw new Error('Не удалось найти файл в хранилище браузера.');
  const worker = writer ??= new Worker(new URL('./opfs-write-worker.js',import.meta.url), {type:'module'});
  const {port1,port2} = new MessageChannel();
  const reader = source.getReader();
  try {
    await new Promise((resolve,reject) => {
      const failed = event => {
        writer = undefined;
        worker.terminate();
        reject(new Error(event.message || 'Ошибка записи файлов в браузере.'));
      };
      const finish = outcome => {
        worker.removeEventListener('error',failed);
        if (outcome.error) reject(new DOMException(outcome.error,outcome.name));
        else resolve();
      };
      worker.addEventListener('error',failed,{once:true});
      port1.onmessage = async ({data}) => {
        if (!data.pull) {
          finish(data);
          return;
        }
        try {
          const {done,value} = await reader.read();
          port1.postMessage({done,value});
        } catch (error) {
          port1.postMessage({error:error.message,name:error.name});
        }
      };
      try {
        worker.postMessage({path,port:port2,preserve},[port2]);
      } catch (error) {
        finish({error:error.message,name:error.name});
      }
    });
  } catch (error) {
    await reader.cancel().catch(()=>{});
    throw error;
  } finally {
    reader.releaseLock();
    port1.close();
  }
}
