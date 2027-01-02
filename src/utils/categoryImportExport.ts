import type { Category } from '../types/pos';
import { exportPlainCsv, exportStyledExcelWorkbook } from './excelExport';

export interface RawCategoryImportRow {
  rowNumber: number;
  rawId: string;
  name: string;
  rawParentId: string;
  rawParentName: string;
  sortOrder: number | null;
}

export type CategoryImportStatus = 'create' | 'update' | 'error';

export interface ValidatedCategoryImportRow {
  rowNumber: number;
  resolvedId: string;
  name: string;
  parentRefLabel: string;
  resolvedParentId: string | null;
  sortOrder: number;
  status: CategoryImportStatus;
  error?: string;
}

export interface CategoryImportPlan {
  rows: ValidatedCategoryImportRow[];
  validCount: number;
  createCount: number;
  updateCount: number;
  errorCount: number;
}

const normalizeText = (v: unknown): string => String(v ?? '').trim();
const normalizeKey = (v: string): string => v.trim().toLowerCase().replace(/\s+/g, ' ');

const ROOT_LABELS = new Set(['', '-', '—', 'رئيسية', 'رئيسي', 'root', 'none', 'null', 'بدون']);

function pickField(row: Record<string, unknown>, aliases: string[]): string {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const target = normalizeKey(alias);
    const match = entries.find(([k]) => normalizeKey(k) === target);
    if (match && normalizeText(match[1]) !== '') {
      return normalizeText(match[1]);
    }
  }
  return '';
}

export function parseRawCategoryRows(rows: Record<string, unknown>[]): RawCategoryImportRow[] {
  return rows
    .map((r, idx) => {
      const rawId = pickField(r, ['المعرف', 'id', 'code', 'category_id', 'معرف الفئة']);
      const name = pickField(r, ['اسم الفئة', 'الاسم', 'name', 'category_name', 'الفئة']);
      const rawParentId = pickField(r, ['معرف الفئة الأب', 'معرف الأب', 'parent_id', 'parentId', 'parent id']);
      const rawParentName = pickField(r, ['الفئة الأب', 'الأب', 'parent_name', 'parentName', 'parent', 'تتبع لـ']);
      const rawOrder = pickField(r, ['الترتيب', 'sort_order', 'sortOrder', 'order']);
      const parsedOrder = rawOrder !== '' && Number.isFinite(Number(rawOrder)) ? Math.max(0, Math.round(Number(rawOrder))) : null;
      return {
        rowNumber: idx + 2,
        rawId,
        name,
        rawParentId,
        rawParentName,
        sortOrder: parsedOrder,
      };
    })
    .filter((r) => r.name || r.rawId || r.rawParentId || r.rawParentName);
}

/**
 * Validates and builds a hierarchy-safe import plan for categories.
 * Detects:
 *  - Missing category names
 *  - Missing/unknown parent categories
 *  - Duplicate IDs or names within the file
 *  - Self-parenting (A -> A)
 *  - Multi-step parent cycles (A -> B -> A, etc.) across BOTH existing and imported categories
 */
