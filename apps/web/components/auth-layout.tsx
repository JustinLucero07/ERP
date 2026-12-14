import { BookOpenCheck, FileCheck2, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';

const POINTS = [
  { icon: FileCheck2, title: 'Facturación electrónica SRI', text: 'Facturas, notas, guías, retenciones y anexos al día con la normativa.' },
  { icon: BookOpenCheck, title: 'Todo cuadra solo', text: 'Una venta descarga inventario, crea la cartera y el asiento contable.' },
  { icon: Sparkles, title: 'Asistente con IA', text: 'Pregunte cómo hacer algo o cuánto vendió, con los permisos de su usuario.' },
];

/** Two-column frame of the public pages (login, password recovery). */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="auth-brand relative hidden overflow-hidden p-10 text-white md:flex md:flex-col md:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-white/15 text-base font-bold ring-1 ring-white/25">E</span>
          <span className="text-lg font-semibold tracking-tight">ERP</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-3xl leading-tight font-semibold tracking-tight">Su empresa completa, en un solo lugar.</p>
          <ul className="mt-8 flex flex-col gap-5">
            {POINTS.map((p) => (
              <li key={p.title} className="flex gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-white/10 ring-1 ring-white/15"><p.icon className="size-4" /></span>
                <span><span className="block font-medium">{p.title}</span><span className="block text-base text-white/70">{p.text}</span></span>
              </li>
            ))}
          </ul>
        </div>
        <span className="text-sm text-white/50">Instalación propia · sus datos se quedan en su servidor</span>
      </aside>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 md:hidden">
            <span className="grid size-9 place-items-center rounded-lg bg-primary text-base font-bold text-white">E</span>
            <span className="text-lg font-semibold">ERP</span>
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}
