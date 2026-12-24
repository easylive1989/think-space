import { canvasImage, coverCanvas } from "./cover-image";
import { openEpub, type EPUB } from "./epub-book";
import { contributorNames, coverSize, languageText } from "./epub-meta";
import { UnreadableEbook, type EbookFacts } from "./upload";

/** the book's own cover picture, drawn small enough for the shelf; undefined when it cannot be drawn */
async function drawCover(image: Blob): Promise<Blob | undefined> {
  const url = URL.createObjectURL(image);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = coverSize(img.naturalWidth, img.naturalHeight);
    const drawn = size && coverCanvas(size.width, size.height);
    if (!drawn) return undefined;
    drawn.context.drawImage(img, 0, 0, drawn.canvas.width, drawn.canvas.height);
    return await canvasImage(drawn.canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** an EPUB's title, authors and cover, as the book gives them */
export async function readEpubFacts(file: Blob): Promise<EbookFacts> {
  let book: EPUB;
  try {
    book = await openEpub(file);
  } catch {
    throw new UnreadableEbook("epub");
  }
  try {
    const title = languageText(book.metadata?.title);
    const author = contributorNames(book.metadata?.author as Parameters<typeof contributorNames>[0]);
    const image = await book.getCover().catch(() => null);
    const cover = image ? await drawCover(image).catch(() => undefined) : undefined;
    return { ...(title ? { title } : {}), ...(author ? { author } : {}), ...(cover ? { cover } : {}) };
  } finally {
    book.destroy();
  }
}
