// Browser-side helper injected into the page by the OCR E2E test.
// Generates a receipt-like PNG data URL (no network, no image files).
function createCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 800;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';

  const lines = [
    'BEST BUY',
    '123 Main St',
    '',
    'Date: 2026-11-05',
    '',
    'USB-C Cable    12.99',
    'Mouse          24.50',
    'Stand          35.00',
    '',
    'SUBTOTAL       72.49',
    'TAX             5.80',
    'TOTAL          78.29',
  ];

  ctx.font = 'bold 34px monospace';
  let y = 60;
  for (const line of lines) {
    ctx.fillText(line, 40, y);
    y += 52;
  }

  return canvas.toDataURL('image/png');
}
window.createCanvas = createCanvas;
