
const fs = require("fs");
const path = require("path");

const backupDir =
  "C:\\Users\\mural\\Downloads\\MobiedoorBackup-Dec21\\Decompressed";

const schemaFile = path.join(
  __dirname,
  "..",
  "prisma",
  "postgres",
  "schema.prisma"
);

// Original TiDB column order
const tables = {
  users: [
    "id", "name", "email", "password_hash",
    "role", "created_at", "updated_at", "is_active"
  ],
  products: [
    "id", "name", "slug", "brand", "model", "description",
    "price_in_paise", "original_price_in_paise", "condition",
    "category", "stock_quantity", "warranty_months",
    "specifications", "image_urls", "is_published",
    "created_at", "updated_at", "availability", "sku"
  ],
  activity_logs: [
    "id", "user_id", "action", "entity",
    "entity_id", "metadata", "created_at"
  ],
  contact_enquiries: [
    "id", "name", "email", "phone_number",
    "message", "created_at", "admin_notes", "status"
  ],
  initial_setup_state: ["id", "completed_at"],
  inventory_adjustments: [
    "id", "product_id", "user_id", "quantity",
    "reason", "created_at", "stock_quantity_after"
  ],
  partnership_enquiries: [
    "id", "company_name", "contact_name", "email",
    "phone_number", "city", "message", "created_at",
    "admin_notes", "status"
  ],
  sessions: [
    "id", "token_hash", "user_id", "expires_at", "created_at"
  ]
};

function parseSQL(sql, expectedColumns) {
  const match = sql.match(/\bVALUES\b/i);
  if (!match) throw new Error("VALUES clause missing");

  let i = match.index + match[0].length;
  const rows = [];

  function skipSpace() {
    while (i < sql.length && /\s/.test(sql[i])) i++;
  }

  function readValue() {
    skipSpace();

    if (sql[i] === "'") {
      i++;
      let value = "";

      while (i < sql.length) {
        const c = sql[i++];

        if (c === "\\") {
          if (i >= sql.length) throw new Error("Incomplete escape");
          const next = sql[i++];

          const escapes = {
            "0": "\0",
            "b": "\b",
            "n": "\n",
            "r": "\r",
            "t": "\t",
            "Z": "\x1a",
            "'": "'",
            '"': '"',
            "\\": "\\"
          };

          value += Object.prototype.hasOwnProperty.call(escapes, next)
            ? escapes[next]
            : next;
          continue;
        }

        if (c === "'") {
          if (sql[i] === "'") {
            value += "'";
            i++;
            continue;
          }
          return value;
        }

        value += c;
      }

      throw new Error("Unclosed SQL string");
    }

    const start = i;
    while (
      i < sql.length &&
      sql[i] !== "," &&
      sql[i] !== ")" &&
      !/\s/.test(sql[i])
    ) i++;

    const token = sql.slice(start, i).trim();

    if (!token) throw new Error("Empty SQL value");
    if (/^NULL$/i.test(token)) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);

    throw new Error("Unsupported SQL value: " + token);
  }

  while (i < sql.length) {
    skipSpace();

    if (sql[i] === ";") break;
    if (sql[i] === ",") {
      i++;
      continue;
    }

    if (sql[i] !== "(") {
      throw new Error("Expected row opening parenthesis at " + i);
    }

    i++;
    const row = [];

    while (true) {
      row.push(readValue());
      skipSpace();

      if (sql[i] === ",") {
        i++;
        continue;
      }

      if (sql[i] === ")") {
        i++;
        break;
      }

      throw new Error("Expected comma or closing parenthesis at " + i);
    }

    if (row.length !== expectedColumns) {
      throw new Error(
        `Row ${rows.length + 1}: ${row.length} values; expected ${expectedColumns}`
      );
    }

    rows.push(row);
  }

  return rows;
}

function loadEnums() {
  const schema = fs.readFileSync(schemaFile, "utf8");
  const enums = {};

  const blocks = schema.matchAll(
    /^\s*enum\s+(\w+)\s*\{([^}]*)\}/gm
  );

  for (const block of blocks) {
    const values = block[2]
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line =>
        line &&
        !line.startsWith("//") &&
        !line.startsWith("@@")
      )
      .map(line => line.split(/\s+/)[0]);

    enums[block[1]] = values;
  }

  return enums;
}

function isValidDate(value) {
  return value === null ||
    (typeof value === "string" &&
     !Number.isNaN(Date.parse(value)));
}

