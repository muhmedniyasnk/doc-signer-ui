let rendererPromise = null;
const documentCache = new WeakMap();

const loadRenderer = async () => {
    if (!rendererPromise) {
        rendererPromise = Promise.all([
            import('pdfjs-dist'),
            import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ]);
    }
    const [pdfjs, workerModule] = await rendererPromise;
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    return pdfjs;
};

export async function renderPdfPages(file) {
    if (!(file instanceof Blob)) throw new Error('No PDF file supplied.');
    const cached = documentCache.get(file);
    if (cached) return cached;

    const pdfjs = await loadRenderer();
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data }).promise;
    const pages = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { alpha: false });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        await page.render({
            canvasContext: context,
            viewport,
            background: 'rgba(255,255,255,1)',
        }).promise;

        pages.push({
            canvas,
            imageUrl: canvas.toDataURL('image/png'),
            pageSize: { width: viewport.width, height: viewport.height },
        });
    }

    const result = { pages, pageCount: pages.length };
    documentCache.set(file, result);
    return result;
}
