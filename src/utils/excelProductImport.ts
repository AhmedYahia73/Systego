import ExcelJS from "exceljs";
import zlib from "zlib";
import { generateEAN13Barcode } from "./barcode";
import { ProductModel } from "../models/schema/admin/products";
import {
  ProductPriceModel,
  ProductPriceOptionModel,
} from "../models/schema/admin/product_price";
import { Product_WarehouseModel } from "../models/schema/admin/Product_Warehouse";
import { CategoryModel } from "../models/schema/admin/category";
import { BrandModel } from "../models/schema/admin/brand";
import { UnitModel } from "../models/schema/admin/units";
import { TaxesModel } from "../models/schema/admin/Taxes";
import { DiscountModel } from "../models/schema/admin/Discount";
import { WarehouseModel } from "../models/schema/admin/Warehouse";
import { VariationModel, OptionModel } from "../models/schema/admin/Variation";

export interface ImportErrorItem {
  sheet: "Products" | "Variations" | "Workbook";
  row: number;
  field?: string;
  product?: string;
  message: string;
}

export interface ImportSkippedItem {
  sheet: "Products" | "Variations";
  row: number;
  product: string;
  reason: string;
}

export interface ImportResult {
  mode: "validate" | "commit";
  valid: boolean;
  total_products: number;
  total_variations: number;
  created_count: number;
  skipped_count: number;
  error_count: number;
  created_categories: string[];
  created: { name: string; ar_name: string; code?: string; variations: number }[];
  skipped: ImportSkippedItem[];
  errors: ImportErrorItem[];
}

interface ParsedProductRow {
  rowNumber: number;
  name: string;
  ar_name: string;
  ar_description: string;
  description: string;
  category: string;
  brand: string;
  code: string;
  price?: number;
  cost?: number;
  whole_price?: number;
  product_unit: string;
  sale_unit: string;
  purchase_unit: string;
  taxes: string;
  discount: string;
  warehouse: string;
  low_stock: number;
  start_quantaty: number;
  minimum_quantity_sale: number;
  exp_ability: boolean;
  product_has_imei: boolean;
  different_price: boolean;
  free_shipping: boolean;
  show_quantity?: boolean;
  maximum_to_show?: number;
  is_featured: boolean;
  Is_Online: boolean;
  image: string;
  gallery_product: string;
}

interface ParsedVariationRow {
  rowNumber: number;
  product: string;
  code: string;
  price?: number;
  cost: number;
  start_quantity: number;
  options: string;
  gallery: string;
}

const MAX_ROWS_PER_SHEET = 500;
const REQUIRED_HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFC55A11" },
};
const OPTIONAL_HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF1F4E78" },
};
const HEADER_FONT: Partial<ExcelJS.Font> = {
  bold: true,
  color: { argb: "FFFFFFFF" },
  size: 11,
};

/**
 * Normalize English & Arabic text for case-insensitive, diacritic-insensitive,
 * and hamza/ya/ta-marbuta-insensitive matching.
 */
export function normalizeSearchText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // Arabic tashkeel & tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/**
 * Find a single record by name using exact normalized match first,
 * then LIKE "%query%" substring match across all candidate names (name, ar_name, code).
 */
export function findByNameLike<T>(
  items: T[],
  query: string,
  entityLabel: string,
  getNames: (item: T) => Array<string | undefined | null>
): { match?: T; error?: string; notFound?: boolean } {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) {
    return { error: `${entityLabel} name is empty` };
  }

  const normalizedItems = items.map((item) => ({
    item,
    names: getNames(item)
      .filter((n): n is string => Boolean(n && String(n).trim()))
      .map((n) => ({ raw: String(n).trim(), norm: normalizeSearchText(n) })),
  }));

  // 1. Exact normalized match
  const exactMatches = normalizedItems.filter((entry) =>
    entry.names.some((n) => n.norm === normQuery)
  );
  if (exactMatches.length === 1) {
    return { match: exactMatches[0].item };
  }
  if (exactMatches.length > 1) {
    const labels = exactMatches
      .map((m) => m.names[0]?.raw)
      .filter(Boolean)
      .slice(0, 5)
      .join(", ");
    return {
      error: `${entityLabel} "${query}" matched multiple records (${labels}). Please be more specific.`,
    };
  }

  // 2. Substring match (LIKE '%query%')
  const likeMatches = normalizedItems.filter((entry) =>
    entry.names.some((n) => n.norm.includes(normQuery))
  );
  if (likeMatches.length === 1) {
    return { match: likeMatches[0].item };
  }
  if (likeMatches.length > 1) {
    const labels = likeMatches
      .map((m) => m.names[0]?.raw)
      .filter(Boolean)
      .slice(0, 5)
      .join(", ");
    return {
      error: `${entityLabel} "${query}" is ambiguous (LIKE "%${query}%" matched: ${labels}). Please be more specific.`,
    };
  }

  return { error: `${entityLabel} "${query}" not found`, notFound: true };
}

function getCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return "";
  if (typeof val === "object") {
    if ("text" in val && typeof val.text === "string") return val.text.trim();
    if ("richText" in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join("").trim();
    }
    if ("result" in val && val.result !== undefined) {
      return String(val.result).trim();
    }
  }
  return String(val).trim();
}

function parseOptionalNumber(raw: string): number | undefined {
  if (!raw) return undefined;
  const num = Number(raw.replace(/,/g, ""));
  return Number.isFinite(num) ? num : NaN;
}

function parseBooleanCell(raw: string, defaultValue: boolean): { value: boolean; valid: boolean } {
  if (!raw) return { value: defaultValue, valid: true };
  const norm = normalizeSearchText(raw);
  if (["yes", "true", "1", "y", "نعم"].includes(norm)) {
    return { value: true, valid: true };
  }
  if (["no", "false", "0", "n", "لا"].includes(norm)) {
    return { value: false, valid: true };
  }
  return { value: defaultValue, valid: false };
}

function isValidImageUrl(url: string): boolean {
  if (!url) return true;
  return /^https?:\/\/.+/i.test(url) || url.startsWith("/uploads/");
}

function buildColumnIndexMap(worksheet: ExcelJS.Worksheet): Record<string, number> {
  const map: Record<string, number> = {};
  worksheet.getRow(1).eachCell((cell, colNumber) => {
    const header = normalizeSearchText(getCellText(cell));
    if (header) {
      map[header] = colNumber;
    }
  });
  return map;
}

function findColumnNumber(
  headerMap: Record<string, number>,
  aliases: string[]
): number {
  for (const alias of aliases) {
    const col = headerMap[normalizeSearchText(alias)];
    if (col) return col;
  }
  return -1;
}

function getRowCellText(row: ExcelJS.Row, colNumber: number): string {
  if (colNumber <= 0) return "";
  return getCellText(row.getCell(colNumber));
}

function isRowEmpty(row: ExcelJS.Row, maxCol: number): boolean {
  for (let c = 1; c <= maxCol; c++) {
    if (getCellText(row.getCell(c)) !== "") return false;
  }
  return true;
}

