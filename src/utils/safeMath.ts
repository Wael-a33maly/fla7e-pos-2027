/**
 * Safe, zero-eval recursive-descent arithmetic evaluator supporting +, -, *, /, unary signs, and parentheses.
 * Returns null for invalid expressions, division by zero, or non-finite results.
 */
export function evaluateSafeArithmetic(raw: string): number | null {
  const input = String(raw || '').replace(/\s+/g, '');
  if (!input || !/^[0-9+\-*/().]+$/.test(input)) return null;

  let pos = 0;

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < input.length && (input[pos] === '+' || input[pos] === '-')) {
      const op = input[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < input.length && (input[pos] === '*' || input[pos] === '/')) {
      const op = input[pos++];
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parseFactor = (): number | null => {
    if (pos >= input.length) return null;
    if (input[pos] === '+') {
      pos += 1;
      return parseFactor();
    }
    if (input[pos] === '-') {
      pos += 1;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (input[pos] === '(') {
      pos += 1;
      const val = parseExpression();
      if (val === null || input[pos] !== ')') return null;
      pos += 1;
      return val;
    }
    const start = pos;
    let dots = 0;
    while (pos < input.length && ((input[pos] >= '0' && input[pos] <= '9') || input[pos] === '.')) {
      if (input[pos] === '.') dots += 1;
      if (dots > 1) return null;
      pos += 1;
    }
    if (pos === start) return null;
    const num = Number(input.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpression();
  if (result === null || pos !== input.length || !Number.isFinite(result)) return null;
  return Number(result.toFixed(6));
}

/**
 * Generates a collision-free sequential invoice number per branch prefix based on existing invoices.
 */
export function getNextSequentialInvoiceNumber(
  branchPrefix: string,
  existingInvoiceNumbers: string[],
  isOfflineDual = false
): string {
  const mode = isOfflineDual ? 'OFF' : 'INV';
  const cleanPrefix = (branchPrefix || 'BR').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'BR';
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${mode}-${escaped}-(\\d+)$`);
  let maxSeq = 1000;
  for (const num of existingInvoiceNumbers) {
    const match = pattern.exec(String(num || ''));
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return `${mode}-${cleanPrefix}-${maxSeq + 1}`;
}

/**
 * Computes percentage change between current and previous metric value safely.
 * Returns null when previous is 0 and current is 0.
 */
export function computeTrendPercent(current: number, previous: number): number | null {
  if (Math.abs(previous) < 0.0001) {
    if (Math.abs(current) < 0.0001) return null;
    return current > 0 ? 100 : -100;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}
