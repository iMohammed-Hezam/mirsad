export type ExcelCellValue = string | number | boolean | Date | null | undefined;

export interface ExcelColumn<T> {
  header: string;
  key?: keyof T;
  value?: (row: T, index: number) => ExcelCellValue;
  width?: number;
}

export interface ExcelExportOptions<T> {
  fileName?: string;
  sheetName?: string;
  summarySheetName?: string;
  columns?: readonly ExcelColumn<T>[];
  title?: string;
  creator?: string;
  generatedAt?: Date;
  metadata?: readonly {
    label: string;
    value: ExcelCellValue;
  }[];
}

export interface PdfExportOptions {
  cloneDocument?: (element: HTMLElement) => HTMLElement;
  fileName?: string;
  orientation?: "portrait" | "landscape";
  pageFormat?: "a4" | "a3" | "letter";
  margin?: number;
  scale?: number;
  backgroundColor?: string;
  imageQuality?: number;
  onProgress?: (stage: "preparing" | "capturing" | "saving") => void;
}

export interface PrintOptions {
  cloneDocument?: (element: HTMLElement) => HTMLElement;
  title?: string;
  extraCss?: string;
  closeAfterPrint?: boolean;
}

function withExtension(fileName: string, extension: string): string {
  const normalizedExtension = extension.startsWith(".") ? extension : `.${extension}`;
  return fileName.toLowerCase().endsWith(normalizedExtension)
    ? fileName
    : `${fileName}${normalizedExtension}`;
}

function sanitizeSheetName(name: string): string {
  const sanitized = name.replace(/[\\/?*\[\]:]/g, "-").trim();
  return (sanitized || "التقرير").slice(0, 31);
}

function normalizeExcelValue(value: unknown): string | number | boolean | Date {
  if (value === null || value === undefined) return "";
  if (value instanceof Date || ["string", "number", "boolean"].includes(typeof value)) {
    return value as string | number | boolean | Date;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function recordFromUnknown<T>(row: T): Record<string, unknown> {
  if (typeof row !== "object" || row === null) return { القيمة: String(row) };
  return row as Record<string, ExcelCellValue>;
}

/**
 * Safari may resolve a foreign-object capture successfully while returning an
 * entirely white canvas. Sample a small copy so we never save that result as a
 * misleading, blank PDF.
 */
function canvasHasVisibleContent(canvas: HTMLCanvasElement): boolean {
  const sample = document.createElement("canvas");
  sample.width = Math.min(64, canvas.width);
  sample.height = Math.min(64, canvas.height);
  const context = sample.getContext("2d", { willReadFrequently: true });
  if (!context) return true;

  try {
    context.drawImage(canvas, 0, 0, sample.width, sample.height);
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3];
      if (alpha > 8 && (pixels[index] < 248 || pixels[index + 1] < 248 || pixels[index + 2] < 248)) {
        return true;
      }
    }
    return false;
  } catch {
    // A CORS-tainted canvas cannot be sampled, but it can still be exported.
    return true;
  } finally {
    sample.width = 0;
    sample.height = 0;
  }
}

/**
 * يصدّر الصفوف المرئية فقط إلى Excel. مرّر البيانات المفلترة لهذه الدالة،
 * ويمكن تحديد أعمدة وعناوين عربية مستقلة عن مفاتيح البيانات.
 */
