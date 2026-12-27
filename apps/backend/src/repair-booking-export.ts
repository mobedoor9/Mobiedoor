import { strToU8, zipSync } from "fflate";

export type RepairBookingExportRow = {
  bookingReference: string;
  customerName: string;
  phoneNumber: string;
  deviceBrand: string;
  deviceModel: string;
  repairIssue: string;
  issueDescription: string | null;
  customerAddress: string;
  preferredAppointmentDate: Date;
  preferredAppointmentTime: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

const headers = [
  "Booking reference",
  "Customer name",
  "Mobile number",
  "Device brand",
  "Device model",
  "Repair issue",
  "Description",
  "Service address",
  "Preferred appointment date",
  "Preferred time slot",
  "Booking status",
  "Created date",
  "Last updated date",
] as const;

function csvCell(value: string) {
  let text = /^[\s]*[=+\-@]/u.test(value) ? `'${value}` : value;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function rowsToValues(bookings: readonly RepairBookingExportRow[]) {
  return [
    headers,
    ...bookings.map(booking => [
      booking.bookingReference,
      booking.customerName,
      booking.phoneNumber,
      booking.deviceBrand,
      booking.deviceModel,
      booking.repairIssue,
      booking.issueDescription ?? "",
      booking.customerAddress,
      booking.preferredAppointmentDate.toISOString().slice(0, 10),
      booking.preferredAppointmentTime,
      booking.status,
      booking.createdAt.toISOString(),
      booking.updatedAt.toISOString(),
    ]),
  ];
}

export function createRepairBookingCsv(bookings: readonly RepairBookingExportRow[]) {
  return `\ufeff${rowsToValues(bookings).map(row => row.map(csvCell).join(",")).join("\r\n")}`;
}

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&apos;",
  })[character] ?? character);
}

function columnName(index: number) {
  let name = "";
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + (value - 1) % 26) + name;
  }
  return name;
}

export function createRepairBookingXlsx(bookings: readonly RepairBookingExportRow[]) {
  const data = rowsToValues(bookings);
  const sheetRows = data.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) =>
      `<c r="${columnName(columnIndex)}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`,
    ).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  const files = {
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    "xl/workbook.xml": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Repair requests" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`),
  };
  return Buffer.from(zipSync(files));
}