function validateJSON(value, label) {
  if (value === null) return;

  if (typeof value !== "string") {
    throw new Error(`${label} should be JSON text`);
  }

  try {
    JSON.parse(value);
  } catch {
    throw new Error(`${label} contains invalid JSON`);
  }
}

function validateEnum(value, enumName, enums, label) {
  if (value === null) return;

  if (!enums[enumName]) {
    throw new Error(`Enum ${enumName} not found in Prisma schema`);
  }

  if (!enums[enumName].includes(value)) {
    throw new Error(
      `${label}: value does not match PostgreSQL enum ${enumName}`
    );
  }
}

function makeObjects(table, rows) {
  return rows.map(row =>
    Object.fromEntries(
      tables[table].map((column, index) => [column, row[index]])
    )
  );
}

function validateData(data, enums) {
  const errors = [];

  const users = data.users;
  const products = data.products;

  const userIds = new Set(users.map(x => x.id));
  const productIds = new Set(products.map(x => x.id));

  for (const table of Object.keys(data)) {
    const seenIds = new Set();

    for (const row of data[table]) {
      if (row.id !== undefined && row.id !== null) {
        if (seenIds.has(row.id)) {
          errors.push(`${table}: duplicate ID detected`);
        }
        seenIds.add(row.id);
      }

      for (const key of ["created_at", "updated_at", "completed_at", "expires_at"]) {
        if (key in row && !isValidDate(row[key])) {
          errors.push(`${table}: invalid date in ${key}`);
        }
      }
    }
  }

  for (const user of users) {
    if (!user.id || !user.email) errors.push("users: missing ID or email");
    validateEnum(user.role, "UserRole", enums, "users.role");
    if (![0, 1, false, true].includes(user.is_active)) {
      errors.push("users: invalid is_active value");
    }
  }

  for (const product of products) {
    if (!product.id || !product.name) {
      errors.push("products: missing ID or name");
    }

    validateEnum(product.condition, "ProductCondition", enums, "products.condition");
    validateEnum(product.availability, "ProductAvailability", enums, "products.availability");

    validateJSON(product.specifications, "products.specifications");
    validateJSON(product.image_urls, "products.image_urls");

    if (![0, 1, false, true].includes(product.is_published)) {
      errors.push("products: invalid is_published value");
    }
  }

  for (const log of data.activity_logs) {
    validateJSON(log.metadata, "activity_logs.metadata");
    if (log.user_id && !userIds.has(log.user_id)) {
      errors.push("activity_logs: user reference not found");
    }
  }

  for (const row of data.sessions) {
    if (row.user_id && !userIds.has(row.user_id)) {
      errors.push("sessions: user reference not found");
    }
  }

  for (const row of data.inventory_adjustments) {
    if (row.product_id && !productIds.has(row.product_id)) {
      errors.push("inventory_adjustments: product reference not found");
    }
    if (row.user_id && !userIds.has(row.user_id)) {
      errors.push("inventory_adjustments: user reference not found");
    }
  }

  for (const table of ["contact_enquiries", "partnership_enquiries"]) {
    for (const row of data[table]) {
      validateEnum(row.status, "EnquiryStatus", enums, `${table}.status`);
    }
  }

  return errors;
}

function main() {
  const data = {};
  let total = 0;
  let failed = false;

  console.log("Starting read-only TiDB backup validation...\n");

  const enums = loadEnums();

  for (const [table, columns] of Object.entries(tables)) {
    const file = path.join(
      backupDir,
      `mobiedoor.${table}.0000000010000.sql`
    );

    try {
      const sql = fs.readFileSync(file, "utf8");
      const rows = parseSQL(sql, columns.length);
      data[table] = makeObjects(table, rows);
      total += rows.length;

      console.log(`${table}: PARSED - ${rows.length} rows`);
    } catch (error) {
      failed = true;
      console.error(`${table}: FAILED - ${error.message}`);
    }
  }

  console.log(`\nTotal parsed rows: ${total}`);

  if (failed || Object.keys(data).length !== 8) {
    console.error("\nPARSING FAILED - DO NOT IMPORT");
    process.exitCode = 1;
    return;
  }

  const errors = validateData(data, enums);

  if (errors.length) {
    console.error("\nVALIDATION ERRORS:");
    for (const error of errors) console.error("- " + error);
    console.error("\nDO NOT IMPORT");
    process.exitCode = 1;
    return;
  }

  console.log("\nDATA VALIDATION PASSED");
  console.log("No database writes were performed.");
}

try {
  main();
} catch (error) {
  console.error("\nDRY RUN FAILED:", error.message);
  process.exitCode = 1;
}