export async function exportToExcel<T>(
  rows: readonly T[],
  {
    fileName = "تقرير-مرصد.xlsx",
    sheetName = "التقرير",
    columns,
    title = "تقرير مِرصد",
    creator = "مِرصد",
    summarySheetName = "ملخص التقرير",
    generatedAt = new Date(),
    metadata = [],
  }: ExcelExportOptions<T> = {},
): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("تصدير Excel متاح من المتصفح فقط.");
  }

  const { Workbook } = await import("exceljs");
  const records: Record<string, string | number | boolean | Date>[] = columns
    ? rows.map((row, index) =>
        Object.fromEntries(
          columns.map((column) => {
            const value = column.value
              ? column.value(row, index)
              : column.key
                ? recordFromUnknown(row)[String(column.key)]
                : "";
            return [column.header, normalizeExcelValue(value)];
          }),
        ),
      )
    : rows.map((row) =>
        Object.fromEntries(
          Object.entries(recordFromUnknown(row)).map(([key, value]) => [
            key,
            normalizeExcelValue(value),
          ]),
        ),
      );

  const headers = columns?.map((column) => column.header) ?? Object.keys(records[0] ?? {});
  const widths = headers.map((header, columnIndex) => {
    const explicitWidth = columns?.[columnIndex]?.width;
    if (explicitWidth) return explicitWidth;

    const longestValue = records.reduce((longest, record) => {
      const length = String(record[header] ?? "").length;
      return Math.max(longest, length);
    }, header.length);
    return Math.min(Math.max(longestValue + 3, 12), 48);
  });

  const workbook = new Workbook();
  workbook.creator = creator;
  workbook.title = title;
  workbook.created = generatedAt;
  workbook.modified = generatedAt;

  const summaryWorksheet = workbook.addWorksheet(sanitizeSheetName(summarySheetName), {
    views: [{ rightToLeft: true, showGridLines: false }],
    pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1 },
  });
  summaryWorksheet.columns = [{ width: 28 }, { width: 56 }];
  summaryWorksheet.mergeCells("A1:B1");
  const summaryTitleCell = summaryWorksheet.getCell("A1");
  summaryTitleCell.value = title;
  summaryTitleCell.font = { bold: true, size: 18, color: { argb: "FFFFFFFF" } };
  summaryTitleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF123F5D" } };
  summaryTitleCell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
  summaryWorksheet.getRow(1).height = 36;

  const summaryHeaderRow = summaryWorksheet.getRow(3);
  summaryHeaderRow.values = ["البيان", "القيمة"];
  summaryHeaderRow.height = 24;
  summaryHeaderRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FF123F5D" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF3FF" } };
    cell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
  });

  const summaryItems = [
    ...metadata,
    { label: "تاريخ ووقت إنشاء التقرير", value: generatedAt },
  ];
  summaryItems.forEach((item) => {
    const row = summaryWorksheet.addRow([item.label, normalizeExcelValue(item.value)]);
    row.height = 23;
    row.eachCell((cell, columnNumber) => {
      cell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl", wrapText: true };
      if (columnNumber === 1) cell.font = { bold: true, color: { argb: "FF475569" } };
      if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd hh:mm";
    });
  });

  const worksheet = workbook.addWorksheet(sanitizeSheetName(sheetName), {
    views: [{ rightToLeft: true, showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1 },
  });
  worksheet.columns = widths.map((width, index) => ({ key: `column_${index}`, width }));

  if (headers.length > 0) {
    worksheet.mergeCells(1, 1, 1, headers.length);
    const titleCell = worksheet.getCell(1, 1);
    titleCell.value = title;
    titleCell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
    titleCell.font = { bold: true, size: 16, color: { argb: "FF123F5D" } };
    worksheet.getRow(1).height = 30;

    const headerRow = worksheet.getRow(2);
    headerRow.values = headers;
    headerRow.height = 24;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF123F5D" } };
      cell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl" };
    });

    records.forEach((record) => {
      const row = worksheet.addRow(headers.map((header) => record[header]));
      row.eachCell((cell) => {
        cell.alignment = { horizontal: "right", vertical: "middle", readingOrder: "rtl", wrapText: true };
        if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd";
      });
    });
    worksheet.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: Math.max(2, records.length + 2), column: headers.length },
    };
    worksheet.views = [{ state: "frozen", ySplit: 2, rightToLeft: true }];
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([new Uint8Array(buffer as ArrayBuffer)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = downloadUrl;
  anchor.download = withExtension(fileName, ".xlsx");
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(downloadUrl);
}

/**
 * ينسخ سطح التقرير وحده إلى مساحة معزولة ثم يلتقطه، لذلك لا تدخل القائمة
 * الجانبية أو أدوات الصفحة في الملف، وتبقى الخطوط العربية واتجاه RTL مطابقين
 * للمعاينة. يدعم التقارير التي تمتد على عدة صفحات.
 */
export async function exportElementToPdf(
  element: HTMLElement,
  {
    fileName = "تقرير-مرصد.pdf",
    orientation = "landscape",
    pageFormat = "a4",
    margin = 8,
    scale = 2,
    backgroundColor = "#FFFFFF",
    imageQuality = 0.96,
    onProgress,
    cloneDocument,
  }: PdfExportOptions = {},
): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("تصدير PDF متاح من المتصفح فقط.");
  }
  if (!element) throw new Error("تعذر العثور على محتوى التقرير المطلوب تصديره.");

  const documentSnapshot = cloneDocument?.(element);
  onProgress?.("preparing");
  await waitForImages(element);
  await document.fonts?.ready;
  // Give Safari one paint after web fonts and chart SVGs are ready.
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas-pro"),
    import("jspdf"),
  ]);

  // A fixed report canvas keeps the official layout stable even when the user
  // exports from a phone or a narrow browser window.
  const sourceWidth = Math.max(element.scrollWidth, element.clientWidth, 1180);
  const exportHost = document.createElement("div");
  exportHost.dataset.pdfExportHost = "true";
  Object.assign(exportHost.style, {
    position: "fixed",
    insetInlineStart: "-100000px",
    top: "0",
    width: `${sourceWidth}px`,
    background: backgroundColor,
    zIndex: "-1",
  });
  const isolatedReport = documentSnapshot ?? element.cloneNode(true) as HTMLElement;
  isolatedReport.dataset.pdfRendering = "true";
  isolatedReport.style.width = `${sourceWidth}px`;
  isolatedReport.style.maxWidth = "none";
  isolatedReport.style.margin = "0";
  isolatedReport.querySelectorAll<HTMLElement>("[data-pdf-hidden]").forEach((node) => node.remove());
  exportHost.appendChild(isolatedReport);
  document.body.appendChild(exportHost);

  let canvas: HTMLCanvasElement;
  let keepTogetherRanges: Array<{ start: number; end: number }> = [];
  try {
    await waitForImages(isolatedReport);
    const reportRect = isolatedReport.getBoundingClientRect();
    keepTogetherRanges = Array.from(
      isolatedReport.querySelectorAll<HTMLElement>("[data-pdf-keep-together]"),
    ).map((node) => {
      const nodeRect = node.getBoundingClientRect();
      return {
        start: Math.max(0, nodeRect.top - reportRect.top),
        end: Math.max(0, nodeRect.bottom - reportRect.top),
      };
    });
    onProgress?.("capturing");
    canvas = await html2canvas(isolatedReport, {
      scale,
      useCORS: true,
      allowTaint: false,
      // html2canvas-pro understands Tailwind 4's oklch/oklab/color() values.
      foreignObjectRendering: false,
      logging: false,
      backgroundColor,
      scrollX: 0,
      scrollY: 0,
      width: Math.max(isolatedReport.scrollWidth, isolatedReport.clientWidth),
      height: Math.max(isolatedReport.scrollHeight, isolatedReport.clientHeight),
      windowWidth: sourceWidth,
      windowHeight: Math.max(isolatedReport.scrollHeight, isolatedReport.clientHeight),
      onclone: (clonedDocument) => {
        clonedDocument.documentElement.setAttribute("dir", "rtl");
        clonedDocument.documentElement.setAttribute("lang", "ar");
        clonedDocument.body.style.background = backgroundColor;
        clonedDocument.body.style.margin = "0";
      },
    });
  } finally {
    exportHost.remove();
  }

  const pdf = new jsPDF({
    orientation,
    unit: "mm",
    format: pageFormat,
    compress: true,
  });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const safeMargin = Math.min(
    Math.max(0, margin),
    Math.max(0, Math.min(pageWidth, pageHeight) / 2 - 1),
  );
  const printableWidth = pageWidth - safeMargin * 2;
  const printableHeight = pageHeight - safeMargin * 2;
  if (canvas.width === 0 || canvas.height === 0) {
    throw new Error("محتوى التقرير غير ظاهر أو أبعاده غير صالحة للتصدير.");
  }
  if (!canvasHasVisibleContent(canvas)) {
    throw new Error("تعذر التقاط محتوى التقرير. حدّث الصفحة ثم حاول التصدير مجددًا.");
  }

  const imageWidth = printableWidth;
  const pixelsPerPage = Math.max(
    1,
    Math.floor((printableHeight * canvas.width) / printableWidth),
  );
  const cssToCanvasScale = canvas.width / sourceWidth;
  const protectedRanges = keepTogetherRanges.map((range) => ({
    start: Math.floor(range.start * cssToCanvasScale),
    end: Math.ceil(range.end * cssToCanvasScale),
  }));
  const pageSlices: Array<{ sourceY: number; sliceHeight: number }> = [];
  let nextSourceY = 0;
  while (nextSourceY < canvas.height) {
    let intendedEnd = Math.min(nextSourceY + pixelsPerPage, canvas.height);
    if (intendedEnd < canvas.height) {
      const intersectedRange = protectedRanges.find(
        (range) => range.start < intendedEnd && range.end > intendedEnd,
      );
      if (
        intersectedRange &&
        intersectedRange.start - nextSourceY > pixelsPerPage * 0.3
      ) {
        intendedEnd = intersectedRange.start;
      }
    }
    if (intendedEnd <= nextSourceY) {
      intendedEnd = Math.min(nextSourceY + pixelsPerPage, canvas.height);
    }
    pageSlices.push({ sourceY: nextSourceY, sliceHeight: intendedEnd - nextSourceY });
    nextSourceY = intendedEnd;
  }
  const pageCount = pageSlices.length;

  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    if (pageIndex > 0) pdf.addPage(pageFormat, orientation);
    const { sourceY, sliceHeight } = pageSlices[pageIndex];
    const pageCanvas = document.createElement("canvas");
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeight;
    const pageContext = pageCanvas.getContext("2d");
    if (!pageContext) throw new Error("تعذر تجهيز صفحات ملف PDF.");
    pageContext.fillStyle = backgroundColor;
    pageContext.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
    pageContext.drawImage(
      canvas,
      0,
      sourceY,
      canvas.width,
      sliceHeight,
      0,
      0,
      canvas.width,
      sliceHeight,
    );
    const pageImageHeight = (sliceHeight * imageWidth) / canvas.width;
    const pageImage = pageCanvas.toDataURL("image/jpeg", imageQuality);
    pdf.addImage(
      pageImage,
      "JPEG",
      safeMargin,
      safeMargin,
      imageWidth,
      pageImageHeight,
      undefined,
      "FAST",
    );
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`${pageIndex + 1} / ${pageCount}`, pageWidth / 2, pageHeight - 3, {
      align: "center",
    });
    pageCanvas.width = 0;
    pageCanvas.height = 0;
  }

  onProgress?.("saving");
  pdf.save(withExtension(fileName, ".pdf"));
}

