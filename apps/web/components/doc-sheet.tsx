'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/field';

/** "Anular" button with mandatory reason, shared by every posted document. */
export function VoidButton({ onVoid, label = 'Anular' }: { onVoid(reason: string): Promise<void>; label?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open) return <Button variant="danger" className="mr-auto" onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <div className="mr-auto flex items-center gap-2">
      <Textarea aria-label="Motivo de la anulación" placeholder="Motivo (obligatorio)" className="min-h-9 w-72" value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button variant="danger" disabled={reason.trim().length < 3} onClick={() => void onVoid(reason).then(() => setOpen(false))}>Confirmar anulación</Button>
      <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
    </div>
  );
}
