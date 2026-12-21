const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

const BACKUP_DIR =
  "C:\\Users\\mural\\Downloads\\MobiedoorBackup-Dec21\\Decompressed";

const SCHEMA_FILE = path.join(
  __dirname, "..", "prisma", "postgres", "schema.prisma"
);

const TABLES = {
  users: {
    source: [
      "id", "name", "email", "password_hash",
      "role", "created_at", "updated_at", "is_active"
    ],
    target: [
      "id", "name", "email", "password_hash",
      "role", "is_active", "created_at", "updated_at"
    ],
    bool: ["is_active"],
    enums: { role: "UserRole" }
  },

  products: {
    source: [
      "id", "name", "slug", "brand", "model", "description",
      "price_in_paise", "original_price_in_paise", "condition",
      "category", "stock_quantity", "warranty_months",
      "specifications", "image_urls", "is_published",
      "created_at", "updated_at", "availability", "sku"
    ],
    target: [
      "id", "name", "slug", "sku", "brand", "model",
      "description", "price_in_paise", "original_price_in_paise",
      "condition", "category", "stock_quantity", "availability",
      "warranty_months", "specifications", "image_urls",
      "is_published", "created_at", "updated_at"
    ],
    bool: ["is_published"],
    json: ["specifications", "image_urls"],
    enums: {
      condition: "ProductCondition",
      availability: "ProductAvailability"
    }
  },

  activity_logs: {
    source: [
      "id", "user_id", "action", "entity",
      "entity_id", "metadata", "created_at"
    ],
    target: [
      "id", "user_id", "action", "entity",
      "entity_id", "metadata", "created_at"
    ],
    json: ["metadata"]
  },

  contact_enquiries: {
    source: [
      "id", "name", "email", "phone_number",
      "message", "created_at", "admin_notes", "status"
    ],
    target: [
      "id", "name", "email", "phone_number",
      "message", "created_at", "status", "admin_notes"
    ],
    enums: { status: "EnquiryStatus" }
  },

  initial_setup_state: {
    source: ["id", "completed_at"],
    target: ["id", "completed_at"]
  },

  inventory_adjustments: {
    source: [
      "id", "product_id", "user_id", "quantity",
      "reason", "created_at", "stock_quantity_after"
    ],
    target: [
      "id", "product_id", "user_id", "quantity",
      "stock_quantity_after", "reason", "created_at"
    ]
  },

  partnership_enquiries: {
    source: [
      "id", "company_name", "contact_name", "email",
      "phone_number", "city", "message", "created_at",
      "admin_notes", "status"
    ],
    target: [
      "id", "company_name", "contact_name", "email",
      "phone_number", "city", "message", "created_at",
      "status", "admin_notes"
    ],
    enums: { status: "EnquiryStatus" }
  }
};

