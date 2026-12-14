/** One picture shown big over everything (click anywhere to close). */
export const lightbox = $state<{ src: string | null; caption: string }>({ src: null, caption: "" });
export function showImage(src: string, caption = "") { lightbox.src = src; lightbox.caption = caption; }
