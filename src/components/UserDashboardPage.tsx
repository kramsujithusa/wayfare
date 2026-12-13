import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { updateCurrentUserProfile } from '../services/userProfileService';
import {
  createUserSavedTrip,
  deleteUserSavedTrip,
  fetchUserSavedTrips,
  updateUserSavedTripStatus,
  type SavedTripRecord,
  type TripStatus,
} from '../services/userTripsService';
import type { AuthUser, PageRoute } from '../types/navigation';
import GoogleSheetsPanel from './GoogleSheetsPanel';

interface UserDashboardPageProps {
  user: AuthUser;
  onProfileUpdated: (updated: AuthUser) => void;
  onNavigate: (page: PageRoute) => void;
}

type StatusFilter = 'all' | 'planning' | 'booked';
type DashboardSection = 'routes' | 'sheets';

export default function UserDashboardPage({
  user,
  onProfileUpdated,
  onNavigate,
}: UserDashboardPageProps) {
  const [trips, setTrips] = useState<SavedTripRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<DashboardSection>('routes');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add Route Form State
  const [destination, setDestination] = useState('');
  const [originAirport, setOriginAirport] = useState(user.homeAirport || 'LON');
  const [maxFlightUsd, setMaxFlightUsd] = useState('300');
  const [maxHostelUsd, setMaxHostelUsd] = useState('22');
  const [targetMonth, setTargetMonth] = useState('');
  const [notes, setNotes] = useState('');
  const [savingTrip, setSavingTrip] = useState(false);
  const [tripFormError, setTripFormError] = useState<string | null>(null);

  // Profile Editor State
  const [profileName, setProfileName] = useState(user.name);
  const [profileAirport, setProfileAirport] = useState(user.homeAirport || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    setProfileName(user.name);
    setProfileAirport(user.homeAirport || '');
    if (user.homeAirport && !originAirport) {
      setOriginAirport(user.homeAirport);
    }
  }, [user, originAirport]);

  const loadTrips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await fetchUserSavedTrips();
      setTrips(rows);
    } catch {
      setError('Unable to load your saved routes right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  const planningCount = useMemo(
    () => trips.filter((t) => t.status === 'planning').length,
    [trips]
  );

  const bookedCount = useMemo(
    () => trips.filter((t) => t.status === 'booked').length,
    [trips]
  );

  const filteredTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trips.filter((trip) => {
      if (statusFilter !== 'all' && trip.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        trip.destination.toLowerCase().includes(q) ||
        trip.originAirport.toLowerCase().includes(q) ||
        trip.targetMonth.toLowerCase().includes(q) ||
        trip.notes.toLowerCase().includes(q)
      );
    });
  }, [trips, statusFilter, searchQuery]);

  const handleAddTrip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTripFormError(null);

    const cleanDest = destination.trim();
    const cleanOrigin = originAirport.trim().toUpperCase();
    const flightVal = Number(maxFlightUsd);
    const hostelVal = Number(maxHostelUsd);

    if (!cleanDest) {
      setTripFormError('Please enter a destination.');
      return;
    }

    if (cleanOrigin.length < 2 || cleanOrigin.length > 10) {
      setTripFormError('Enter a valid origin airport code (2–10 characters).');
      return;
    }

    if (Number.isNaN(flightVal) || flightVal < 0 || flightVal > 10000) {
      setTripFormError('Max flight budget must be between $0 and $10,000.');
      return;
    }

    if (Number.isNaN(hostelVal) || hostelVal < 0 || hostelVal > 1000) {
      setTripFormError('Max hostel rate must be between $0 and $1,000.');
      return;
    }

    setSavingTrip(true);
    try {
      const created = await createUserSavedTrip({
        destination: cleanDest,
        originAirport: cleanOrigin,
        maxFlightUsd: Math.round(flightVal),
        maxHostelUsd: Math.round(hostelVal),
        targetMonth,
        notes,
      });
      setTrips((prev) => [created, ...prev]);
      setDestination('');
      setTargetMonth('');
      setNotes('');
    } catch {
      setTripFormError('Could not save route. Please try again.');
    } finally {
      setSavingTrip(false);
    }
  };

  const handleToggleTripStatus = async (trip: SavedTripRecord) => {
    const nextStatus: TripStatus =
      trip.status === 'booked' ? 'planning' : 'booked';
    setBusyId(trip.id);
    setError(null);
    try {
      await updateUserSavedTripStatus(trip.id, nextStatus);
      setTrips((prev) =>
        prev.map((row) =>
          row.id === trip.id ? { ...row, status: nextStatus } : row
        )
      );
    } catch {
      setError('Could not update trip status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTrip = async (tripId: string) => {
    setBusyId(tripId);
    setError(null);
    try {
      await deleteUserSavedTrip(tripId);
      setTrips((prev) => prev.filter((row) => row.id !== tripId));
      setConfirmDeleteId(null);
    } catch {
      setError('Could not remove saved route.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);

    if (profileName.trim().length < 2) {
      setProfileError('Name must be at least 2 characters.');
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await updateCurrentUserProfile({
        name: profileName,
        homeAirport: profileAirport,
      });
      onProfileUpdated(updated);
      setProfileNotice('Profile preferences saved.');
    } catch {
      setProfileError('Unable to update profile right now.');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <section
      aria-label="Traveller dashboard"
      className="min-h-[calc(100vh-4rem)] bg-slate-50 py-8 px-4 sm:px-6 lg:px-8"
    >
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Wayfare / Traveller Dashboard
            </p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
              Welcome back, {user.name.split(' ')[0]}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Track your target flight prices, hostel nightly caps, and upcoming budget trips.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              role="tablist"
              aria-label="Dashboard sections"
              className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'routes'}
                onClick={() => setActiveSection('routes')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeSection === 'routes'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Saved Routes
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'sheets'}
                onClick={() => setActiveSection('sheets')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeSection === 'sheets'
                    ? 'bg-white text-slate-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Google Sheets
              </button>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Travel Assistant
            </button>
            <button
              type="button"
              onClick={() => void loadTrips()}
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
            <p className="text-xs font-medium text-slate-500">Saved Routes</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-950">
              {loading ? '—' : trips.length}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Planning</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-700">
              {loading ? '—' : planningCount}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Booked</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700">
              {loading ? '—' : bookedCount}
            </p>
          </div>
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Home Airport</p>
            <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-950">
              {user.homeAirport || '—'}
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
              onClick={() => void loadTrips()}
              className="text-xs font-semibold text-rose-900 underline hover:no-underline cursor-pointer self-start sm:self-center"
            >
              Retry
            </button>
          </div>
        )}

        {activeSection === 'sheets' ? (
          <GoogleSheetsPanel
            mode="traveller"
            trips={trips}
            onTripsImported={loadTrips}
          />
        ) : (
          /* Main 2-Column Layout */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Add Trip & Profile Settings */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-950">
                  Save Budget Route
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Set target flight and hostel limits for an upcoming trip.
                </p>
              </div>

              <form onSubmit={handleAddTrip} noValidate className="space-y-3.5">
                {tripFormError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 px-3 py-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-700" />
                    <span>{tripFormError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="trip-destination"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Destination
                  </label>
                  <input
                    id="trip-destination"
                    type="text"
                    required
                    maxLength={100}
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="Lisbon, Portugal"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="trip-origin"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Origin Code
                    </label>
                    <input
                      id="trip-origin"
                      type="text"
                      required
                      maxLength={10}
                      value={originAirport}
                      onChange={(e) => setOriginAirport(e.target.value)}
                      placeholder="LON"
                      className="w-full px-3 py-2 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="trip-month"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Target Window
                    </label>
                    <input
                      id="trip-month"
                      type="text"
                      maxLength={40}
                      value={targetMonth}
                      onChange={(e) => setTargetMonth(e.target.value)}
                      placeholder="May 2027"
                      className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="trip-flight"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Max Flight ($)
                    </label>
                    <input
                      id="trip-flight"
                      type="number"
                      min={0}
                      max={10000}
                      required
                      value={maxFlightUsd}
                      onChange={(e) => setMaxFlightUsd(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="trip-hostel"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Max Hostel/Night ($)
                    </label>
                    <input
                      id="trip-hostel"
                      type="number"
                      min={0}
                      max={1000}
                      required
                      value={maxHostelUsd}
                      onChange={(e) => setMaxHostelUsd(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="trip-notes"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Notes <span className="text-slate-400 font-normal">(optional)</span>
                  </label>
                  <textarea
                    id="trip-notes"
                    rows={2}
                    maxLength={500}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Carry-on only, Alfama hostel dorms..."
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg resize-y focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingTrip}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {savingTrip ? 'Saving...' : 'Save Route'}
                </button>
              </form>
            </div>

            {/* Profile Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-950">
                  Account Preferences
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{user.email}</p>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-3.5">
                {profileError && (
                  <p role="alert" className="text-xs text-rose-700">
                    {profileError}
                  </p>
                )}
                {profileNotice && (
                  <p role="status" className="text-xs text-emerald-700">
                    {profileNotice}
                  </p>
                )}

                <div>
                  <label
                    htmlFor="profile-name"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Display Name
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    required
                    maxLength={100}
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="profile-airport"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Home Airport Code
                  </label>
                  <input
                    id="profile-airport"
                    type="text"
                    maxLength={10}
                    value={profileAirport}
                    onChange={(e) => setProfileAirport(e.target.value)}
                    placeholder="LON, NYC, SIN"
                    className="w-full px-3 py-2 text-sm font-mono uppercase text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="w-full px-4 py-2 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  {savingProfile ? 'Saving...' : 'Update Preferences'}
                </button>
              </form>
            </div>
          </div>

          {/* Right Column: Saved Routes Table */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div
                role="group"
                aria-label="Filter saved routes"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start"
              >
                {(
                  [
                    { id: 'all', label: 'All Routes' },
                    { id: 'planning', label: 'Planning' },
                    { id: 'booked', label: 'Booked' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === tab.id
                        ? 'bg-white text-slate-950 shadow-sm'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search saved routes"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search destination or notes..."
                  className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20"
                />
              </div>
            </div>

            {loading ? (
              <div className="divide-y divide-slate-200">
                {[0, 1, 2].map((row) => (
                  <div
                    key={row}
                    className="px-4 py-4 flex items-center justify-between gap-4 animate-pulse"
                  >
                    <div className="space-y-2 flex-1">
                      <div className="h-3.5 w-40 bg-slate-200 rounded" />
                      <div className="h-3 w-64 bg-slate-100 rounded" />
                    </div>
                    <div className="h-6 w-20 bg-slate-100 rounded" />
                  </div>
                ))}
              </div>
            ) : filteredTrips.length === 0 ? (
              <div className="py-16 px-4 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">
                  No saved routes yet
                </p>
                <p className="text-sm text-slate-500 max-w-md mx-auto">
                  {trips.length === 0
                    ? 'Add a destination, origin airport, and max flight/hostel budget on the left to start tracking.'
                    : 'No saved routes match your active filter or search.'}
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
                      <th className="py-3 px-4">Route</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Flight Cap
                      </th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Hostel / Night
                      </th>
                      <th className="py-3 px-4 whitespace-nowrap">Status</th>
                      <th className="py-3 px-4 text-right whitespace-nowrap">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredTrips.map((trip) => {
                      const isBusy = busyId === trip.id;
                      const isBooked = trip.status === 'booked';
                      const confirmingDelete = confirmDeleteId === trip.id;

                      return (
                        <tr
                          key={trip.id}
                          className="hover:bg-slate-50/80 transition-colors align-top"
                        >
                          <td className="py-3.5 px-4">
                            <p className="font-semibold text-slate-950">
                              <span className="font-mono text-xs text-slate-500 mr-1.5">
                                {trip.originAirport} -&gt;
                              </span>
                              {trip.destination}
                            </p>
                            {(trip.targetMonth || trip.notes) && (
                              <p className="text-xs text-slate-500 mt-1">
                                {[trip.targetMonth, trip.notes]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                            ${trip.maxFlightUsd}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                            ${trip.maxHostelUsd}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {isBooked ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Booked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                                <Clock className="w-3.5 h-3.5" />
                                Planning
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {confirmingDelete ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteTrip(trip.id)}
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
                                  onClick={() => void handleToggleTripStatus(trip)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                                >
                                  {isBooked ? 'Move to Planning' : 'Mark Booked'}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove ${trip.destination}`}
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(trip.id)}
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
            )}
          </div>
        </div>
        )}
      </div>
    </section>
  );
}
