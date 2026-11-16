/**
 * AI/OCR adapter boundary (constitution P6). Used by receipt scanning in
 * Phase 8 only. Provider choice is deferred (product decision: skip AI API
 * for now — see docs/DECISIONS.md / task T8.5). No implementation in Phase 0.
 */
export interface ReceiptScanResult {
  rawText: string;
  provider: string;
}

export interface AiReceiptAdapter {
  scanReceipt(image: Buffer, contentType: string): Promise<ReceiptScanResult>;
}