function parseSQL(sql, expectedColumns) {
  const match = sql.match(/\bVALUES\b/i);
  if (!match) throw new Error("VALUES clause missing");

  let i = match.index + match[0].length;
  const rows = [];

  function spaces() {
    while (/\s/.test(sql[i] || " ")) i++;
  }

  function value() {
    spaces();

    if (sql[i] === "'") {
      i++;
      let out = "";

      while (i < sql.length) {
        const c = sql[i++];

        if (c === "\\") {
          if (i >= sql.length) throw new Error("Incomplete escape");
          const next = sql[i++];
          const escapes = {
            "0": "\0", "b": "\b", "n": "\n",
            "r": "\r", "t": "\t", "Z": "\x1a",
            "'": "'", '"': '"', "\\": "\\"
          };
          out += Object.prototype.hasOwnProperty.call(escapes, next)
            ? escapes[next] : next;
          continue;
        }

        if (c === "'") {
          if (sql[i] === "'") {
            out += "'";
            i++;
            continue;
          }
          return out;
        }

        out += c;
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

    if (/^NULL$/i.test(token)) return null;
    if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);

    throw new Error("Unsupported SQL value: " + token);
  }

  while (i < sql.length) {
    spaces();
    if (sql[i] === ";") break;
    if (sql[i] === ",") { i++; continue; }

    if (sql[i] !== "(") {
      throw new Error("Unexpected SQL content at position " + i);
    }

    i++;
    const row = [];

    while (true) {
      row.push(value());
      spaces();

      if (sql[i] === ",") { i++; continue; }
      if (sql[i] === ")") { i++; break; }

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
  const schema = fs.readFileSync(SCHEMA_FILE, "utf8");
  const enums = {};

  for (const block of schema.matchAll(
    /^\s*enum\s+(\w+)\s*\{([^}]*)\}/gm
  )) {
    enums[block[1]] = block[2]
      .split(/\r?\n/)
      .map(x => x.trim())
      .filter(x => x && !x.startsWith("//") && !x.startsWith("@@"))
      .map(x => x.split(/\s+/)[0]);
  }

  return enums;
}

function loadData(enums) {
  const data = {};

  for (const [table, config] of Object.entries(TABLES)) {
    const file = path.join(
      BACKUP_DIR,
      `mobiedoor.${table}.0000000010000.sql`
    );

    const rows = parseSQL(
      fs.readFileSync(file, "utf8"),
      config.source.length
    );

    data[table] = rows.map((values, rowIndex) => {
      const obj = Object.fromEntries(
        config.source.map((column, i) => [column, values[i]])
      );

      for (const column of config.bool || []) {
        const v = obj[column];
        if (v !== 0 && v !== 1 && v !== false && v !== true) {
          throw new Error(`${table} row ${rowIndex + 1}: invalid boolean ${column}`);
        }
        obj[column] = Boolean(v);
      }
      for (const column of config.json || []) {
        // SQL NULL should remain SQL NULL in PostgreSQL.
        if (obj[column] === null) {
          continue;
        }

        if (typeof obj[column] !== "string") {
          throw new Error(
            `${table} row ${rowIndex + 1}: ${column} must contain JSON text`
          );
        }

        try {
          // Keep JSON as serialized text for node-postgres. This is important
          // for scalar JSON values (especially JSON strings), which otherwise
          // may be sent as plain text instead of valid JSON.
          obj[column] = JSON.stringify(JSON.parse(obj[column]));
        } catch {
          throw new Error(
            `${table} row ${rowIndex + 1}: invalid JSON in ${column}`
          );
        }
      }
      for (const [column, enumName] of Object.entries(config.enums || {})) {
        if (!enums[enumName] || !enums[enumName].includes(obj[column])) {
          throw new Error(
            `${table} row ${rowIndex + 1}: invalid ${enumName} value in ${column}`
          );
        }
      }

      for (const column of config.target) {
        if (obj[column] === undefined) {
          throw new Error(`${table} row ${rowIndex + 1}: missing ${column}`);
        }
      }

      return obj;
    });

    console.log(`${table}: loaded ${rows.length} records`);
  }

  return data;
}

function validateRelationships(data) {
  const userIds = new Set(data.users.map(x => x.id));
  const productIds = new Set(data.products.map(x => x.id));

  for (const row of data.activity_logs) {
    if (row.user_id && !userIds.has(row.user_id)) {
      throw new Error("activity_logs contains an unknown user reference");
    }
  }

  for (const row of data.inventory_adjustments) {
    if (!userIds.has(row.user_id)) {
      throw new Error("inventory_adjustments contains an unknown user reference");
    }
    if (!productIds.has(row.product_id)) {
      throw new Error("inventory_adjustments contains an unknown product reference");
    }
  }
}

async function main() {
  const commit = process.argv.includes("--commit");

  if (!process.env.DIRECT_URL) {
    throw new Error("DIRECT_URL is not configured");
  }

  const enums = loadEnums();
  const data = loadData(enums);
  validateRelationships(data);

  const client = new Client({
    connectionString: process.env.DIRECT_URL,
    connectionTimeoutMillis: 15000
  });

  await client.connect();

  try {
    const counts = {};

    for (const table of Object.keys(TABLES)) {
      const result = await client.query(
        `SELECT COUNT(*)::int AS count FROM public."${table}"`
      );
      counts[table] = result.rows[0].count;
    }

    const nonEmpty = Object.entries(counts)
      .filter(([, count]) => count !== 0);

    if (nonEmpty.length) {
      throw new Error(
        "STOP: destination tables are not empty: " +
        nonEmpty.map(([t, n]) => `${t}=${n}`).join(", ")
      );
    }

    console.log("\nAll destination tables are empty.");
    console.log("Old sessions are excluded: live TiDB has zero sessions.");

    const total = Object.values(data).reduce(
      (sum, rows) => sum + rows.length, 0
    );

    console.log(`Validated records ready: ${total}`);

    if (!commit) {
      console.log("\nDRY RUN PASSED. No records were inserted.");
      console.log("To import later, use the explicit --commit flag.");
      return;
    }

    await client.query("BEGIN");

    try {
      for (const [table, config] of Object.entries(TABLES)) {
        const rows = data[table];

        for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
          const row = rows[rowIndex];
          const values = config.target.map(column => row[column]);
          const columns = config.target
            .map(column => `"${column}"`)
            .join(", ");

          const placeholders = values
            .map((_, index) => `$${index + 1}`)
            .join(", ");

          try {
            await client.query(
              `INSERT INTO public."${table}" (${columns}) VALUES (${placeholders})`,
              values
            );
          } catch (error) {
            const jsonDiagnostics = (config.json || []).map(column => {
              const value = row[column];
              return `${column}=${JSON.stringify(value)} (JS type: ${value === null ? "null" : typeof value})`;
            }).join("; ") || "none";

            throw new Error(
              `Insert failed at ${table}, row ${rowIndex + 1}, id=${row.id ?? "n/a"}. ` +
              `JSON fields: ${jsonDiagnostics}. ` +
              `PostgreSQL: ${error.message}. ` +
              `Detail: ${error.detail || "none"}. Code: ${error.code || "unknown"}`
            );
          }
        }

        console.log(`${table}: inserted ${rows.length}`);
      }

      for (const table of Object.keys(TABLES)) {
        const result = await client.query(
          `SELECT COUNT(*)::int AS count FROM public."${table}"`
        );

        if (result.rows[0].count !== data[table].length) {
          throw new Error(`Post-import count mismatch in ${table}`);
        }
      }

      await client.query("COMMIT");
      console.log("\nIMPORT COMMITTED AND ROW COUNTS VERIFIED.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("\nIMPORTER STOPPED:", error.message);
  process.exitCode = 1;
});
