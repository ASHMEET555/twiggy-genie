export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let current = "";
  let row: string[] = [];
  let inQuotes = false;

  const pushCell = () => {
    row.push(current);
    current = "";
  };

  const pushRow = () => {
    if (row.length === 1 && row[0] === "") {
      row = [];
      return;
    }
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (inQuotes) {
      if (char === '"' && next === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      pushCell();
      continue;
    }
    if (char === "\n") {
      pushCell();
      pushRow();
      continue;
    }
    if (char === "\r") {
      continue;
    }
    current += char;
  }
  if (current.length > 0 || row.length > 0) {
    pushCell();
    pushRow();
  }

  const header = rows[0];
  if (!header) {
    return [];
  }
  return rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    header.forEach((key, cellIndex) => {
      record[key] = cells[cellIndex] ?? "";
    });
    return record;
  });
}

export function parseCsvBoolean(value: string): boolean {
  if (value === "True" || value === "true") {
    return true;
  }
  if (value === "False" || value === "false") {
    return false;
  }
  throw new Error(`Invalid CSV boolean: ${value}`);
}

export function parseCsvAllergens(value: string): string[] {
  if (value.trim() === "") {
    return [];
  }
  return value
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
}
