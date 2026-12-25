/** Type declaration for the build-owned PDF.js worker source. */
declare module 'pdfjs-dist/build/pdf.worker.min.mjs?raw' {
  const source: string
  export default source
}

/** Type declaration for the Web shell's standard-library polyfills embedded in the PDF worker. */
declare module '*apps/web/public/polyfills.js?raw' {
  const source: string
  export default source
}
