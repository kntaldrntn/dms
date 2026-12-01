import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import * as pdfjsLib from 'pdfjs-dist';
import Tesseract from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

export type IntakeScan = { text: string; barcode: string | null };

// Signatures usually sit on page 2 or the last page, and page 1 is often an attached referral slip,
// so page 1 alone misses the sender. Three pages keep OCR time and AI tokens bounded.
const pagesToRead = (pageCount: number) => [...new Set([1, 2, pageCount])].filter((page) => page <= pageCount);

// Tracking stickers: one or two letters then digits, 10 characters (C003196677, and the old DTS's PR00048132).
const BARCODE_PATTERN = /^(?=[A-Z0-9]{10}$)[A-Z]{1,2}[0-9]{8,9}$/;
// A word that may be the sticker's printed number; OCR often reads its zeros as O, Q or D.
const STICKER_DIGITS = /[0-9OQD]{8,}/i;

/** Read the tracking sticker exactly; OCR often misreads it (e.g. "CoR3192314"). */
function decodeBarcode(canvas: HTMLCanvasElement): string | null {
    const hints = new Map<DecodeHintType, unknown>([
        [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39]],
        [DecodeHintType.TRY_HARDER, true],
    ]);
    try {
        const text = new BrowserMultiFormatReader(hints).decodeFromCanvas(canvas).getText().trim().toUpperCase();

        return BARCODE_PATTERN.test(text) ? text : null;
    } catch {
        // No readable bars (clipped, or too blurred in a 200 dpi scan): the printed number is read next.
        return null;
    }
}

type StickerCandidate = { page: HTMLCanvasElement; box: Tesseract.Bbox };

// Black-and-white levels for the re-reads (null = as scanned). On a 200 dpi scan, page OCR and small crops
// misread the bold 6 as 8; 3x enlarged crops read it right at every level.
const REREAD_THRESHOLDS = [null, 110, 150, 190];
const REREAD_SCALE = 3;
const VOTES_NEEDED = 3;

/** Words that may be the sticker's printed number (page OCR often drops its leading letter: "003196677"). */
function stickerCandidates(page: HTMLCanvasElement, words: Tesseract.Word[]): StickerCandidate[] {
    return words
        .filter((word) => STICKER_DIGITS.test(word.text))
        .slice(0, 3)
        .map((word) => ({ page, box: word.bbox }));
}

/** The word's area, widened to the left for the dropped letter, enlarged and optionally turned black-and-white. */
function stickerCrop({ page, box }: StickerCandidate, threshold: number | null): HTMLCanvasElement {
    const width = box.x1 - box.x0;
    const height = box.y1 - box.y0;
    const left = Math.max(0, box.x0 - width * 0.35);
    const top = Math.max(0, box.y0 - height * 0.3);
    const cropWidth = Math.min(page.width - left, width * 1.45);
    const cropHeight = Math.min(page.height - top, height * 1.6);
    const crop = document.createElement('canvas');
    crop.width = Math.round(cropWidth * REREAD_SCALE);
    crop.height = Math.round(cropHeight * REREAD_SCALE);
    const context = crop.getContext('2d') as CanvasRenderingContext2D;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, crop.width, crop.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(page, left, top, cropWidth, cropHeight, 0, 0, crop.width, crop.height);
    if (threshold !== null) {
        const image = context.getImageData(0, 0, crop.width, crop.height);
        for (let i = 0; i < image.data.length; i += 4) {
            const brightness = image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114;
            image.data[i] = image.data[i + 1] = image.data[i + 2] = brightness < threshold ? 0 : 255;
        }
        context.putImageData(image, 0, 0);
    }

    return crop;
}

/**
 * Re-read each candidate as one line of capital letters and digits, once per black-and-white level, and keep the
 * number only when at least 3 of the 4 readings agree. A doubtful sticker leaves the barcode for Records to type
 * rather than filling in a wrong one. Runs after the page OCR because it changes the worker's settings.
 */
async function readStickerNumber(worker: Tesseract.Worker, candidates: StickerCandidate[]): Promise<string | null> {
    if (candidates.length === 0) return null;
    await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: Tesseract.PSM.SINGLE_LINE,
    });
    for (const candidate of candidates) {
        const votes = new Map<string, number>();
        for (const threshold of REREAD_THRESHOLDS) {
            const { data } = await worker.recognize(stickerCrop(candidate, threshold));
            const reading = data.text.replace(/\s+/g, '').toUpperCase();
            if (BARCODE_PATTERN.test(reading)) votes.set(reading, (votes.get(reading) ?? 0) + 1);
        }
        const [best, count] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
        if (best && count >= VOTES_NEEDED) return best;
    }

    return null;
}

async function renderPdfPage(pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number): Promise<HTMLCanvasElement> {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d') as CanvasRenderingContext2D, viewport }).promise;

    return canvas;
}

async function imageCanvas(file: File): Promise<HTMLCanvasElement> {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();

    return canvas;
}

const wordsOf = (data: Tesseract.Page) =>
    (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words)));

/**
 * OCR a scanned PDF or image in the browser and find its tracking barcode: the bars when they decode, else the
 * sticker's printed number. Nothing here is sent to the AI, so reading the barcode costs no tokens.
 */
export async function scanIntakeFile(file: File): Promise<IntakeScan> {
    const worker = await Tesseract.createWorker('eng');
    try {
        const canvases =
            file.type === 'application/pdf'
                ? await (async () => {
                      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
                      const pages: Array<[number, HTMLCanvasElement]> = [];
                      for (const pageNumber of pagesToRead(pdf.numPages)) pages.push([pageNumber, await renderPdfPage(pdf, pageNumber)]);
                      return pages;
                  })()
                : [[1, await imageCanvas(file)] as [number, HTMLCanvasElement]];

        const pages: string[] = [];
        const candidates: StickerCandidate[] = [];
        let barcode: string | null = null;
        for (const [pageNumber, canvas] of canvases) {
            barcode ??= decodeBarcode(canvas);
            const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
            pages.push(file.type === 'application/pdf' ? `--- Page ${pageNumber} ---\n${data.text}` : data.text);
            if (!barcode) candidates.push(...stickerCandidates(canvas, wordsOf(data)));
        }

        return { text: pages.join('\n'), barcode: barcode ?? (await readStickerNumber(worker, candidates)) };
    } finally {
        await worker.terminate();
    }
}
