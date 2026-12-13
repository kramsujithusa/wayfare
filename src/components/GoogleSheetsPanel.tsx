import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AdminContactRecord, AdminUserRecord } from '../services/adminService';
import {
  createSpreadsheet,
  ensureSheetTab,
  extractSpreadsheetId,
  getSpreadsheetDetails,
  listDriveSpreadsheets,
  readSheetValues,
  trashDriveSpreadsheet,
  writeRowsToSheet,
  type DriveSpreadsheetFile,
  type SpreadsheetDetails,
} from '../services/googleSheetsService';
import {
  clearWorkspaceToken,
  connectGoogleWorkspace,
  subscribeWorkspaceAuth,
} from '../services/googleWorkspaceAuth';
import {
  createUserSavedTrip,
  type CreateTripInput,
  type SavedTripRecord,
} from '../services/userTripsService';
import ConfirmActionModal from './ConfirmActionModal';
import GoogleSignInButton from './GoogleSignInButton';

type GoogleSheetsPanelProps =
  | {
      mode: 'traveller';
      trips: SavedTripRecord[];
      onTripsImported: () => Promise<void>;
    }
  | {
      mode: 'admin';
      contacts: AdminContactRecord[];
      users: AdminUserRecord[];
    };

type PendingMutation =
  | {
      kind: 'create_and_sync';
      spreadsheetTitle: string;
      tabTitle: string;
      datasetLabel: string;
      rows: (string | number)[][];
    }
  | {
      kind: 'sync_existing';
      spreadsheetId: string;
      spreadsheetTitle: string;
      tabTitle: string;
      datasetLabel: string;
      rows: (string | number)[][];
    }
  | {
      kind: 'create_blank';
      spreadsheetTitle: string;
      tabTitle: string;
    }
  | {
      kind: 'trash_sheet';
      spreadsheetId: string;
      spreadsheetTitle: string;
    };

function formatDateShort(iso: string): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '—';
  return new Date(parsed).toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function parseTripsFromSheetRows(rows: string[][]): CreateTripInput[] {
  if (rows.length === 0) return [];

  const firstRowLower = rows[0].map((c) => c.trim().toLowerCase());
  const hasHeader = firstRowLower.some(
    (cell) =>
      cell.includes('destination') ||
      cell.includes('origin') ||
      cell.includes('flight') ||
      cell.includes('hostel')
  );

  const findCol = (keywords: string[], fallbackIndex: number): number => {
    if (!hasHeader) return fallbackIndex;
    const idx = firstRowLower.findIndex((cell) =>
      keywords.some((kw) => cell.includes(kw))
    );
    return idx >= 0 ? idx : fallbackIndex;
  };

  const destIdx = findCol(['destination', 'city', 'place'], 0);
  const originIdx = findCol(['origin', 'from', 'airport'], 1);
  const flightIdx = findCol(['flight', 'airfare'], 2);
  const hostelIdx = findCol(['hostel', 'stay', 'hotel', 'night'], 3);
  const monthIdx = findCol(['target', 'month', 'window', 'date'], 4);
  const notesIdx = findCol(['note', 'comment', 'detail'], 5);

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const parsed: CreateTripInput[] = [];

  for (const row of dataRows) {
    const destination = (row[destIdx] ?? '').trim();
    if (!destination) continue;

    const rawOrigin = (row[originIdx] ?? 'LON').trim().toUpperCase();
    const originAirport =
      rawOrigin.length >= 2 ? rawOrigin.slice(0, 10) : 'LON';

    const parseUsd = (raw: string | undefined, fallback: number, max: number) => {
      const cleaned = (raw ?? '').replace(/[^0-9.]/g, '');
      const num = Number(cleaned);
      if (!cleaned || Number.isNaN(num) || num < 0) return fallback;
      return Math.min(Math.round(num), max);
    };

    parsed.push({
      destination: destination.slice(0, 100),
      originAirport,
      maxFlightUsd: parseUsd(row[flightIdx], 300, 10000),
      maxHostelUsd: parseUsd(row[hostelIdx], 25, 1000),
      targetMonth: (row[monthIdx] ?? '').trim().slice(0, 40),
      notes: (row[notesIdx] ?? '').trim().slice(0, 500),
    });
  }

  return parsed.slice(0, 50);
}

