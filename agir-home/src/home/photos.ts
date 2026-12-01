import sov from '../assets/rum/sov.jpg';
import kok from '../assets/rum/kok.jpg';
import bad from '../assets/rum/bad.jpg';
import entre from '../assets/rum/entre.jpg';
import altan from '../assets/rum/altan.jpg';

/** Foto per rum. Rum utan foto (t.ex. tillagda) får en mörk platta. */
export const ROOM_PHOTO: Record<string, string> = { sov, kok, bad, entre, altan };

/** Rummets foto: kundens eget om det finns, annars Agirs. */
export const roomPhoto = (photos: Record<string, string>, id: string): string | undefined => photos[id] ?? ROOM_PHOTO[id];

/** Krymper ett foto från kameran till 900 px bredd och JPEG, så att det får plats i telefonen. */
export function shrinkPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = Math.min(900, img.naturalWidth), h = Math.round((img.naturalHeight / img.naturalWidth) * w);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d')!.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bilden gick inte att läsa')); };
    img.src = url;
  });
}