const ZIP_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function zipCrc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = ZIP_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Strips drawing/image/richData entries and worksheet drawing references from an .xlsx ZIP buffer
 * so ExcelJS does not crash with "Cannot read properties of undefined (reading 'anchors')".
 */
function stripDrawingsFromXlsx(zipBuf: Buffer): Buffer {
  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return zipBuf;

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  const keptEntries: Array<{ name: string; data: Buffer }> = [];

  for (let idx = 0; idx < totalEntries; idx++) {
    if (zipBuf.readUInt32LE(cdOffset) !== 0x02014b50) break;

    const method = zipBuf.readUInt16LE(cdOffset + 10);
    const compSize = zipBuf.readUInt32LE(cdOffset + 20);
    const nameLen = zipBuf.readUInt16LE(cdOffset + 28);
    const extraLen = zipBuf.readUInt16LE(cdOffset + 30);
    const commentLen = zipBuf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cdOffset + 42);

    const name = zipBuf.toString("utf8", cdOffset + 46, cdOffset + 46 + nameLen);
    cdOffset += 46 + nameLen + extraLen + commentLen;

    // Skip drawing, media, and richData parts
    if (
      name.startsWith("xl/drawings/") ||
      name.startsWith("xl/media/") ||
      name.startsWith("xl/richData/")
    ) {
      continue;
    }

    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawCompressed = zipBuf.subarray(dataStart, dataStart + compSize);

    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(rawCompressed);
    } else if (method === 8) {
      data = zlib.inflateRawSync(rawCompressed);
    } else {
      continue;
    }

    if (/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/i.test(name)) {
      const cleaned = data
        .toString("utf8")
        .replace(/<Relationship\b[^>]*Type="[^"]*\/(drawing|vmlDrawing|image)"[^>]*\/>/gi, "");
      data = Buffer.from(cleaned, "utf8");
    } else if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) {
      const cleaned = data
        .toString("utf8")
        .replace(/<drawing\b[^>]*\/>/gi, "")
        .replace(/<legacyDrawing\b[^>]*\/>/gi, "");
      data = Buffer.from(cleaned, "utf8");
    } else if (name === "[Content_Types].xml") {
      const cleaned = data
        .toString("utf8")
        .replace(/<Override\b[^>]*PartName="\/xl\/(drawings|richData)\/[^"]*"[^>]*\/>/gi, "");
      data = Buffer.from(cleaned, "utf8");
    }

    keptEntries.push({ name, data });
  }

  // Rebuild ZIP
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of keptEntries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const compressed = zlib.deflateRawSync(entry.data);
    const crc = zipCrc32(entry.data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(keptEntries.length, 8);
  eocd.writeUInt16LE(keptEntries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

async function loadWorkbookSafely(fileBuffer: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  const toArrayBuffer = (buf: Buffer) =>
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

  try {
    await workbook.xlsx.load(toArrayBuffer(fileBuffer), {
      ignoreNodes: ["drawing", "legacyDrawing", "picture"],
    });
    return workbook;
  } catch {
    const cleanedBuffer = stripDrawingsFromXlsx(fileBuffer);
    const cleanWorkbook = new ExcelJS.Workbook();
    await cleanWorkbook.xlsx.load(toArrayBuffer(cleanedBuffer));
    return cleanWorkbook;
  }
}

function colIndexToLetter(index: number): string {
  let letter = "";
  let temp = index;
  while (temp > 0) {
    const mod = (temp - 1) % 26;
    letter = String.fromCharCode(65 + mod) + letter;
    temp = Math.floor((temp - mod) / 26);
  }
  return letter;
}

/**
 * Generates the Excel import template (.xlsx) with Instructions, Products,
 * Variations, and hidden Lookups sheets populated from the live database.
 */
export async function generateProductImportTemplate(): Promise<Buffer> {
  const [categories, brands, units, taxes, discounts, warehouses, variations, options] =
    await Promise.all([
      CategoryModel.find({ isDeleted: { $ne: true } }, { name: 1, ar_name: 1 })
        .sort({ name: 1 })
        .lean(),
      BrandModel.find({}, { name: 1, ar_name: 1 }).sort({ name: 1 }).lean(),
      UnitModel.find({ status: true }, { name: 1, ar_name: 1, code: 1 })
        .sort({ name: 1 })
        .lean(),
      TaxesModel.find({ status: true }, { name: 1, ar_name: 1 })
        .sort({ name: 1 })
        .lean(),
      DiscountModel.find({ status: true }, { name: 1, ar_name: 1 })
        .sort({ name: 1 })
        .lean(),
      WarehouseModel.find({ enabled: true }, { name: 1, ar_name: 1 })
        .sort({ name: 1 })
        .lean(),
      VariationModel.find({}, { name: 1, ar_name: 1 }).sort({ name: 1 }).lean(),
      OptionModel.find({ status: true }, { name: 1, ar_name: 1, variationId: 1 })
        .sort({ name: 1 })
        .lean(),
    ]);

  const variationById = new Map<string, string>();
  for (const v of variations as any[]) {
    variationById.set(String(v._id), v.name);
  }
  const variationOptionLabels = (options as any[])
    .map((opt) => {
      const varName = variationById.get(String(opt.variationId));
      return varName ? `${varName}: ${opt.name}` : opt.name;
    })
    .filter(Boolean);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Systego";
  workbook.created = new Date();

  // ── 1. Instructions Sheet ─────────────────────────────────────────────
  const instructionsSheet = workbook.addWorksheet("Instructions");
  instructionsSheet.getColumn(1).width = 115;

  const instructionLines: Array<[string, boolean?]> = [
    ["Systego Bulk Product Import Template", true],
    [""],
    ["How to use", true],
    ["1. Fill the Products sheet (one row per product)."],
    ["2. (Optional) Fill the Variations sheet for products that have multiple variants/prices (one row per variant)."],
    ["3. Upload the file with ?mode=validate first to check for errors, then upload with ?mode=commit (default) to import."],
    ["   Nothing is saved if any row has an error."],
    [""],
    ["Rules", true],
    ["• Use names, NOT IDs. Names match using LIKE '%name%' (case-insensitive, ignoring extra spaces, Arabic diacritics, and أ/إ/آ, ى/ي, ة/ه)."],
    ["• Both English (name) and Arabic (ar_name) names are searched automatically."],
    ["• Required columns have an ORANGE header. Optional columns have a DARK BLUE header."],
    ["• For simple products (no rows in Variations): price and code are required in the Products sheet."],
    ["• For variation products (rows exist in Variations): price and code in Products can be left empty; each row in Variations needs product, code, and price."],
    ["• Multiple categories: separate category names with commas, e.g. \"Electronics, Mobile Phones\"."],
    ["• Multiple variation options: separate with commas, e.g. \"Size: Large, Color: Red\" (or \"Large, Red\" if unambiguous)."],
    ["• Products that already exist in the system (same name or code) are skipped and listed in skipped."],
    ["• Duplicate product names or codes within the same Excel file are reported as errors."],
    ["• yes / no columns: exp_ability, product_has_imei, different_price, free_shipping, show_quantity, is_featured, Is_Online."],
    ["• Images are optional: paste a URL starting with http:// or https://, or leave empty."],
    ["• Available lookup values are listed in the hidden Lookups sheet (right-click any sheet tab -> Unhide)."],
    ["• Limits: .xlsx files only, max 5 MB, max 500 rows per sheet."],
    [""],
    ["تعليمات الاستخدام (بالعربي)", true],
    ["• اكتب الأسماء وليس الـ IDs. البحث يتم بالاسم (عربي أو إنجليزي) بطريقة LIKE \"%...%\" مع تجاهل التشكيل والهمزات و ة/ه و ى/ي."],
    ["• الأعمدة الإجبارية لونها برتقالي، والأعمدة الاختيارية لونها أزرق داكن."],
    ["• إذا كان للمنتج متغيرات (Variations) أضفها في شيت Variations، وسيتم ربطها تلقائياً بالمنتج عبر اسمه."],
    ["• المنتجات الموجودة مسبقاً بنفس الاسم أو الكود يتم تخطيها بدون تكرار، ولا يتم حفظ أي منتج إذا وجد خطأ في أي صف."],
  ];

  instructionLines.forEach(([text, isBold], idx) => {
    const row = instructionsSheet.getRow(idx + 1);
    const cell = row.getCell(1);
    cell.value = text;
    if (idx === 0) {
      cell.font = { bold: true, size: 14, color: { argb: "FF1F4E78" } };
    } else if (isBold) {
      cell.font = { bold: true, size: 12, color: { argb: "FFC55A11" } };
    }
  });

  // ── 2. Products Sheet ─────────────────────────────────────────────────
  const productsSheet = workbook.addWorksheet("Products");
  productsSheet.views = [{ state: "frozen", ySplit: 1 }];

  const productColumns: Array<{
    key: string;
    header: string;
    required: boolean;
    width: number;
    comment: string;
  }> = [
    { key: "name", header: "name", required: true, width: 24, comment: "Required. Unique product English name." },
    { key: "ar_name", header: "ar_name", required: true, width: 24, comment: "Required. Product Arabic name." },
    { key: "ar_description", header: "ar_description", required: true, width: 30, comment: "Required. Product Arabic description." },
    { key: "description", header: "description", required: false, width: 30, comment: "Optional. Product English description." },
    { key: "category", header: "category", required: true, width: 26, comment: "Required. Existing category name(s), comma-separated (matched by LIKE %name%)." },
    { key: "brand", header: "brand", required: false, width: 20, comment: "Optional. Existing brand name (matched by LIKE %name%)." },
    { key: "code", header: "code", required: false, width: 18, comment: "Optional. Unique barcode / SKU. Auto-generated if left empty." },
    { key: "price", header: "price", required: false, width: 14, comment: "Required for simple products (no variations). Selling price >= 0." },
    { key: "cost", header: "cost", required: false, width: 14, comment: "Optional. Purchase / cost price." },
    { key: "whole_price", header: "whole_price", required: false, width: 14, comment: "Optional. Wholesale price." },
    { key: "product_unit", header: "product_unit", required: false, width: 16, comment: "Optional. Base unit name/code (matched by LIKE %name%)." },
    { key: "sale_unit", header: "sale_unit", required: false, width: 16, comment: "Optional. Sale unit name/code (matched by LIKE %name%)." },
    { key: "purchase_unit", header: "purchase_unit", required: false, width: 16, comment: "Optional. Purchase unit name/code (matched by LIKE %name%)." },
    { key: "taxes", header: "taxes", required: false, width: 18, comment: "Optional. Tax name (matched by LIKE %name%)." },
    { key: "discount", header: "discount", required: false, width: 18, comment: "Optional. Discount name (matched by LIKE %name%)." },
    { key: "warehouse", header: "warehouse", required: false, width: 20, comment: "Optional. Warehouse name to seed at 0 stock (matched by LIKE %name%)." },
    { key: "low_stock", header: "low_stock", required: false, width: 12, comment: "Optional. Low stock alert threshold. Default: 0." },
    { key: "start_quantaty", header: "start_quantaty", required: false, width: 15, comment: "Optional. Reference start quantity. Default: 0." },
    { key: "minimum_quantity_sale", header: "minimum_quantity_sale", required: false, width: 20, comment: "Optional. Minimum quantity per sale. Default: 1." },
    { key: "exp_ability", header: "exp_ability", required: false, width: 13, comment: "Optional. yes or no. Default: no." },
    { key: "product_has_imei", header: "product_has_imei", required: false, width: 17, comment: "Optional. yes or no. Default: no." },
    { key: "different_price", header: "different_price", required: false, width: 15, comment: "Optional. yes or no. Auto-set to yes if product has Variations." },
    { key: "free_shipping", header: "free_shipping", required: false, width: 14, comment: "Optional. yes or no. Default: no." },
    { key: "show_quantity", header: "show_quantity", required: false, width: 15, comment: "Optional. yes or no. If yes, maximum_to_show is required." },
    { key: "maximum_to_show", header: "maximum_to_show", required: false, width: 17, comment: "Optional. Required when show_quantity is yes." },
    { key: "is_featured", header: "is_featured", required: false, width: 13, comment: "Optional. yes or no. Default: no." },
    { key: "Is_Online", header: "Is_Online", required: false, width: 12, comment: "Optional. yes or no. Default: yes." },
    { key: "image", header: "image", required: false, width: 28, comment: "Optional. Image URL starting with http:// or https://." },
    { key: "gallery_product", header: "gallery_product", required: false, width: 32, comment: "Optional. Comma-separated image URLs." },
  ];

  productsSheet.columns = productColumns.map((col) => ({
    key: col.key,
    header: col.header,
    width: col.width,
  }));

  const prodHeaderRow = productsSheet.getRow(1);
  prodHeaderRow.height = 24;
  productColumns.forEach((col, idx) => {
    const cell = prodHeaderRow.getCell(idx + 1);
    cell.fill = col.required ? REQUIRED_HEADER_FILL : OPTIONAL_HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.note = col.comment;
  });

  // ── 3. Variations Sheet ───────────────────────────────────────────────
  const variationsSheet = workbook.addWorksheet("Variations");
  variationsSheet.views = [{ state: "frozen", ySplit: 1 }];

  const variationColumns: Array<{
    key: string;
    header: string;
    required: boolean;
    width: number;
    comment: string;
  }> = [
    { key: "product", header: "product", required: true, width: 24, comment: "Required. Exact or partial name of a product in the Products sheet." },
    { key: "code", header: "code", required: false, width: 18, comment: "Optional. Unique barcode / SKU for this variant. Auto-generated if left empty." },
    { key: "price", header: "price", required: true, width: 14, comment: "Required. Selling price for this variant." },
    { key: "cost", header: "cost", required: false, width: 14, comment: "Optional. Cost price for this variant. Default: 0." },
    { key: "start_quantity", header: "start_quantity", required: false, width: 15, comment: "Optional. Reference start quantity. Default: 0." },
    { key: "options", header: "options", required: false, width: 34, comment: "Optional. Comma-separated options, e.g. \"Size: Large, Color: Red\" or \"Large, Red\"." },
    { key: "gallery", header: "gallery", required: false, width: 32, comment: "Optional. Comma-separated variant image URLs." },
  ];

  variationsSheet.columns = variationColumns.map((col) => ({
    key: col.key,
    header: col.header,
    width: col.width,
  }));

  const varHeaderRow = variationsSheet.getRow(1);
  varHeaderRow.height = 24;
  variationColumns.forEach((col, idx) => {
    const cell = varHeaderRow.getCell(idx + 1);
    cell.fill = col.required ? REQUIRED_HEADER_FILL : OPTIONAL_HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.note = col.comment;
  });

  // ── 4. Lookups Sheet (Hidden) ─────────────────────────────────────────
  const lookupsSheet = workbook.addWorksheet("Lookups", { state: "hidden" });
  const lookupColumns: Array<{ header: string; values: string[] }> = [
    { header: "categories", values: (categories as any[]).map((c) => c.name).filter(Boolean) },
    { header: "brands", values: (brands as any[]).map((b) => b.name).filter(Boolean) },
    { header: "units", values: (units as any[]).map((u) => u.name).filter(Boolean) },
    { header: "taxes", values: (taxes as any[]).map((t) => t.name).filter(Boolean) },
    { header: "discounts", values: (discounts as any[]).map((d) => d.name).filter(Boolean) },
    { header: "warehouses", values: (warehouses as any[]).map((w) => w.name).filter(Boolean) },
    { header: "variation_options", values: variationOptionLabels },
  ];

  lookupColumns.forEach((col, colIdx) => {
    const excelCol = colIdx + 1;
    lookupsSheet.getColumn(excelCol).width = 24;
    const headerCell = lookupsSheet.getRow(1).getCell(excelCol);
    headerCell.value = col.header;
    headerCell.font = { bold: true };
    col.values.forEach((val, rowIdx) => {
      lookupsSheet.getRow(rowIdx + 2).getCell(excelCol).value = val;
    });
  });

  // Add Excel dropdown validations on Products sheet for single-select columns
  const addLookupDropdown = (prodColKey: string, lookupColIdx: number, itemCount: number) => {
    if (itemCount === 0) return;
    const prodColIdx = productColumns.findIndex((c) => c.key === prodColKey) + 1;
    if (prodColIdx <= 0) return;
    const prodLetter = colIndexToLetter(prodColIdx);
    const lookupLetter = colIndexToLetter(lookupColIdx + 1);
    const formula = `=Lookups!$${lookupLetter}$2:$${lookupLetter}$${itemCount + 1}`;
    (productsSheet as any).dataValidations.add(`${prodLetter}2:${prodLetter}${MAX_ROWS_PER_SHEET + 1}`, {
      type: "list",
      allowBlank: true,
      formulae: [formula],
    });
  };

  addLookupDropdown("brand", 1, lookupColumns[1].values.length);
  addLookupDropdown("product_unit", 2, lookupColumns[2].values.length);
  addLookupDropdown("sale_unit", 2, lookupColumns[2].values.length);
  addLookupDropdown("purchase_unit", 2, lookupColumns[2].values.length);
  addLookupDropdown("taxes", 3, lookupColumns[3].values.length);
  addLookupDropdown("discount", 4, lookupColumns[4].values.length);
  addLookupDropdown("warehouse", 5, lookupColumns[5].values.length);

  // Add yes/no dropdowns for boolean columns
  const booleanKeys = [
    "exp_ability",
    "product_has_imei",
    "different_price",
    "free_shipping",
    "show_quantity",
    "is_featured",
    "Is_Online",
  ];
  for (const key of booleanKeys) {
    const prodColIdx = productColumns.findIndex((c) => c.key === key) + 1;
    if (prodColIdx > 0) {
      const letter = colIndexToLetter(prodColIdx);
      (productsSheet as any).dataValidations.add(`${letter}2:${letter}${MAX_ROWS_PER_SHEET + 1}`, {
        type: "list",
        allowBlank: true,
        formulae: ['"yes,no"'],
      });
    }
  }

  const outBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(outBuffer as ArrayBuffer);
}

/**
 * Parses, validates, and (when mode === "commit") imports Products + Variations
 * from an Excel workbook using LIKE "%name%" lookups with no IDs required.
 */
export async function processProductExcelImport(
  fileBuffer: Buffer,
  options: { mode?: "validate" | "commit"; skipExisting?: boolean } = {}
): Promise<ImportResult> {
  const mode: "validate" | "commit" = options.mode === "validate" ? "validate" : "commit";
  const skipExisting = options.skipExisting !== false;

  const workbook = await loadWorkbookSafely(fileBuffer);

  // Support named "Products" sheet or fallback to worksheet 1 for backwards compatibility
  const productsSheet =
    workbook.getWorksheet("Products") || workbook.getWorksheet(1);
  const variationsSheet = workbook.getWorksheet("Variations");

  const errors: ImportErrorItem[] = [];
  const skipped: ImportSkippedItem[] = [];

  if (!productsSheet) {
    return {
      mode,
      valid: false,
      total_products: 0,
      total_variations: 0,
      created_count: 0,
      skipped_count: 0,
      error_count: 1,
      created_categories: [],
      created: [],
      skipped: [],
      errors: [{ sheet: "Workbook", row: 0, message: "Products worksheet not found" }],
    };
  }

  const prodHeaderMap = buildColumnIndexMap(productsSheet);
  const pCols = {
    name: findColumnNumber(prodHeaderMap, ["name", "product name", "اسم المنتج"]),
    ar_name: findColumnNumber(prodHeaderMap, ["ar_name", "arabic name", "الاسم بالعربي"]),
    ar_description: findColumnNumber(prodHeaderMap, ["ar_description", "arabic description", "الوصف بالعربي"]),
    description: findColumnNumber(prodHeaderMap, ["description", "الوصف"]),
    category: findColumnNumber(prodHeaderMap, ["category", "categories", "القسم", "التصنيف"]),
    brand: findColumnNumber(prodHeaderMap, ["brand", "الماركة"]),
    code: findColumnNumber(prodHeaderMap, ["code", "sku", "barcode", "الكود"]),
    price: findColumnNumber(prodHeaderMap, ["price", "selling price", "سعر البيع"]),
    cost: findColumnNumber(prodHeaderMap, ["cost", "purchase price", "التكلفة", "سعر الشراء"]),
    whole_price: findColumnNumber(prodHeaderMap, ["whole_price", "wholesale price", "سعر الجملة"]),
    product_unit: findColumnNumber(prodHeaderMap, ["product_unit", "unit", "الوحدة"]),
    sale_unit: findColumnNumber(prodHeaderMap, ["sale_unit", "وحدة البيع"]),
    purchase_unit: findColumnNumber(prodHeaderMap, ["purchase_unit", "وحدة الشراء"]),
    taxes: findColumnNumber(prodHeaderMap, ["taxes", "tax", "الضريبة"]),
    discount: findColumnNumber(prodHeaderMap, ["discount", "الخصم"]),
    warehouse: findColumnNumber(prodHeaderMap, ["warehouse", "المخزن"]),
    low_stock: findColumnNumber(prodHeaderMap, ["low_stock", "low stock", "الحد الأدنى"]),
    start_quantaty: findColumnNumber(prodHeaderMap, ["start_quantaty", "start_quantity", "start quantity", "كمية البداية"]),
    minimum_quantity_sale: findColumnNumber(prodHeaderMap, ["minimum_quantity_sale", "min sale qty", "أقل كمية بيع"]),
    exp_ability: findColumnNumber(prodHeaderMap, ["exp_ability", "has expiry", "قابل للانتهاء"]),
    product_has_imei: findColumnNumber(prodHeaderMap, ["product_has_imei", "has imei", "له سيريال"]),
    different_price: findColumnNumber(prodHeaderMap, ["different_price", "سعر مختلف"]),
    free_shipping: findColumnNumber(prodHeaderMap, ["free_shipping", "شحن مجاني"]),
    show_quantity: findColumnNumber(prodHeaderMap, ["show_quantity", "اظهار الكمية"]),
    maximum_to_show: findColumnNumber(prodHeaderMap, ["maximum_to_show", "max to show", "أقصى كمية للعرض"]),
    is_featured: findColumnNumber(prodHeaderMap, ["is_featured", "featured", "مميز"]),
    Is_Online: findColumnNumber(prodHeaderMap, ["Is_Online", "is_online", "online", "أونلاين"]),
    image: findColumnNumber(prodHeaderMap, ["image", "photo", "الصورة"]),
    gallery_product: findColumnNumber(prodHeaderMap, ["gallery_product", "gallery", "معرض الصور"]),
  };

  const parsedProducts: ParsedProductRow[] = [];
  const maxProdCol = Math.max(Object.keys(prodHeaderMap).length, 29);

  productsSheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    if (isRowEmpty(row, maxProdCol)) return;
    if (parsedProducts.length >= MAX_ROWS_PER_SHEET) {
      errors.push({
        sheet: "Products",
        row: rowNumber,
        message: `Maximum ${MAX_ROWS_PER_SHEET} rows allowed per sheet`,
      });
      return;
    }

    const name = getRowCellText(row, pCols.name);
    const ar_name = getRowCellText(row, pCols.ar_name);
    const ar_description = getRowCellText(row, pCols.ar_description);
    const priceRaw = getRowCellText(row, pCols.price);
    const costRaw = getRowCellText(row, pCols.cost);
    const wholePriceRaw = getRowCellText(row, pCols.whole_price);
    const lowStockRaw = getRowCellText(row, pCols.low_stock);
    const startQtyRaw = getRowCellText(row, pCols.start_quantaty);
    const minSaleRaw = getRowCellText(row, pCols.minimum_quantity_sale);
    const maxToShowRaw = getRowCellText(row, pCols.maximum_to_show);

    const price = parseOptionalNumber(priceRaw);
    const cost = parseOptionalNumber(costRaw);
    const whole_price = parseOptionalNumber(wholePriceRaw);
    const low_stock = parseOptionalNumber(lowStockRaw);
    const start_quantaty = parseOptionalNumber(startQtyRaw);
    const minimum_quantity_sale = parseOptionalNumber(minSaleRaw);
    const maximum_to_show = parseOptionalNumber(maxToShowRaw);

    if (priceRaw && Number.isNaN(price)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "price", product: name, message: `Invalid number "${priceRaw}"` });
    }
    if (costRaw && Number.isNaN(cost)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "cost", product: name, message: `Invalid number "${costRaw}"` });
    }
    if (wholePriceRaw && Number.isNaN(whole_price)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "whole_price", product: name, message: `Invalid number "${wholePriceRaw}"` });
    }
    if (lowStockRaw && Number.isNaN(low_stock)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "low_stock", product: name, message: `Invalid number "${lowStockRaw}"` });
    }
    if (startQtyRaw && Number.isNaN(start_quantaty)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "start_quantaty", product: name, message: `Invalid number "${startQtyRaw}"` });
    }
    if (minSaleRaw && Number.isNaN(minimum_quantity_sale)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "minimum_quantity_sale", product: name, message: `Invalid number "${minSaleRaw}"` });
    }
    if (maxToShowRaw && Number.isNaN(maximum_to_show)) {
      errors.push({ sheet: "Products", row: rowNumber, field: "maximum_to_show", product: name, message: `Invalid number "${maxToShowRaw}"` });
    }

    const expBool = parseBooleanCell(getRowCellText(row, pCols.exp_ability), false);
    const imeiBool = parseBooleanCell(getRowCellText(row, pCols.product_has_imei), false);
    const diffPriceBool = parseBooleanCell(getRowCellText(row, pCols.different_price), false);
    const freeShipBool = parseBooleanCell(getRowCellText(row, pCols.free_shipping), false);
    const showQtyRaw = getRowCellText(row, pCols.show_quantity);
    const showQtyBool = parseBooleanCell(showQtyRaw, false);
    const featuredBool = parseBooleanCell(getRowCellText(row, pCols.is_featured), false);
    const onlineBool = parseBooleanCell(getRowCellText(row, pCols.Is_Online), true);

    const boolChecks: Array<[string, { valid: boolean }]> = [
      ["exp_ability", expBool],
      ["product_has_imei", imeiBool],
      ["different_price", diffPriceBool],
      ["free_shipping", freeShipBool],
      ["show_quantity", showQtyBool],
      ["is_featured", featuredBool],
      ["Is_Online", onlineBool],
    ];
    for (const [field, res] of boolChecks) {
      if (!res.valid) {
        errors.push({
          sheet: "Products",
          row: rowNumber,
          field,
          product: name,
          message: `Invalid yes/no value in ${field}`,
        });
      }
    }

    parsedProducts.push({
      rowNumber,
      name,
      ar_name,
      ar_description,
      description: getRowCellText(row, pCols.description),
      category: getRowCellText(row, pCols.category),
      brand: getRowCellText(row, pCols.brand),
      code: getRowCellText(row, pCols.code),
      price: Number.isNaN(price) ? undefined : price,
      cost: Number.isNaN(cost) ? undefined : cost,
      whole_price: Number.isNaN(whole_price) ? undefined : whole_price,
      product_unit: getRowCellText(row, pCols.product_unit),
      sale_unit: getRowCellText(row, pCols.sale_unit),
      purchase_unit: getRowCellText(row, pCols.purchase_unit),
      taxes: getRowCellText(row, pCols.taxes),
      discount: getRowCellText(row, pCols.discount),
      warehouse: getRowCellText(row, pCols.warehouse),
      low_stock: low_stock && !Number.isNaN(low_stock) ? low_stock : 0,
      start_quantaty: start_quantaty && !Number.isNaN(start_quantaty) ? start_quantaty : 0,
      minimum_quantity_sale:
        minimum_quantity_sale && !Number.isNaN(minimum_quantity_sale)
          ? minimum_quantity_sale
          : 1,
      exp_ability: expBool.value,
      product_has_imei: imeiBool.value,
      different_price: diffPriceBool.value,
      free_shipping: freeShipBool.value,
      show_quantity: showQtyRaw ? showQtyBool.value : maximum_to_show !== undefined && !Number.isNaN(maximum_to_show),
      maximum_to_show: Number.isNaN(maximum_to_show) ? undefined : maximum_to_show,
      is_featured: featuredBool.value,
      Is_Online: onlineBool.value,
      image: getRowCellText(row, pCols.image),
      gallery_product: getRowCellText(row, pCols.gallery_product),
    });
  });

  // Parse Variations sheet if present
  const parsedVariations: ParsedVariationRow[] = [];
  if (variationsSheet) {
    const varHeaderMap = buildColumnIndexMap(variationsSheet);
    const vCols = {
      product: findColumnNumber(varHeaderMap, ["product", "product_name", "name", "المنتج"]),
      code: findColumnNumber(varHeaderMap, ["code", "sku", "barcode", "الكود"]),
      price: findColumnNumber(varHeaderMap, ["price", "selling price", "السعر"]),
      cost: findColumnNumber(varHeaderMap, ["cost", "التكلفة"]),
      start_quantity: findColumnNumber(varHeaderMap, ["start_quantity", "strat_quantaty", "start_quantaty", "كمية البداية"]),
      options: findColumnNumber(varHeaderMap, ["options", "option", "الخيارات"]),
      gallery: findColumnNumber(varHeaderMap, ["gallery", "images", "الصور"]),
    };

    const maxVarCol = Math.max(Object.keys(varHeaderMap).length, 7);
    variationsSheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      if (isRowEmpty(row, maxVarCol)) return;
      if (parsedVariations.length >= MAX_ROWS_PER_SHEET) {
        errors.push({
          sheet: "Variations",
          row: rowNumber,
          message: `Maximum ${MAX_ROWS_PER_SHEET} rows allowed per sheet`,
        });
        return;
      }

      const product = getRowCellText(row, vCols.product);
      const priceRaw = getRowCellText(row, vCols.price);
      const costRaw = getRowCellText(row, vCols.cost);
      const startQtyRaw = getRowCellText(row, vCols.start_quantity);

      const price = parseOptionalNumber(priceRaw);
      const cost = parseOptionalNumber(costRaw);
      const start_quantity = parseOptionalNumber(startQtyRaw);

      if (priceRaw && Number.isNaN(price)) {
        errors.push({ sheet: "Variations", row: rowNumber, field: "price", product, message: `Invalid number "${priceRaw}"` });
      }
      if (costRaw && Number.isNaN(cost)) {
        errors.push({ sheet: "Variations", row: rowNumber, field: "cost", product, message: `Invalid number "${costRaw}"` });
      }
      if (startQtyRaw && Number.isNaN(start_quantity)) {
        errors.push({ sheet: "Variations", row: rowNumber, field: "start_quantity", product, message: `Invalid number "${startQtyRaw}"` });
      }

      parsedVariations.push({
        rowNumber,
        product,
        code: getRowCellText(row, vCols.code),
        price: Number.isNaN(price) ? undefined : price,
        cost: cost && !Number.isNaN(cost) ? cost : 0,
        start_quantity: start_quantity && !Number.isNaN(start_quantity) ? start_quantity : 0,
        options: getRowCellText(row, vCols.options),
        gallery: getRowCellText(row, vCols.gallery),
      });
    });
  }

  if (parsedProducts.length === 0) {
    errors.push({
      sheet: "Products",
      row: 0,
      message: "No product rows found in Products sheet",
    });
  }

  // Load lookup tables once
  const [
    categories,
    brands,
    units,
    taxes,
    discounts,
    warehouses,
    variations,
    optionsList,
    existingProducts,
    existingProductPrices,
  ] = await Promise.all([
    CategoryModel.find({ isDeleted: { $ne: true } }).lean(),
    BrandModel.find({}).lean(),
    UnitModel.find({}).lean(),
    TaxesModel.find({}).lean(),
    DiscountModel.find({}).lean(),
    WarehouseModel.find({}).lean(),
    VariationModel.find({}).lean(),
    OptionModel.find({ status: true }).lean(),
    ProductModel.find({ isDeleted: { $ne: true } }, { name: 1, ar_name: 1, code: 1 }).lean(),
    ProductPriceModel.find({}, { code: 1 }).lean(),
  ]);

  const dbProductNames = new Set(
    (existingProducts as any[]).map((p) => normalizeSearchText(p.name)).filter(Boolean)
  );
  const dbCodes = new Set<string>([
    ...(existingProducts as any[]).map((p) => String(p.code || "").trim()).filter(Boolean),
    ...(existingProductPrices as any[]).map((p) => String(p.code || "").trim()).filter(Boolean),
  ]);

  // Group variations by product using LIKE "%name%" against parsedProducts
  const variationsByProductRow = new Map<number, ParsedVariationRow[]>();
  const fileVariantCodes = new Set<string>();
  const fileProductCodes = new Set<string>();

  const generateUniqueCode = (): string => {
    let candidate = "";
    do {
      candidate = generateEAN13Barcode();
    } while (
      dbCodes.has(candidate) ||
      fileVariantCodes.has(candidate) ||
      fileProductCodes.has(candidate)
    );
    return candidate;
  };

  for (const vRow of parsedVariations) {
    if (!vRow.product) {
      errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "product", message: "Product name is required" });
      continue;
    }
    if (!vRow.code) {
      vRow.code = generateUniqueCode();
      fileVariantCodes.add(vRow.code);
    } else if (fileVariantCodes.has(vRow.code)) {
      errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "code", product: vRow.product, message: `Duplicate variant code "${vRow.code}" in file` });
    } else if (dbCodes.has(vRow.code)) {
      errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "code", product: vRow.product, message: `Variant code "${vRow.code}" already exists in database` });
    } else {
      fileVariantCodes.add(vRow.code);
    }

    if (vRow.price === undefined || vRow.price < 0) {
      errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "price", product: vRow.product, message: "Variant price is required and must be >= 0" });
    }

    const prodMatch = findByNameLike(
      parsedProducts,
      vRow.product,
      "Product in Products sheet",
      (p) => [p.name, p.ar_name, p.code]
    );
    if (prodMatch.error || !prodMatch.match) {
      errors.push({
        sheet: "Variations",
        row: vRow.rowNumber,
        field: "product",
        product: vRow.product,
        message: prodMatch.error || `Product "${vRow.product}" not found in Products sheet`,
      });
      continue;
    }

    const list = variationsByProductRow.get(prodMatch.match.rowNumber) || [];
    list.push(vRow);
    variationsByProductRow.set(prodMatch.match.rowNumber, list);
  }

  // Validate & prepare every product
  const fileProductNames = new Set<string>();

  interface PreparedProduct {
    rowNumber: number;
    payload: any;
    categoryIds: string[];
    warehouseId?: string;
    variants: Array<{
      price: number;
      code: string;
      cost: number;
      strat_quantaty: number;
      gallery: string[];
      optionIds: string[];
    }>;
  }

  const prepared: PreparedProduct[] = [];
  // Track missing categories by normalized name so they are created once on commit
  const pendingCategories = new Map<string, { placeholderId: string; name: string }>();

  for (const prod of parsedProducts) {
    const prodLabel = prod.name || prod.ar_name || `Row ${prod.rowNumber}`;

    if (!prod.name) {
      errors.push({ sheet: "Products", row: prod.rowNumber, field: "name", product: prodLabel, message: "Product name is required" });
    }
    if (!prod.ar_name) {
      errors.push({ sheet: "Products", row: prod.rowNumber, field: "ar_name", product: prodLabel, message: "Arabic name (ar_name) is required" });
    }
    if (!prod.ar_description) {
      errors.push({ sheet: "Products", row: prod.rowNumber, field: "ar_description", product: prodLabel, message: "Arabic description (ar_description) is required" });
    }

    const normName = normalizeSearchText(prod.name);
    if (normName) {
      if (fileProductNames.has(normName)) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "name", product: prodLabel, message: `Duplicate product name "${prod.name}" in file` });
        continue;
      }
      fileProductNames.add(normName);
    }

    if (prod.code) {
      if (fileProductCodes.has(prod.code) || fileVariantCodes.has(prod.code)) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "code", product: prodLabel, message: `Duplicate code "${prod.code}" in file` });
        continue;
      }
      fileProductCodes.add(prod.code);
    }

    // Skip existing in DB if configured
    if (skipExisting && ((normName && dbProductNames.has(normName)) || (prod.code && dbCodes.has(prod.code)))) {
      skipped.push({
        sheet: "Products",
        row: prod.rowNumber,
        product: prodLabel,
        reason: normName && dbProductNames.has(normName)
          ? `Product "${prod.name}" already exists`
          : `Code "${prod.code}" already exists`,
      });
      continue;
    }

    const productVariants = variationsByProductRow.get(prod.rowNumber) || [];
    const hasVariations = productVariants.length > 0;

    if (!hasVariations) {
      if (prod.price === undefined || prod.price < 0) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "price", product: prodLabel, message: "Price is required when product has no variations" });
      }
      if (!prod.code) {
        prod.code = generateUniqueCode();
        fileProductCodes.add(prod.code);
      }
    }

    if (prod.show_quantity && (prod.maximum_to_show === undefined || prod.maximum_to_show <= 0)) {
      errors.push({
        sheet: "Products",
        row: prod.rowNumber,
        field: "maximum_to_show",
        product: prodLabel,
        message: "maximum_to_show (> 0) is required when show_quantity is yes",
      });
    }

    // Image URL checks
    if (!isValidImageUrl(prod.image)) {
      errors.push({ sheet: "Products", row: prod.rowNumber, field: "image", product: prodLabel, message: "image must start with http:// or https://" });
    }
    const galleryUrls = prod.gallery_product
      ? prod.gallery_product.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    for (const gUrl of galleryUrls) {
      if (!isValidImageUrl(gUrl)) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "gallery_product", product: prodLabel, message: `Invalid gallery URL "${gUrl}"` });
      }
    }

    // Lookup categories (comma-separated, LIKE %name%); auto-create if not found
    const categoryIds: string[] = [];
    if (!prod.category) {
      errors.push({ sheet: "Products", row: prod.rowNumber, field: "category", product: prodLabel, message: "At least one category is required" });
    } else {
      const catNames = prod.category.split(",").map((c) => c.trim()).filter(Boolean);
      for (const catName of catNames) {
        const res = findByNameLike(categories as any[], catName, "Category", (c) => [c.name, c.ar_name]);
        if (res.match) {
          const id = String(res.match._id);
          if (!categoryIds.includes(id)) categoryIds.push(id);
        } else if (res.notFound) {
          const normCat = normalizeSearchText(catName);
          let pending = pendingCategories.get(normCat);
          if (!pending) {
            pending = { placeholderId: `__NEW_CAT__:${normCat}`, name: catName };
            pendingCategories.set(normCat, pending);
          }
          if (!categoryIds.includes(pending.placeholderId)) {
            categoryIds.push(pending.placeholderId);
          }
        } else {
          errors.push({ sheet: "Products", row: prod.rowNumber, field: "category", product: prodLabel, message: res.error || `Category "${catName}" is invalid` });
        }
      }
    }

    // Optional lookups (LIKE %name%)
    let brandId: string | undefined;
    if (prod.brand) {
      const res = findByNameLike(brands as any[], prod.brand, "Brand", (b) => [b.name, b.ar_name]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "brand", product: prodLabel, message: res.error || "Brand not found" });
      } else {
        brandId = String(res.match._id);
      }
    }

    let productUnitId: string | undefined;
    if (prod.product_unit) {
      const res = findByNameLike(units as any[], prod.product_unit, "Product unit", (u) => [u.name, u.ar_name, u.code]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "product_unit", product: prodLabel, message: res.error || "Product unit not found" });
      } else {
        productUnitId = String(res.match._id);
      }
    }

    let saleUnitId: string | undefined;
    if (prod.sale_unit) {
      const res = findByNameLike(units as any[], prod.sale_unit, "Sale unit", (u) => [u.name, u.ar_name, u.code]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "sale_unit", product: prodLabel, message: res.error || "Sale unit not found" });
      } else {
        saleUnitId = String(res.match._id);
      }
    }

    let purchaseUnitId: string | undefined;
    if (prod.purchase_unit) {
      const res = findByNameLike(units as any[], prod.purchase_unit, "Purchase unit", (u) => [u.name, u.ar_name, u.code]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "purchase_unit", product: prodLabel, message: res.error || "Purchase unit not found" });
      } else {
        purchaseUnitId = String(res.match._id);
      }
    }

    let taxesId: string | undefined;
    if (prod.taxes) {
      const res = findByNameLike(taxes as any[], prod.taxes, "Tax", (t) => [t.name, t.ar_name]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "taxes", product: prodLabel, message: res.error || "Tax not found" });
      } else {
        taxesId = String(res.match._id);
      }
    }

    let discountId: string | undefined;
    if (prod.discount) {
      const res = findByNameLike(discounts as any[], prod.discount, "Discount", (d) => [d.name, d.ar_name]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "discount", product: prodLabel, message: res.error || "Discount not found" });
      } else {
        discountId = String(res.match._id);
      }
    }

    let warehouseId: string | undefined;
    if (prod.warehouse) {
      const res = findByNameLike(warehouses as any[], prod.warehouse, "Warehouse", (w) => [w.name, w.ar_name]);
      if (res.error || !res.match) {
        errors.push({ sheet: "Products", row: prod.rowNumber, field: "warehouse", product: prodLabel, message: res.error || "Warehouse not found" });
      } else {
        warehouseId = String(res.match._id);
      }
    }

    // Resolve variation options
    const preparedVariants: PreparedProduct["variants"] = [];
    for (const vRow of productVariants) {
      const optionIds: string[] = [];
      if (vRow.options) {
        const parts = vRow.options.split(",").map((s) => s.trim()).filter(Boolean);
        for (const part of parts) {
          const colonIdx = part.indexOf(":");
          if (colonIdx !== -1) {
            const varQuery = part.slice(0, colonIdx).trim();
            const optQuery = part.slice(colonIdx + 1).trim();
            const varRes = findByNameLike(variations as any[], varQuery, "Variation", (v) => [v.name, v.ar_name]);
            if (varRes.error || !varRes.match) {
              errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "options", product: prodLabel, message: varRes.error || `Variation "${varQuery}" not found` });
              continue;
            }
            const scopedOptions = (optionsList as any[]).filter(
              (o) => String(o.variationId) === String(varRes.match._id)
            );
            const optRes = findByNameLike(scopedOptions, optQuery, `Option in ${varRes.match.name}`, (o) => [o.name, o.ar_name]);
            if (optRes.error || !optRes.match) {
              errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "options", product: prodLabel, message: optRes.error || `Option "${optQuery}" not found` });
            } else {
              optionIds.push(String(optRes.match._id));
            }
          } else {
            const optRes = findByNameLike(optionsList as any[], part, "Option", (o) => [o.name, o.ar_name]);
            if (optRes.error || !optRes.match) {
              errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "options", product: prodLabel, message: optRes.error || `Option "${part}" not found` });
            } else {
              optionIds.push(String(optRes.match._id));
            }
          }
        }
      }

      const vGallery = vRow.gallery
        ? vRow.gallery.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      for (const vg of vGallery) {
        if (!isValidImageUrl(vg)) {
          errors.push({ sheet: "Variations", row: vRow.rowNumber, field: "gallery", product: prodLabel, message: `Invalid gallery URL "${vg}"` });
        }
      }

      preparedVariants.push({
        price: vRow.price ?? 0,
        code: vRow.code,
        cost: vRow.cost,
        strat_quantaty: vRow.start_quantity,
        gallery: vGallery,
        optionIds,
      });
    }

    const minVariantPrice =
      hasVariations && preparedVariants.length > 0
        ? Math.min(...preparedVariants.map((v) => v.price))
        : undefined;

    prepared.push({
      rowNumber: prod.rowNumber,
      categoryIds,
      warehouseId,
      variants: preparedVariants,
      payload: {
        name: prod.name,
        ar_name: prod.ar_name,
        ar_description: prod.ar_description,
        description: prod.description || "",
        image: prod.image || undefined,
        categoryId: categoryIds,
        brandId,
        discountId,
        product_unit: productUnitId,
        sale_unit: saleUnitId,
        purchase_unit: purchaseUnitId,
        code: hasVariations ? undefined : prod.code || undefined,
        price: hasVariations ? (minVariantPrice ?? 0) : Number(prod.price ?? 0),
        cost: prod.cost,
        whole_price: prod.whole_price,
        low_stock: prod.low_stock,
        start_quantaty: prod.start_quantaty,
        minimum_quantity_sale: prod.minimum_quantity_sale,
        taxesId,
        exp_ability: prod.exp_ability,
        product_has_imei: prod.product_has_imei,
        different_price: hasVariations ? true : prod.different_price,
        free_shipping: prod.free_shipping,
        show_quantity: prod.show_quantity,
        maximum_to_show: prod.maximum_to_show,
        gallery_product: galleryUrls,
        is_featured: prod.is_featured,
        Is_Online: prod.Is_Online,
        quantity: 0, // Matches createProduct: stock starts at 0
      },
    });
  }

  const pendingCategoryNames = Array.from(pendingCategories.values()).map((c) => c.name);

  // All-or-nothing: if any error exists, do NOT write anything to the database
  if (mode === "validate" || errors.length > 0) {
    return {
      mode,
      valid: errors.length === 0,
      total_products: parsedProducts.length,
      total_variations: parsedVariations.length,
      created_count: 0,
      skipped_count: skipped.length,
      error_count: errors.length,
      created_categories: pendingCategoryNames,
      created: [],
      skipped,
      errors,
    };
  }

  // Commit phase: create any missing categories first (once each)
  const resolvedPendingCategoryIds = new Map<string, string>();
  for (const pending of pendingCategories.values()) {
    const newCategory = await CategoryModel.create({
      name: pending.name,
      ar_name: pending.name,
    });
    resolvedPendingCategoryIds.set(pending.placeholderId, String(newCategory._id));
  }

  const created: ImportResult["created"] = [];
  for (const item of prepared) {
    const resolvedCategoryIds = item.categoryIds.map(
      (id) => resolvedPendingCategoryIds.get(id) ?? id
    );
    item.categoryIds = resolvedCategoryIds;
    item.payload.categoryId = resolvedCategoryIds;

    const product = await ProductModel.create(item.payload);

    for (const catId of item.categoryIds) {
      await CategoryModel.findByIdAndUpdate(catId, {
        $inc: { product_quantity: 1 },
      });
    }

    if (item.variants.length === 0) {
      if (item.warehouseId) {
        await Product_WarehouseModel.create({
          productId: product._id,
          productPriceId: null,
          warehouseId: item.warehouseId,
          quantity: 0,
          low_stock: item.payload.low_stock || 0,
        });
        await WarehouseModel.findByIdAndUpdate(item.warehouseId, {
          $inc: { number_of_products: 1, stock_Quantity: 0 },
        });
      }
    } else {
      for (const v of item.variants) {
        const productPrice = await ProductPriceModel.create({
          productId: product._id,
          price: v.price,
          code: v.code,
          gallery: v.gallery,
          quantity: 0,
          cost: v.cost,
          strat_quantaty: v.strat_quantaty,
        });

        for (const optId of v.optionIds) {
          await ProductPriceOptionModel.create({
            product_price_id: productPrice._id,
            option_id: optId,
          });
        }

        if (item.warehouseId) {
          await Product_WarehouseModel.create({
            productId: product._id,
            productPriceId: productPrice._id,
            warehouseId: item.warehouseId,
            quantity: 0,
            low_stock: item.payload.low_stock || 0,
          });
        }
      }

      if (item.warehouseId) {
        await WarehouseModel.findByIdAndUpdate(item.warehouseId, {
          $inc: { number_of_products: 1, stock_Quantity: 0 },
        });
      }
    }

    created.push({
      name: item.payload.name,
      ar_name: item.payload.ar_name,
      code: item.payload.code,
      variations: item.variants.length,
    });
  }

  return {
    mode: "commit",
    valid: true,
    total_products: parsedProducts.length,
    total_variations: parsedVariations.length,
    created_count: created.length,
    skipped_count: skipped.length,
    error_count: 0,
    created_categories: pendingCategoryNames,
    created,
    skipped,
    errors: [],
  };
}
