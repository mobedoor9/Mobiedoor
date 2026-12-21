
const fs = require("fs");
const path = require("path");

const dir = "C:\\Users\\mural\\Downloads\\MobiedoorBackup-Dec21\\Decompressed";

const tables = {
  users: 8,
  products: 19,
  activity_logs: 7,
  contact_enquiries: 8,
  initial_setup_state: 2,
  inventory_adjustments: 7,
  partnership_enquiries: 10,
  sessions: 5
};

function validateSQL(sql, expectedColumns) {
  const start = sql.search(/\bVALUES\b/i);
  if (start < 0) throw new Error("VALUES clause missing");

  let rows = 0;
  let columns = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let inTuple = false;

  for (let i = start + 6; i < sql.length; i++) {
    const c = sql[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === "'") {
        if (sql[i + 1] === "'") i++;
        else inString = false;
      }
      continue;
    }

    if (c === "'") {
      inString = true;
    } else if (c === "(") {
      if (depth === 0) {
        inTuple = true;
        columns = 1;
      }
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth < 0) throw new Error("Unbalanced parentheses");

      if (depth === 0 && inTuple) {
        rows++;
        if (columns !== expectedColumns) {
          throw new Error(
            `Row ${rows}: found ${columns} values, expected ${expectedColumns}`
          );
        }
        inTuple = false;
      }
    } else if (c === "," && depth === 1) {
      columns++;
    }
  }

  if (inString || depth !== 0) {
    throw new Error("Malformed SQL or unclosed string");
  }

  return rows;
}

let total = 0;
let failed = false;

for (const [table, expectedColumns] of Object.entries(tables)) {
  const file = path.join(
    dir,
    `mobiedoor.${table}.0000000010000.sql`
  );

  try {
    const sql = fs.readFileSync(file, "utf8");
    const rows = validateSQL(sql, expectedColumns);

    console.log(
      `${table}: PASS - ${rows} rows, ${expectedColumns} columns each`
    );
    total += rows;
  } catch (error) {
    failed = true;
    console.error(`${table}: FAIL - ${error.message}`);
  }
}

console.log(`\nTotal validated rows: ${total}`);

if (failed) {
  console.error("VALIDATION FAILED - DO NOT IMPORT");
  process.exitCode = 1;
} else {
  console.log("STRUCTURAL VALIDATION PASSED");
}

