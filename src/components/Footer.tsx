import type { PageRoute } from '../types/navigation';

interface FooterProps {
  onNavigate: (page: PageRoute) => void;
}

export default function Footer({ onNavigate }: FooterProps) {
  return (
    <footer className="bg-white border-t border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="text-base font-bold tracking-tight text-slate-950 hover:text-sky-700 transition-colors cursor-pointer"
            >
              Wayfare
            </button>
            <p className="mt-1 text-xs text-slate-500">
              Cheap flights and budget hostels worldwide.
            </p>
          </div>

          <div className="text-xs text-slate-500 sm:text-right">
            <p>&copy; {new Date().getFullYear()} Wayfare. All rights reserved.</p>
          </div>
        </div>
      </div>
    </footer>
  );
}
