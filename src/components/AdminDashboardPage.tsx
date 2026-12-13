import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileUp,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  deleteContactMessage,
  fetchAdminContactMessages,
  fetchAdminUserProfiles,
  updateContactMessageStatus,
  type AdminContactRecord,
  type AdminUserRecord,
  type ContactStatus,
} from '../services/adminService';
import {
  deleteKnowledgeDoc,
  fetchKnowledgeDocs,
  uploadPdfKnowledgeDocument,
  type DestinationScope,
  type KnowledgeDocRecord,
} from '../services/knowledgeBaseService';
import GoogleSheetsPanel from './GoogleSheetsPanel';

interface AdminDashboardPageProps {
  adminEmail: string;
}

type DashboardTab = 'contacts' | 'users' | 'knowledge' | 'sheets';
type StatusFilter = 'all' | 'new' | 'resolved';

function formatTimestamp(ms: number): string {
  if (!ms) return 'Pending';
  return new Date(ms).toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDestinationScope(scope: DestinationScope): string {
  if (scope === 'dubai') return 'Dubai';
  if (scope === 'singapore') return 'Singapore';
  return 'Dubai & Singapore';
}

export default function AdminDashboardPage({
  adminEmail,
}: AdminDashboardPageProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>('contacts');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [contacts, setContacts] = useState<AdminContactRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDocRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(null);

  // PDF Knowledge Base Upload State
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedPdf, setSelectedPdf] = useState<File | null>(null);
  const [pdfScope, setPdfScope] = useState<DestinationScope>('both');
  const [pdfTitle, setPdfTitle] = useState('');
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [contactRows, userRows, docRows] = await Promise.all([
        fetchAdminContactMessages(),
        fetchAdminUserProfiles(),
        fetchKnowledgeDocs(),
      ]);
      setContacts(contactRows);
      setUsers(userRows);
      setKnowledgeDocs(docRows);
    } catch {
      setError(
        'Unable to load dashboard records. Verify that Firestore rules are deployed and your admin email is verified.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const openCount = useMemo(
    () => contacts.filter((c) => c.status !== 'resolved').length,
    [contacts]
  );

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return contacts.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.message.toLowerCase().includes(q)
      );
    });
  }, [contacts, statusFilter, searchQuery]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.homeAirport.toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return knowledgeDocs;
    return knowledgeDocs.filter(
      (docItem) =>
        docItem.title.toLowerCase().includes(q) ||
        docItem.fileName.toLowerCase().includes(q) ||
        docItem.summary.toLowerCase().includes(q) ||
        formatDestinationScope(docItem.destinationScope)
          .toLowerCase()
          .includes(q)
    );
  }, [knowledgeDocs, searchQuery]);

  const handleToggleStatus = async (item: AdminContactRecord) => {
    const nextStatus: ContactStatus =
      item.status === 'resolved' ? 'new' : 'resolved';
    setBusyId(item.id);
    setError(null);
    try {
      await updateContactMessageStatus(item.id, nextStatus);
      setContacts((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, status: nextStatus } : row
        )
      );
    } catch {
      setError('Failed to update inquiry status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    setBusyId(messageId);
    setError(null);
    try {
      await deleteContactMessage(messageId);
      setContacts((prev) => prev.filter((row) => row.id !== messageId));
      setConfirmDeleteId(null);
    } catch {
      setError('Failed to delete contact message.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePdfUpload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setUploadError(null);
    setUploadSuccess(null);

    if (!selectedPdf) {
      setUploadError('Please choose a PDF file to upload.');
      return;
    }

    setUploadingPdf(true);
    try {
      const created = await uploadPdfKnowledgeDocument({
        file: selectedPdf,
        destinationScope: pdfScope,
        customTitle: pdfTitle,
        onProgress: setUploadStage,
      });
      setKnowledgeDocs((prev) => [created, ...prev]);
      setUploadSuccess(
        `Indexed "${created.title}" (${created.chunkCount} chunks) for the Travel Assistant.`
      );
      setSelectedPdf(null);
      setPdfTitle('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Failed to index PDF into the knowledge base.'
      );
    } finally {
      setUploadingPdf(false);
      setUploadStage(null);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    setBusyId(docId);
    setError(null);
    try {
      await deleteKnowledgeDoc(docId);
      setKnowledgeDocs((prev) => prev.filter((item) => item.id !== docId));
      setConfirmDeleteDocId(null);
    } catch {
      setError('Failed to delete knowledge base document.');
    } finally {
      setBusyId(null);
    }
  };

  const handleExportContactsCsv = () => {
    const escapeCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const header = ['Name', 'Email', 'Status', 'Submitted', 'Message']
      .map(escapeCell)
      .join(',');
    const rows = filteredContacts.map((item) =>
      [
        item.name,
        item.email,
        item.status === 'resolved' ? 'Resolved' : 'Open',
        formatTimestamp(item.createdAtMs),
        item.message,
      ]
        .map(escapeCell)
        .join(',')
    );
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wayfare-contact-inquiries.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-label="Admin dashboard"
      className="min-h-[calc(100vh-4rem)] bg-slate-50 py-8 px-4 sm:px-6 lg:px-8"
    >
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Top Workspace Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Wayfare / Admin Console
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              Admin Dashboard
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Signed in as{' '}
              <span className="font-medium text-slate-900">{adminEmail}</span>
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeTab === 'contacts' && (
              <button
                type="button"
                onClick={handleExportContactsCsv}
                disabled={filteredContacts.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Export CSV
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Total Inquiries</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-950">
              {loading ? '—' : contacts.length}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Open Inquiries</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-700">
              {loading ? '—' : openCount}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">
              Verified Travellers
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-950">
              {loading ? '—' : users.length}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">
              Knowledge Base PDFs
            </p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-sky-700">
              {loading ? '—' : knowledgeDocs.length}
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-xl"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              className="text-xs font-semibold text-rose-900 underline hover:no-underline shrink-0 cursor-pointer self-start sm:self-center"
            >
              Retry
            </button>
          </div>
        )}

        {/* Knowledge Base PDF Upload Panel */}
        {activeTab === 'knowledge' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-950">
                Upload PDF to Travel Knowledge Base
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Upload Dubai or Singapore travel PDFs (guides, flight hacks, hostel sheets, transit maps). Chunks are extracted, embedded, and used by the Travel Assistant RAG chatbot.
              </p>
            </div>

            <form onSubmit={handlePdfUpload} className="space-y-4">
              {uploadError && (
                <div
                  role="alert"
                  className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
                  <span>{uploadError}</span>
                </div>
              )}

              {uploadSuccess && (
                <div
                  role="status"
                  className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                  <span>{uploadSuccess}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="kb-pdf-file"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    PDF Document (max 14 MB)
                  </label>
                  <input
                    ref={fileInputRef}
                    id="kb-pdf-file"
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      setSelectedPdf(file);
                      setUploadError(null);
                      setUploadSuccess(null);
                    }}
                    className="block w-full text-sm text-slate-700 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-800 hover:file:bg-slate-200 border border-slate-300 rounded-lg p-1 cursor-pointer"
                  />
                </div>

                <div>
                  <label
                    htmlFor="kb-pdf-title"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Document Title{' '}
                    <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <input
                    id="kb-pdf-title"
                    type="text"
                    maxLength={150}
                    value={pdfTitle}
                    onChange={(e) => setPdfTitle(e.target.value)}
                    placeholder="Dubai & Singapore Hostel Guide"
                    className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 mb-1.5">
                    Destination Scope
                  </span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'dubai', label: 'Dubai' },
                        { id: 'singapore', label: 'Singapore' },
                        { id: 'both', label: 'Both' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPdfScope(opt.id)}
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          pdfScope === opt.id
                            ? 'bg-white text-slate-950 shadow-sm'
                            : 'text-slate-600 hover:text-slate-950'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                <p className="text-xs text-slate-500">
                  {uploadStage ||
                    (selectedPdf
                      ? `Selected: ${selectedPdf.name} (${(
                          selectedPdf.size /
                          (1024 * 1024)
                        ).toFixed(2)} MB)`
                      : 'Choose a PDF file containing Dubai or Singapore travel data.')}
                </p>

                <button
                  type="submit"
                  disabled={uploadingPdf || !selectedPdf}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileUp className="w-4 h-4" />
                  {uploadingPdf ? 'Indexing PDF...' : 'Upload & Index PDF'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Controls Bar & Data Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div
                role="tablist"
                aria-label="Dashboard datasets"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'contacts'}
                  onClick={() => setActiveTab('contacts')}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'contacts'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Contact Messages
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'users'}
                  onClick={() => setActiveTab('users')}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'users'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Traveller Accounts
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'knowledge'}
                  onClick={() => setActiveTab('knowledge')}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'knowledge'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Knowledge Base
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'sheets'}
                  onClick={() => setActiveTab('sheets')}
                  className={`px-3.5 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'sheets'
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Google Sheets
                </button>
              </div>

              {activeTab === 'contacts' && (
                <div
                  role="group"
                  aria-label="Filter by status"
                  className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'new', label: 'Open' },
                      { id: 'resolved', label: 'Resolved' },
                    ] as const
                  ).map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setStatusFilter(filter.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        statusFilter === filter.id
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {activeTab !== 'sheets' && (
              <div className="relative w-full lg:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search records"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    activeTab === 'contacts'
                      ? 'Search name, email, or message...'
                      : activeTab === 'users'
                        ? 'Search name, email, or airport...'
                        : 'Search PDF title or summary...'
                  }
                  className="w-full pl-9 pr-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                />
              </div>
            )}
          </div>

          {/* Table Content */}
          {activeTab === 'sheets' ? (
            <div className="p-4 sm:p-6 bg-slate-50/50">
              <GoogleSheetsPanel
                mode="admin"
                contacts={contacts}
                users={users}
              />
            </div>
          ) : loading ? (
            <div className="divide-y divide-slate-200">
              {[0, 1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="px-4 py-4 flex items-center justify-between gap-4 animate-pulse"
                >
                  <div className="space-y-2 flex-1">
                    <div className="h-3.5 w-44 bg-slate-200 rounded" />
                    <div className="h-3 w-72 bg-slate-100 rounded" />
                  </div>
                  <div className="h-6 w-24 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : activeTab === 'contacts' ? (
            filteredContacts.length === 0 ? (
              <div className="py-14 px-4 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">
                  No contact messages found
                </p>
                <p className="text-sm text-slate-500">
                  {contacts.length === 0
                    ? 'Submissions from the Contact page will appear here.'
                    : 'Try clearing your search query or changing the status filter.'}
                </p>
                {(searchQuery || statusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('all');
                    }}
                    className="inline-flex items-center px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Sender</th>
                      <th className="py-3 px-4">Message</th>
                      <th className="py-3 px-4 whitespace-nowrap">Submitted</th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredContacts.map((item) => {
                      const isBusy = busyId === item.id;
                      const isResolved = item.status === 'resolved';
                      const confirmingDelete = confirmDeleteId === item.id;

                      return (
                        <tr
                          key={item.id}
                          className="hover:bg-slate-50/80 transition-colors align-top"
                        >
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <p className="font-semibold text-slate-950">
                              {item.name}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {item.email}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 max-w-md">
                            <p className="leading-relaxed break-words">
                              {item.message}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatTimestamp(item.createdAtMs)}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {isResolved ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Resolved
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                                <Clock className="w-3.5 h-3.5" />
                                Open
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {confirmingDelete ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteMessage(item.id)}
                                  className="px-2.5 py-1 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md transition-colors cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleStatus(item)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                >
                                  {isResolved ? 'Reopen' : 'Mark Resolved'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete message from ${item.name}`}
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(item.id)}
                                  className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : activeTab === 'users' ? (
            filteredUsers.length === 0 ? (
              <div className="py-14 px-4 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">
                  No verified traveller accounts found
                </p>
                <p className="text-sm text-slate-500">
                  {users.length === 0
                    ? 'Accounts appear here once a traveller activates their email and signs in.'
                    : 'Try clearing your search query.'}
                </p>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="inline-flex items-center px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    Reset Search
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Traveller Name</th>
                      <th className="py-3 px-4">Email Address</th>
                      <th className="py-3 px-4 whitespace-nowrap">Home Airport</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Joined
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredUsers.map((account) => (
                      <tr
                        key={account.uid}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-semibold text-slate-950 whitespace-nowrap">
                          {account.name || 'Traveller'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                          {account.email}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {account.homeAirport || '—'}
                        </td>
                        <td className="py-3.5 px-4 text-right text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatTimestamp(account.createdAtMs)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredDocs.length === 0 ? (
            <div className="py-14 px-4 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-900">
                No knowledge base PDFs indexed yet
              </p>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                {knowledgeDocs.length === 0
                  ? 'Use the PDF upload form above to add Dubai and Singapore travel guides for the Travel Assistant.'
                  : 'No PDF documents match your search query.'}
              </p>
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex items-center px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                >
                  Reset Search
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Document</th>
                    <th className="py-3 px-4">Summary</th>
                    <th className="py-3 px-4 whitespace-nowrap">Destination</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      Chunks
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap">Uploaded</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredDocs.map((docItem) => {
                    const isBusy = busyId === docItem.id;
                    const confirmingDelete = confirmDeleteDocId === docItem.id;

                    return (
                      <tr
                        key={docItem.id}
                        className="hover:bg-slate-50/80 transition-colors align-top"
                      >
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="font-semibold text-slate-950">
                            {docItem.title}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {docItem.fileName}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 max-w-md">
                          <p className="leading-relaxed break-words text-xs sm:text-sm">
                            {docItem.summary}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-xs font-medium text-slate-700">
                          {formatDestinationScope(docItem.destinationScope)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {docItem.chunkCount}
                        </td>
                        <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatTimestamp(docItem.createdAtMs)}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {confirmingDelete ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteDoc(docItem.id)}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md transition-colors cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteDocId(null)}
                                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Delete ${docItem.title}`}
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteDocId(docItem.id)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