export default function GoogleSheetsPanel(props: GoogleSheetsPanelProps) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const [files, setFiles] = useState<DriveSpreadsheetFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [fileSearch, setFileSearch] = useState('');
  const [manualIdOrUrl, setManualIdOrUrl] = useState('');
  const [newSheetTitle, setNewSheetTitle] = useState(
    props.mode === 'admin'
      ? 'Wayfare Admin Export'
      : 'Wayfare Budget Routes'
  );

  const [selectedDetails, setSelectedDetails] =
    useState<SpreadsheetDetails | null>(null);
  const [selectedTab, setSelectedTab] = useState<string>('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [loadingSheet, setLoadingSheet] = useState(false);

  const [adminDataset, setAdminDataset] = useState<'contacts' | 'users'>(
    'contacts'
  );

  const [importingTrips, setImportingTrips] = useState(false);
  const [pendingMutation, setPendingMutation] =
    useState<PendingMutation | null>(null);
  const [mutating, setMutating] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    return subscribeWorkspaceAuth((token, email) => {
      setAccessToken(token);
      setGoogleEmail(email);
      if (!token) {
        setFiles([]);
        setSelectedDetails(null);
        setSelectedTab('');
        setSheetRows([]);
      }
    });
  }, []);

  const refreshFiles = useCallback(async () => {
    setLoadingFiles(true);
    setError(null);
    try {
      const list = await listDriveSpreadsheets();
      setFiles(list);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load Google Spreadsheets from Drive.'
      );
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    if (accessToken) {
      void refreshFiles();
    }
  }, [accessToken, refreshFiles]);

  const loadSpreadsheet = useCallback(
    async (idOrUrl: string, preferredTab?: string) => {
      setLoadingSheet(true);
      setError(null);
      try {
        const details = await getSpreadsheetDetails(idOrUrl);
        setSelectedDetails(details);
        const tabToLoad =
          preferredTab &&
          details.sheets.some((s) => s.title === preferredTab)
            ? preferredTab
            : details.sheets[0]?.title || '';
        setSelectedTab(tabToLoad);
        if (tabToLoad) {
          const values = await readSheetValues(details.spreadsheetId, tabToLoad);
          setSheetRows(values);
        } else {
          setSheetRows([]);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to open spreadsheet.'
        );
      } finally {
        setLoadingSheet(false);
      }
    },
    []
  );

  const handleSelectTab = async (tabTitle: string) => {
    if (!selectedDetails) return;
    setSelectedTab(tabTitle);
    setLoadingSheet(true);
    setError(null);
    try {
      const values = await readSheetValues(
        selectedDetails.spreadsheetId,
        tabTitle
      );
      setSheetRows(values);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to read sheet tab.'
      );
    } finally {
      setLoadingSheet(false);
    }
  };

  const handleConnectGoogle = async () => {
    setConnecting(true);
    setError(null);
    setNotice(null);
    try {
      await connectGoogleWorkspace();
      setNotice('Google Sheets connected for this session.');
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request'
      ) {
        setError('Google sign-in popup was closed before completing.');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to connect Google Sheets.'
        );
      }
    } finally {
      setConnecting(false);
    }
  };

  const buildExportPayload = (): {
    datasetLabel: string;
    defaultTab: string;
    defaultTitle: string;
    rows: (string | number)[][];
  } => {
    if (props.mode === 'traveller') {
      const header = [
        'Destination',
        'Origin Airport',
        'Max Flight ($)',
        'Max Hostel/Night ($)',
        'Target Window',
        'Status',
        'Notes',
      ];
      const body = props.trips.map((trip) => [
        trip.destination,
        trip.originAirport,
        trip.maxFlightUsd,
        trip.maxHostelUsd,
        trip.targetMonth || '',
        trip.status === 'booked' ? 'Booked' : 'Planning',
        trip.notes || '',
      ]);
      return {
        datasetLabel: 'Saved Budget Routes',
        defaultTab: 'Wayfare Routes',
        defaultTitle: newSheetTitle.trim() || 'Wayfare Budget Routes',
        rows: [header, ...body],
      };
    }

    if (adminDataset === 'contacts') {
      const header = ['Name', 'Email', 'Status', 'Submitted', 'Message'];
      const body = props.contacts.map((c) => [
        c.name,
        c.email,
        c.status === 'resolved' ? 'Resolved' : 'Open',
        c.createdAtMs ? new Date(c.createdAtMs).toISOString() : 'Pending',
        c.message,
      ]);
      return {
        datasetLabel: 'Contact Inquiries',
        defaultTab: 'Contact Inquiries',
        defaultTitle: newSheetTitle.trim() || 'Wayfare Contact Inquiries',
        rows: [header, ...body],
      };
    }

    const header = ['Traveller Name', 'Email', 'Home Airport', 'Joined'];
    const body = props.users.map((u) => [
      u.name || 'Traveller',
      u.email,
      u.homeAirport || '',
      u.createdAtMs ? new Date(u.createdAtMs).toISOString() : 'Pending',
    ]);
    return {
      datasetLabel: 'Verified Travellers',
      defaultTab: 'Traveller Accounts',
      defaultTitle: newSheetTitle.trim() || 'Wayfare Traveller Accounts',
      rows: [header, ...body],
    };
  };

  const requestCreateAndSync = () => {
    const payload = buildExportPayload();
    if (payload.rows.length <= 1) {
      setError(`No ${payload.datasetLabel.toLowerCase()} available to sync yet.`);
      return;
    }
    setError(null);
    setNotice(null);
    setPendingMutation({
      kind: 'create_and_sync',
      spreadsheetTitle: payload.defaultTitle,
      tabTitle: payload.defaultTab,
      datasetLabel: payload.datasetLabel,
      rows: payload.rows,
    });
  };

  const requestSyncIntoSelected = () => {
    if (!selectedDetails) return;
    const payload = buildExportPayload();
    if (payload.rows.length <= 1) {
      setError(`No ${payload.datasetLabel.toLowerCase()} available to sync yet.`);
      return;
    }
    const targetTab = selectedTab || selectedDetails.sheets[0]?.title || payload.defaultTab;
    setError(null);
    setNotice(null);
    setPendingMutation({
      kind: 'sync_existing',
      spreadsheetId: selectedDetails.spreadsheetId,
      spreadsheetTitle: selectedDetails.title,
      tabTitle: targetTab,
      datasetLabel: payload.datasetLabel,
      rows: payload.rows,
    });
  };

  const requestCreateBlankSheet = () => {
    const title = newSheetTitle.trim();
    if (!title) {
      setError('Enter a name for the new Google Spreadsheet.');
      return;
    }
    setError(null);
    setNotice(null);
    setPendingMutation({
      kind: 'create_blank',
      spreadsheetTitle: title,
      tabTitle: props.mode === 'admin' ? 'Wayfare Data' : 'Wayfare Routes',
    });
  };

  const requestTrashSelected = () => {
    if (!selectedDetails) return;
    setError(null);
    setNotice(null);
    setPendingMutation({
      kind: 'trash_sheet',
      spreadsheetId: selectedDetails.spreadsheetId,
      spreadsheetTitle: selectedDetails.title,
    });
  };

  const executePendingMutation = async () => {
    if (!pendingMutation) return;
    setMutating(true);
    setError(null);
    setNotice(null);
    try {
      if (pendingMutation.kind === 'create_blank') {
        const created = await createSpreadsheet(
          pendingMutation.spreadsheetTitle,
          pendingMutation.tabTitle
        );
        setNotice(`Created Google Spreadsheet "${created.title}".`);
        await refreshFiles();
        await loadSpreadsheet(created.spreadsheetId, pendingMutation.tabTitle);
      } else if (pendingMutation.kind === 'create_and_sync') {
        const created = await createSpreadsheet(
          pendingMutation.spreadsheetTitle,
          pendingMutation.tabTitle
        );
        await writeRowsToSheet(
          created.spreadsheetId,
          pendingMutation.tabTitle,
          pendingMutation.rows
        );
        setNotice(
          `Synced ${pendingMutation.rows.length - 1} ${pendingMutation.datasetLabel.toLowerCase()} row(s) to new spreadsheet "${created.title}".`
        );
        await refreshFiles();
        await loadSpreadsheet(created.spreadsheetId, pendingMutation.tabTitle);
      } else if (pendingMutation.kind === 'sync_existing') {
        await ensureSheetTab(
          pendingMutation.spreadsheetId,
          pendingMutation.tabTitle
        );
        await writeRowsToSheet(
          pendingMutation.spreadsheetId,
          pendingMutation.tabTitle,
          pendingMutation.rows
        );
        setNotice(
          `Updated "${pendingMutation.spreadsheetTitle}" (tab "${pendingMutation.tabTitle}") with ${pendingMutation.rows.length - 1} row(s).`
        );
        await loadSpreadsheet(
          pendingMutation.spreadsheetId,
          pendingMutation.tabTitle
        );
      } else if (pendingMutation.kind === 'trash_sheet') {
        await trashDriveSpreadsheet(pendingMutation.spreadsheetId);
        setNotice(
          `Moved "${pendingMutation.spreadsheetTitle}" to Google Drive Trash.`
        );
        setSelectedDetails(null);
        setSelectedTab('');
        setSheetRows([]);
        await refreshFiles();
      }
      setPendingMutation(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google Sheets operation failed.'
      );
      setPendingMutation(null);
    } finally {
      setMutating(false);
    }
  };

  const parsedImportTrips = useMemo(() => {
    if (props.mode !== 'traveller') return [];
    return parseTripsFromSheetRows(sheetRows);
  }, [props.mode, sheetRows]);

  const handleImportTripsFromSheet = async () => {
    if (props.mode !== 'traveller' || parsedImportTrips.length === 0) return;
    setImportingTrips(true);
    setError(null);
    setNotice(null);
    try {
      for (const item of parsedImportTrips) {
        await createUserSavedTrip(item);
      }
      await props.onTripsImported();
      setNotice(
        `Imported ${parsedImportTrips.length} route(s) from "${selectedDetails?.title || 'Google Sheet'}" into your Wayfare Saved Routes.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to import routes from Google Sheet.'
      );
    } finally {
      setImportingTrips(false);
    }
  };

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.name.toLowerCase().includes(q));
  }, [files, fileSearch]);

  if (!accessToken) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        <div className="max-w-xl space-y-4">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-950">
              Connect Google Sheets
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              {props.mode === 'admin'
                ? 'Sign in with Google to browse spreadsheets, export contact inquiries or verified traveller lists directly to Google Sheets, and manage Drive sheets.'
                : 'Sign in with Google to sync your saved budget flight & hostel routes to Google Sheets or import travel plans from your existing spreadsheets.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
              <span>{error}</span>
            </div>
          )}

          <div className="pt-1">
            <GoogleSignInButton
              onClick={() => void handleConnectGoogle()}
              disabled={connecting}
              label={connecting ? 'Connecting...' : 'Sign in with Google'}
            />
          </div>
        </div>
      </div>
    );
  }

  const modalConfig = (() => {
    if (!pendingMutation) return null;
    if (pendingMutation.kind === 'create_blank') {
      return {
        title: 'Create new Google Spreadsheet?',
        description: `Wayfare will create "${pendingMutation.spreadsheetTitle}" in your Google Drive.`,
        details: [`Initial tab: ${pendingMutation.tabTitle}`],
        confirmLabel: 'Create Spreadsheet',
        tone: 'primary' as const,
      };
    }
    if (pendingMutation.kind === 'create_and_sync') {
      return {
        title: `Create & sync ${pendingMutation.datasetLabel} to Google Sheets?`,
        description: `A new spreadsheet "${pendingMutation.spreadsheetTitle}" will be created in your Google Drive and populated with ${pendingMutation.rows.length - 1} record(s).`,
        details: [
          `Target tab: ${pendingMutation.tabTitle}`,
          `Total rows written (including header): ${pendingMutation.rows.length}`,
        ],
        confirmLabel: 'Create & Sync',
        tone: 'primary' as const,
      };
    }
    if (pendingMutation.kind === 'sync_existing') {
      return {
        title: 'Overwrite sheet tab with Wayfare data?',
        description: `This will clear existing cells in tab "${pendingMutation.tabTitle}" of "${pendingMutation.spreadsheetTitle}" and write ${pendingMutation.rows.length - 1} ${pendingMutation.datasetLabel.toLowerCase()} row(s).`,
        details: [
          `Spreadsheet: ${pendingMutation.spreadsheetTitle}`,
          `Tab: ${pendingMutation.tabTitle}`,
          `Rows to write (including header): ${pendingMutation.rows.length}`,
        ],
        confirmLabel: 'Confirm Sync',
        tone: 'primary' as const,
      };
    }
    return {
      title: 'Move Google Spreadsheet to Trash?',
      description: `Are you sure you want to move "${pendingMutation.spreadsheetTitle}" to Google Drive Trash? You can still restore it from Google Drive Trash if needed.`,
      details: [`Spreadsheet ID: ${pendingMutation.spreadsheetId}`],
      confirmLabel: 'Move to Trash',
      tone: 'danger' as const,
    };
  })();

  return (
    <div className="space-y-6">
      {/* Connected Session Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-950">
              Google Sheets Connected
            </p>
            <p className="text-xs text-slate-500">
              {googleEmail
                ? `Active Google account: ${googleEmail}`
                : 'Session token active in memory'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshFiles()}
            disabled={loadingFiles}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loadingFiles ? 'animate-spin' : ''}`}
            />
            Refresh Drive
          </button>
          <button
            type="button"
            onClick={() => void handleConnectGoogle()}
            disabled={connecting}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            Switch Google Account
          </button>
          <button
            type="button"
            onClick={() => clearWorkspaceToken()}
            className="px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            Disconnect
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2.5 px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2.5 px-4 py-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {/* Quick Sync / Create Action Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-950">
              {props.mode === 'admin'
                ? 'Sync Wayfare Records to Google Sheets'
                : 'Sync Saved Budget Routes to Google Sheets'}
            </h2>
            <p className="text-xs text-slate-500">
              Create a brand-new Google Sheet with your Wayfare data, or open an existing sheet below to sync into its active tab.
            </p>
          </div>

          {props.mode === 'admin' && (
            <div
              role="group"
              aria-label="Admin dataset to sync"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
            >
              <button
                type="button"
                onClick={() => setAdminDataset('contacts')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  adminDataset === 'contacts'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Contact Inquiries ({props.contacts.length})
              </button>
              <button
                type="button"
                onClick={() => setAdminDataset('users')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  adminDataset === 'users'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Traveller Accounts ({props.users.length})
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-5">
            <label htmlFor="new-sheet-title" className="sr-only">
              New Google Spreadsheet Title
            </label>
            <input
              id="new-sheet-title"
              type="text"
              value={newSheetTitle}
              onChange={(e) => setNewSheetTitle(e.target.value)}
              placeholder="Spreadsheet title..."
              className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
            />
          </div>

          <div className="lg:col-span-7 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={requestCreateAndSync}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Create New Sheet &amp; Sync
            </button>
            <button
              type="button"
              onClick={requestCreateBlankSheet}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New Blank Sheet
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Drive Picker + Sheet Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Google Drive Spreadsheets */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-950">
                Your Google Spreadsheets
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredFiles.length}
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={fileSearch}
                onChange={(e) => setFileSearch(e.target.value)}
                placeholder="Filter Drive spreadsheets..."
                className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
              />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualIdOrUrl.trim()) {
                  void loadSpreadsheet(extractSpreadsheetId(manualIdOrUrl));
                }
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={manualIdOrUrl}
                onChange={(e) => setManualIdOrUrl(e.target.value)}
                placeholder="Or paste Sheet URL / ID..."
                className="flex-1 min-w-0 px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700"
              />
              <button
                type="submit"
                disabled={!manualIdOrUrl.trim() || loadingSheet}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open
              </button>
            </form>
          </div>

          {loadingFiles ? (
            <div className="divide-y divide-slate-200">
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="p-4 space-y-2 animate-pulse">
                  <div className="h-3.5 w-40 bg-slate-200 rounded" />
                  <div className="h-3 w-24 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : filteredFiles.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <FolderOpen className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-900">
                No spreadsheets found
              </p>
              <p className="text-xs text-slate-500">
                Create a new Wayfare sheet above or paste a Spreadsheet URL.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
              {filteredFiles.map((file) => {
                const isSelected = selectedDetails?.spreadsheetId === file.id;
                return (
                  <li key={file.id}>
                    <button
                      type="button"
                      onClick={() => void loadSpreadsheet(file.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sky-50 border-l-2 border-l-sky-700'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-sm font-medium text-slate-950 truncate">
                        {file.name}
                      </p>
                      <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                        Modified {formatDateShort(file.modifiedTime)}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right: Active Spreadsheet Tabs, Actions & Data Grid */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!selectedDetails ? (
            <div className="py-16 px-6 text-center space-y-2">
              <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                Select a spreadsheet to inspect or sync
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Pick any spreadsheet from your Google Drive list on the left, or click &ldquo;Create New Sheet &amp; Sync&rdquo; above to export your Wayfare records immediately.
              </p>
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-slate-950 truncate">
                      {selectedDetails.title}
                    </h3>
                    <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                      ID: {selectedDetails.spreadsheetId}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={selectedDetails.spreadsheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open in Sheets
                    </a>
                    <button
                      type="button"
                      onClick={requestSyncIntoSelected}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Sync to Tab
                    </button>
                    {props.mode === 'traveller' &&
                      parsedImportTrips.length > 0 && (
                        <button
                          type="button"
                          disabled={importingTrips}
                          onClick={() => void handleImportTripsFromSheet()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {importingTrips
                            ? 'Importing...'
                            : `Import ${parsedImportTrips.length} Route(s)`}
                        </button>
                      )}
                    <button
                      type="button"
                      aria-label="Move spreadsheet to Trash"
                      onClick={requestTrashSelected}
                      className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Sheet Tabs (read dynamically from spreadsheet metadata, never hardcoded) */}
                {selectedDetails.sheets.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {selectedDetails.sheets.map((tab) => (
                      <button
                        key={tab.sheetId}
                        type="button"
                        onClick={() => void handleSelectTab(tab.title)}
                        className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          selectedTab === tab.title
                            ? 'bg-sky-700 text-white border-sky-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {tab.title}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {loadingSheet ? (
                <div className="p-6 space-y-3 animate-pulse">
                  <div className="h-4 w-full bg-slate-200 rounded" />
                  <div className="h-4 w-5/6 bg-slate-100 rounded" />
                  <div className="h-4 w-4/6 bg-slate-100 rounded" />
                </div>
              ) : sheetRows.length === 0 ? (
                <div className="py-14 px-4 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-900">
                    Tab &ldquo;{selectedTab}&rdquo; is currently empty
                  </p>
                  <p className="text-xs text-slate-500">
                    Click &ldquo;Sync to Tab&rdquo; above to populate this tab with your Wayfare data.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[460px]">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-3 font-mono tabular-nums text-slate-400 w-10">
                          #
                        </th>
                        {sheetRows[0].map((headerCell, idx) => (
                          <th
                            key={idx}
                            className="py-2.5 px-3 whitespace-nowrap"
                          >
                            {headerCell || `Col ${idx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-xs sm:text-sm">
                      {sheetRows.slice(1).map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3 font-mono tabular-nums text-xs text-slate-400">
                            {rIdx + 2}
                          </td>
                          {sheetRows[0].map((_, cIdx) => (
                            <td
                              key={cIdx}
                              className="py-2.5 px-3 text-slate-700 max-w-xs truncate"
                              title={row[cIdx] ?? ''}
                            >
                              {row[cIdx] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {modalConfig && (
        <ConfirmActionModal
          open={Boolean(pendingMutation)}
          title={modalConfig.title}
          description={modalConfig.description}
          details={modalConfig.details}
          confirmLabel={modalConfig.confirmLabel}
          tone={modalConfig.tone}
          busy={mutating}
          onConfirm={() => void executePendingMutation()}
          onCancel={() => {
            if (!mutating) setPendingMutation(null);
          }}
        />
      )}
    </div>
  );
}
