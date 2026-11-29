import {frameMailbox} from './frame-mailbox.mjs';

export function createPresenter(canvas, onVsync) {
  const context = canvas.getContext('2d', {alpha:false});
  let mailbox, image;
  function present() {
    if (mailbox?.readInto(image.data)) {
      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.style.setProperty('--ratio', String(image.width/image.height));
      }
      context.putImageData(image, 0, 0);
    }
    onVsync();
    requestAnimationFrame(present);
  }
  requestAnimationFrame(present);
  return ({w, h, buffer}) => {
    image = new ImageData(w, h);
    mailbox = frameMailbox(buffer);
  };
}