export function buildCategoryImportPlan(
  rawRows: RawCategoryImportRow[],
  existingCategories: Category[],
  tenantId: string
): CategoryImportPlan {
  const existingById = new Map<string, Category>();
  const existingByName = new Map<string, Category>();
  existingCategories.forEach((c) => {
    existingById.set(c.id.toLowerCase(), c);
    existingByName.set(normalizeKey(c.name), c);
  });

  // Pass 1: assign stable IDs & collect incoming name/id maps so children can reference parents in the same file
  const provisional = rawRows.map((row, idx) => {
    const existingMatch =
      (row.rawId && existingById.get(row.rawId.toLowerCase())) ||
      (row.name && existingByName.get(normalizeKey(row.name))) ||
      undefined;
    const resolvedId = existingMatch
      ? existingMatch.id
      : row.rawId || `cat_imp_${Date.now().toString(36)}_${idx}`;
    const isUpdate = Boolean(existingMatch);
    return { row, existingMatch, resolvedId, isUpdate };
  });

  const incomingById = new Map<string, string>(); // lowerId -> resolvedId
  const incomingByName = new Map<string, string>(); // lowerName -> resolvedId
  const duplicateIdSet = new Set<string>();
  const duplicateNameSet = new Set<string>();

  provisional.forEach((item) => {
    if (!item.row.name) return;
    const idKey = item.resolvedId.toLowerCase();
    const nameKey = normalizeKey(item.row.name);
    if (incomingById.has(idKey)) duplicateIdSet.add(idKey);
    else incomingById.set(idKey, item.resolvedId);
    if (incomingByName.has(nameKey)) duplicateNameSet.add(nameKey);
    else incomingByName.set(nameKey, item.resolvedId);
  });

  // Pass 2: resolve parent links
  const draftValidated: ValidatedCategoryImportRow[] = provisional.map((item, idx) => {
    const { row, existingMatch, resolvedId, isUpdate } = item;
    if (!row.name) {
      return {
        rowNumber: row.rowNumber,
        resolvedId,
        name: '(فارغ)',
        parentRefLabel: '—',
        resolvedParentId: null,
        sortOrder: row.sortOrder ?? existingCategories.length + idx + 1,
        status: 'error',
        error: 'اسم الفئة مطلوب.',
      };
    }

    if (duplicateIdSet.has(resolvedId.toLowerCase())) {
      return {
        rowNumber: row.rowNumber,
        resolvedId,
        name: row.name,
        parentRefLabel: row.rawParentName || row.rawParentId || 'رئيسية',
        resolvedParentId: null,
        sortOrder: row.sortOrder ?? existingMatch?.sortOrder ?? existingCategories.length + idx + 1,
        status: 'error',
        error: `المعرّف "${resolvedId}" مكرر داخل الملف.`,
      };
    }

    if (duplicateNameSet.has(normalizeKey(row.name))) {
      return {
        rowNumber: row.rowNumber,
        resolvedId,
        name: row.name,
        parentRefLabel: row.rawParentName || row.rawParentId || 'رئيسية',
        resolvedParentId: null,
        sortOrder: row.sortOrder ?? existingMatch?.sortOrder ?? existingCategories.length + idx + 1,
        status: 'error',
        error: `اسم الفئة "${row.name}" مكرر داخل الملف.`,
      };
    }

    const parentIdToken = row.rawParentId.trim();
    const parentNameToken = row.rawParentName.trim();
    const hasParentSpec =
      (parentIdToken && !ROOT_LABELS.has(parentIdToken.toLowerCase())) ||
      (parentNameToken && !ROOT_LABELS.has(parentNameToken.toLowerCase()));

    let resolvedParentId: string | null = null;
    let parentRefLabel = 'رئيسية';

    if (hasParentSpec) {
      if (parentIdToken && !ROOT_LABELS.has(parentIdToken.toLowerCase())) {
        parentRefLabel = parentIdToken;
        resolvedParentId =
          incomingById.get(parentIdToken.toLowerCase()) ||
          existingById.get(parentIdToken.toLowerCase())?.id ||
          null;
      }
      if (!resolvedParentId && parentNameToken && !ROOT_LABELS.has(parentNameToken.toLowerCase())) {
        parentRefLabel = parentNameToken;
        resolvedParentId =
          incomingByName.get(normalizeKey(parentNameToken)) ||
          existingByName.get(normalizeKey(parentNameToken))?.id ||
          null;
      }
      if (!resolvedParentId) {
        return {
          rowNumber: row.rowNumber,
          resolvedId,
          name: row.name,
          parentRefLabel,
          resolvedParentId: null,
          sortOrder: row.sortOrder ?? existingMatch?.sortOrder ?? existingCategories.length + idx + 1,
          status: 'error',
          error: `الفئة الأب "${parentRefLabel}" غير موجودة في النظام أو في الملف.`,
        };
      }
      if (resolvedParentId === resolvedId) {
        return {
          rowNumber: row.rowNumber,
          resolvedId,
          name: row.name,
          parentRefLabel,
          resolvedParentId,
          sortOrder: row.sortOrder ?? existingMatch?.sortOrder ?? existingCategories.length + idx + 1,
          status: 'error',
          error: 'لا يمكن جعل الفئة تابعة لنفسها (حلقة ذاتية).',
        };
      }
    }

    return {
      rowNumber: row.rowNumber,
      resolvedId,
      name: row.name,
      parentRefLabel,
      resolvedParentId,
      sortOrder: row.sortOrder ?? existingMatch?.sortOrder ?? existingCategories.length + idx + 1,
      status: isUpdate ? 'update' : 'create',
    };
  });

  // Pass 3: full graph cycle detection (A -> B -> A, etc.) combining existing + valid incoming rows
  const effectiveParentMap = new Map<string, string | null>();
  existingCategories.forEach((c) => {
    if (c.tenantId === tenantId) {
      effectiveParentMap.set(c.id, c.parentId || null);
    }
  });
  draftValidated.forEach((r) => {
    if (r.status !== 'error') {
      effectiveParentMap.set(r.resolvedId, r.resolvedParentId);
    }
  });

  const hasCycle = (startId: string): boolean => {
    const visited = new Set<string>();
    let curr: string | null = startId;
    while (curr) {
      if (visited.has(curr)) return true;
      visited.add(curr);
      curr = effectiveParentMap.get(curr) ?? null;
    }
    return false;
  };

  const finalRows = draftValidated.map((r) => {
    if (r.status === 'error') return r;
    if (hasCycle(r.resolvedId)) {
      return {
        ...r,
        status: 'error' as const,
        error: 'تم اكتشاف حلقة دائرية في شجرة الفئات (مثال: A ← B ← A).',
      };
    }
    return r;
  });

  const createCount = finalRows.filter((r) => r.status === 'create').length;
  const updateCount = finalRows.filter((r) => r.status === 'update').length;
  const errorCount = finalRows.filter((r) => r.status === 'error').length;

  return {
    rows: finalRows,
    validCount: createCount + updateCount,
    createCount,
    updateCount,
    errorCount,
  };
}

