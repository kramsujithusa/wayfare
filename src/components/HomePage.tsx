import { useState } from 'react';
import { Compass } from 'lucide-react';

const HERO_IMAGE_PATH = '/src/assets/images/home_budget_travel_vista_1797133147838.jpg';

export default function HomePage() {
  const [imageError, setImageError] = useState(false);

  return (
    <section
      aria-label="Featured travel photograph"
      className="w-full h-[calc(100vh-4rem)] bg-slate-100 overflow-hidden"
    >
      {imageError ? (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-sky-50 to-slate-200 text-slate-600 p-8">
          <Compass className="w-12 h-12 text-sky-700 mb-3" strokeWidth={1.5} />
          <p className="text-sm font-medium text-slate-700">
            Coastal Mediterranean Overlook
          </p>
        </div>
      ) : (
        <img
          src={HERO_IMAGE_PATH}
          alt="Backpacker overlooking a sunlit coastal town and turquoise bay at golden hour"
          referrerPolicy="no-referrer"
          onError={() => setImageError(true)}
          className="w-full h-full object-cover object-center block"
        />
      )}
    </section>
  );
}
