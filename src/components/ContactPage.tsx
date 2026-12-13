import { useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { saveContactMessage } from '../services/contactService';

interface ContactFormValues {
  name: string;
  email: string;
  message: string;
}

export default function ContactPage() {
  const [values, setValues] = useState<ContactFormValues>({
    name: '',
    email: '',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedName = values.name.trim();
    const trimmedEmail = values.email.trim();
    const trimmedMessage = values.message.trim();

    if (!trimmedName) {
      setError('Please enter your name.');
      return;
    }

    if (trimmedName.length > 100) {
      setError('Name must be 100 characters or fewer.');
      return;
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailPattern.test(trimmedEmail) || trimmedEmail.length > 254) {
      setError('Please enter a valid email address.');
      return;
    }

    if (trimmedMessage.length < 5) {
      setError('Please enter a message of at least 5 characters.');
      return;
    }

    if (trimmedMessage.length > 2000) {
      setError('Message must be 2000 characters or fewer.');
      return;
    }

    setSubmitting(true);
    try {
      await saveContactMessage({
        name: trimmedName,
        email: trimmedEmail,
        message: trimmedMessage,
      });
      setSubmitted(true);
    } catch {
      setError('Could not save your message. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setValues({ name: '', email: '', message: '' });
    setError(null);
    setSubmitted(false);
  };

  return (
    <section
      aria-label="Contact form"
      className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-slate-50"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
        {submitted ? (
          <div className="py-4 text-center space-y-4">
            <div className="mx-auto w-11 h-11 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-700">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <p className="text-base font-semibold text-slate-900">
              Message sent
            </p>
            <p className="text-sm text-slate-600">
              Thank you, {values.name.trim()}. Your contact details have been saved.
            </p>
            <button
              type="button"
              onClick={handleReset}
              className="mt-2 inline-flex items-center justify-center px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
            >
              Send Another Message
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-700" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label
                htmlFor="contact-name"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Name
              </label>
              <input
                id="contact-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                maxLength={100}
                value={values.name}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, name: e.target.value }))
                }
                placeholder="Alex Rivera"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="contact-email"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Email
              </label>
              <input
                id="contact-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={values.email}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, email: e.target.value }))
                }
                placeholder="alex@example.com"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20 transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="contact-message"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Message
              </label>
              <textarea
                id="contact-message"
                name="message"
                rows={5}
                required
                maxLength={2000}
                value={values.message}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, message: e.target.value }))
                }
                placeholder="Write your message here..."
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg placeholder:text-slate-400 resize-y focus:outline-none focus:border-sky-700 focus:ring-2 focus:ring-sky-700/20 transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full px-5 py-2.5 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-700"
            >
              {submitting ? 'Sending...' : 'Send Message'}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