/** Sorts valid rows topologically so parent categories are saved before child categories. */
export function sortCategoriesParentsFirst(
  rows: ValidatedCategoryImportRow[]
): ValidatedCategoryImportRow[] {
  const valid = rows.filter((r) => r.status !== 'error');
  const byId = new Map(valid.map((r) => [r.resolvedId, r]));
  const result: ValidatedCategoryImportRow[] = [];
  const emitted = new Set<string>();

  const visit = (row: ValidatedCategoryImportRow, stack = new Set<string>()) => {
    if (emitted.has(row.resolvedId) || stack.has(row.resolvedId)) return;
    stack.add(row.resolvedId);
    if (row.resolvedParentId && byId.has(row.resolvedParentId)) {
      visit(byId.get(row.resolvedParentId)!, stack);
    }
    emitted.add(row.resolvedId);
    result.push(row);
  };

  valid.forEach((r) => visit(r));
  return result;
}

export async function exportCategoriesExcel(
  categories: Category[],
  productCounts: Map<string, number>,
  tenantSlug: string
): Promise<void> {
  const parentNameMap = new Map(categories.map((c) => [c.id, c.name]));
  await exportStyledExcelWorkbook({
    filename: `categories-${tenantSlug}.xlsx`,
    title: 'شجرة فئات المنتجات (رئيسية + فرعية)',
    sheets: [
      {
        name: 'الفئات',
        title: 'قائمة فئات المنتجات والتصنيفات الهرمية',
        headers: ['المعرف', 'اسم الفئة', 'معرف الفئة الأب', 'الفئة الأب', 'الترتيب', 'عدد المنتجات'],
        rows: categories.map((c) => [
          c.id,
          c.name,
          c.parentId || '',
          c.parentId ? parentNameMap.get(c.parentId) || '' : 'رئيسية',
          c.sortOrder,
          productCounts.get(c.id) || 0,
        ]),
        skipSumColumns: [0, 2, 4],
      },
    ],
  });
}

export async function exportCategoriesTemplateExcel(tenantSlug: string): Promise<void> {
  await exportStyledExcelWorkbook({
    filename: `categories-template-${tenantSlug}.xlsx`,
    title: 'نموذج استيراد فئات المنتجات',
    sheets: [
      {
        name: 'نموذج الفئات',
        title: 'نموذج استيراد الفئات (رئيسية + فرعية)',
        subtitle: 'اترك معرف الفئة الأب والفئة الأب فارغاً أو "رئيسية" لإنشاء فئة رئيسية، أو اكتب اسم/معرف الفئة الأب لإنشاء فئة فرعية.',
        headers: ['المعرف', 'اسم الفئة', 'معرف الفئة الأب', 'الفئة الأب', 'الترتيب'],
        rows: [
          ['', 'المشروبات', '', 'رئيسية', 1],
          ['', 'مشروبات باردة', '', 'المشروبات', 2],
          ['', 'عصائر طبيعية', '', 'مشروبات باردة', 3],
        ],
        skipSumColumns: [0, 2, 4],
      },
    ],
  });
}

export function exportCategoriesCsv(
  categories: Category[],
  productCounts: Map<string, number>,
  tenantSlug: string
): void {
  const parentNameMap = new Map(categories.map((c) => [c.id, c.name]));
  exportPlainCsv(
    `categories-${tenantSlug}.csv`,
    ['المعرف', 'اسم الفئة', 'معرف الفئة الأب', 'الفئة الأب', 'الترتيب', 'عدد المنتجات'],
    categories.map((c) => [
      c.id,
      c.name,
      c.parentId || '',
      c.parentId ? parentNameMap.get(c.parentId) || '' : 'رئيسية',
      c.sortOrder,
      productCounts.get(c.id) || 0,
    ])
  );
}
