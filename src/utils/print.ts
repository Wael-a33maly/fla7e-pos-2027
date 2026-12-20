/**
 * Unified print helper that temporarily updates document.title
 * (for clean PDF save filenames) and restores it cleanly after printing.
 */
export function printDocument(title?: string): void {
  if (typeof window === 'undefined') return;
  const originalTitle = document.title;
  if (title && title.trim()) {
    document.title = title.trim();
  }
  const restore = () => {
    document.title = originalTitle;
    window.removeEventListener('afterprint', restore);
  };
  window.addEventListener('afterprint', restore);
  window.print();
  // Fallback restore in browsers that do not reliably fire afterprint
  window.setTimeout(restore, 1500);
}
