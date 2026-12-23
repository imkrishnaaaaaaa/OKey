import jsQR from 'jsqr';

/**
 * Read a QR code from a picture, on the device.
 * Tries a few sizes: a big photo of a screen reads better when it is made smaller.
 * @param {Blob} blob
 * @returns {Promise<string|null>}
 */
export async function readQr(blob) {
  const picture = await createImageBitmap(blob);
  const longest = Math.max(picture.width, picture.height);
  try {
    for (const size of [1000, 500, 1800]) {
      const scale = Math.min(1, size / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const draw = canvas.getContext('2d', { willReadFrequently: true });
      // A see-through background would count as black and hide the code.
      draw.fillStyle = '#fff';
      draw.fillRect(0, 0, canvas.width, canvas.height);
      draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const { data, width, height } = draw.getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(data, width, height);
      if (hit?.data) return hit.data;
    }
    return null;
  } finally { picture.close(); }
}