function waitForImages(root: Document | HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  return Promise.all(
    images.map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
      });
    }),
  ).then(() => undefined);
}

/** يطبع عنصر التقرير وحده في نافذة RTL مع نسخ أنماط الصفحة الحالية. */
export async function printElement(
  element: HTMLElement,
  {
    title = "تقرير مِرصد",
    extraCss = "",
    closeAfterPrint = true,
    cloneDocument,
  }: PrintOptions = {},
): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("الطباعة متاحة من المتصفح فقط.");
  }
  if (!element) throw new Error("تعذر العثور على محتوى التقرير المطلوب طباعته.");

  const printWindow = window.open("", "_blank", "width=1200,height=800");
  if (!printWindow) {
    throw new Error("تعذر فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم حاول مجددًا.");
  }
  printWindow.opener = null;

  const printDocument = printWindow.document;
  printDocument.open();
  printDocument.write("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head></head><body></body></html>");
  printDocument.close();
  printDocument.title = title;

  document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]').forEach((node) => {
    printDocument.head.appendChild(node.cloneNode(true));
  });

  const printStyles = printDocument.createElement("style");
  printStyles.textContent = `
    html, body { direction: rtl; background: white !important; color: #1F2937; }
    body { margin: 0; padding: 12mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    [data-print-hidden], .print\\:hidden { display: none !important; }
    @page { size: auto; margin: 10mm; }
    ${extraCss}
  `;
  printDocument.head.appendChild(printStyles);

  const printableContent = cloneDocument?.(element) ?? element.cloneNode(true) as HTMLElement;
  printableContent.setAttribute("dir", "rtl");
  printDocument.body.appendChild(printableContent);

  await waitForImages(printDocument);
  await printDocument.fonts?.ready;
  printWindow.focus();

  if (closeAfterPrint) {
    printWindow.addEventListener("afterprint", () => printWindow.close(), { once: true });
  }
  printWindow.print();
}

// أسماء بديلة واضحة عند استخدامها في صفحات التقارير.
export const exportReportToExcel = exportToExcel;
export const exportReportToPdf = exportElementToPdf;
export const printReport = printElement;
