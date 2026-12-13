import { clearWorkspaceToken, getAccessToken } from './googleWorkspaceAuth';

export interface DriveSpreadsheetFile {
  id: string;
  name: string;
  modifiedTime: string;
  webViewLink: string;
}

export interface SheetTabMetadata {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetDetails {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetTabMetadata[];
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) {
    return match[1];
  }
  return trimmed;
}

function quoteSheetName(sheetTitle: string): string {
  return `'${sheetTitle.replace(/'/g, "''")}'`;
}

async function workspaceFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  if (!token) {
    throw new Error('Google Sheets session is not connected. Sign in with Google to continue.');
  }

  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });

  if (response.status === 401) {
    clearWorkspaceToken();
    throw new Error('Your Google session expired. Please reconnect with Google.');
  }

  if (!response.ok) {
    let message = `Google API request failed (${response.status}).`;
    try {
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (payload.error?.message) {
        message = payload.error.message;
      }
    } catch {
      // Keep generic HTTP error message.
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return {} as T;
  }

  return (await response.json()) as T;
}

export async function listDriveSpreadsheets(): Promise<DriveSpreadsheetFile[]> {
  const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  const fields = 'files(id,name,modifiedTime,webViewLink)';
  const url =
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}` +
    `&fields=${encodeURIComponent(fields)}` +
    `&orderBy=${encodeURIComponent('modifiedTime desc')}` +
    '&pageSize=30';

  const data = await workspaceFetch<{ files?: DriveSpreadsheetFile[] }>(url);
  return Array.isArray(data.files) ? data.files : [];
}

export async function getSpreadsheetDetails(
  rawIdOrUrl: string
): Promise<SpreadsheetDetails> {
  const spreadsheetId = extractSpreadsheetId(rawIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('Enter a valid Google Spreadsheet ID or URL.');
  }

  const fields =
    'spreadsheetId,spreadsheetUrl,properties.title,sheets.properties(sheetId,title,gridProperties)';
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=${encodeURIComponent(fields)}`;

  const data = await workspaceFetch<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(url);

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
    sheets: (data.sheets || []).map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title || 'Sheet1',
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties?.gridProperties?.columnCount ?? 26,
    })),
  };
}

export async function readSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  rangeSuffix = 'A1:Z200'
): Promise<string[][]> {
  const fullRange = `${quoteSheetName(sheetTitle)}!${rangeSuffix}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(fullRange)}`;

  const data = await workspaceFetch<{ values?: unknown[][] }>(url);
  if (!Array.isArray(data.values)) {
    return [];
  }
  return data.values.map((row) =>
    Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : []
  );
}

export async function createSpreadsheet(
  title: string,
  initialTabTitle: string
): Promise<SpreadsheetDetails> {
  const cleanTitle = title.trim() || 'Wayfare Travel Data';
  const cleanTab = initialTabTitle.trim() || 'Wayfare';

  const data = await workspaceFetch<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: cleanTitle },
      sheets: [{ properties: { title: cleanTab } }],
    }),
  });

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || cleanTitle,
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
    sheets: (data.sheets || []).map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title || cleanTab,
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties?.gridProperties?.columnCount ?? 26,
    })),
  };
}

export async function ensureSheetTab(
  spreadsheetId: string,
  desiredTabTitle: string
): Promise<SpreadsheetDetails> {
  const details = await getSpreadsheetDetails(spreadsheetId);
  const exists = details.sheets.some(
    (s) => s.title.toLowerCase() === desiredTabTitle.trim().toLowerCase()
  );
  if (exists) {
    return details;
  }

  await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: { title: desiredTabTitle.trim() },
            },
          },
        ],
      }),
    }
  );

  return getSpreadsheetDetails(spreadsheetId);
}

export async function writeRowsToSheet(
  spreadsheetId: string,
  sheetTitle: string,
  rows: (string | number)[][]
): Promise<number> {
  const safeSheet = quoteSheetName(sheetTitle);
  const clearRange = `${safeSheet}!A1:Z5000`;

  await workspaceFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(clearRange)}:clear`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );

  const writeRange = `${safeSheet}!A1`;
  const result = await workspaceFetch<{ updatedRows?: number }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  return result.updatedRows ?? rows.length;
}

export async function trashDriveSpreadsheet(spreadsheetId: string): Promise<void> {
  await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    }
  );
}
