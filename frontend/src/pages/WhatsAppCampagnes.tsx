import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../utils/api';

interface Campagne {
  id: string;
  nom: string;
  statut: string;
  total: number;
  envoyes: number;
  erreurs: number;
  ignores: number;
  en_attente: number;
  en_cours: number;
  createdAt: string;
}

const statutLabels: Record<string, string> = { en_cours: 'En cours', pause: 'En pause', terminee: 'Terminée', annulee: 'Annulée' };

export default function WhatsAppCampagnes() {
  const [campagnes, setCampagnes] = useState<Campagne[]>([]);
  const [chargement, setChargement] = useState(true);
  const [action, setAction] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    const resultat = await api<{ campagnes: Campagne[] }>('/admin/whatsapp-campagnes');
    setCampagnes(resultat.campagnes);
  }, []);

  useEffect(() => {
    void charger().catch((error: unknown) => setErreur(error instanceof Error ? error.message : 'Chargement impossible')).finally(() => setChargement(false));
    const timer = window.setInterval(() => { void charger().catch(() => undefined); }, 15_000);
    return () => window.clearInterval(timer);
  }, [charger]);

  const active = campagnes.find((campagne) => campagne.statut === 'en_cours');
  const resume = useMemo(() => campagnes.reduce((acc, campagne) => ({ total: acc.total + campagne.total, envoyes: acc.envoyes + campagne.envoyes, enAttente: acc.enAttente + campagne.en_attente, enCours: acc.enCours + campagne.en_cours, erreurs: acc.erreurs + campagne.erreurs }), { total: 0, envoyes: 0, enAttente: 0, enCours: 0, erreurs: 0 }), [campagnes]);

  const agir = async (id: string, operation: 'pause' | 'reprendre' | 'relancer-erreurs') => {
    setAction(true); setErreur(null);
    try { await api(`/admin/whatsapp-campagnes/${id}/${operation}`, { method: 'POST', body: {} }); await charger(); }
    catch (error) { setErreur(error instanceof Error ? error.message : 'Action impossible'); }
    finally { setAction(false); }
  };

  const lancer = async () => {
    if (!window.confirm('Lancer une campagne pour les fiches historiques qui n’ont pas encore reçu de message ?')) return;
    setAction(true); setErreur(null);
    try { await api('/admin/whatsapp-campagnes', { method: 'POST', body: {} }); await charger(); }
    catch (error) { setErreur(error instanceof Error ? error.message : 'Création impossible'); }
    finally { setAction(false); }
  };

  if (chargement) return <p className="py-16 text-center text-sm text-slate-500">Chargement de la campagne…</p>;
  const progression = resume.total ? Math.round((resume.envoyes / resume.total) * 100) : 0;

  return <div className="mx-auto flex max-w-7xl flex-col gap-6">
    <header className="flex flex-col gap-4 rounded-2xl bg-slate-900 p-6 text-white shadow-sm lg:flex-row lg:items-end lg:justify-between"><div><p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-300">Administration</p><h1 className="mt-2 text-3xl font-bold tracking-tight">Campagnes WhatsApp</h1><p className="mt-2 text-sm text-slate-300">Suivi des confirmations historiques, avec reprise automatique et déduplication.</p></div><button type="button" onClick={() => void lancer()} disabled={action || Boolean(active)} className="rounded-lg bg-emerald-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-50">Lancer une campagne</button></header>
    {erreur && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{erreur}</p>}
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-5"><div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-slate-500">Total</p><p className="mt-1 text-2xl font-bold text-slate-900">{resume.total}</p></div><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-emerald-700">Envoyés</p><p className="mt-1 text-2xl font-bold text-emerald-700">{resume.envoyes}</p></div><div className="rounded-xl border border-blue-200 bg-blue-50 p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-blue-700">En attente</p><p className="mt-1 text-2xl font-bold text-blue-700">{resume.enAttente}</p></div><div className="rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-amber-700">En cours</p><p className="mt-1 text-2xl font-bold text-amber-700">{resume.enCours}</p></div><div className="rounded-xl border border-red-200 bg-red-50 p-4 shadow-sm"><p className="text-xs uppercase tracking-wide text-red-700">Échoués</p><p className="mt-1 text-2xl font-bold text-red-700">{resume.erreurs}</p></div></section>
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold text-slate-900">Progression globale</h2><p className="text-sm text-slate-500">Actualisation automatique toutes les 15 secondes.</p></div><span className="text-2xl font-bold text-emerald-700">{progression}%</span></div><div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${progression}%` }} /></div></section>
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-semibold text-slate-900">Historique des campagnes</h2>{campagnes.length === 0 ? <p className="rounded-lg bg-slate-50 p-8 text-center text-sm text-slate-500">Aucune campagne lancée.</p> : <div className="space-y-3">{campagnes.map((campagne) => <div key={campagne.id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-slate-900">{campagne.nom}</h3><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">{statutLabels[campagne.statut] || campagne.statut}</span></div><p className="mt-1 text-sm text-slate-500">{campagne.envoyes}/{campagne.total} envoyé(s) · {campagne.en_attente} en attente · {campagne.en_cours} en cours · {campagne.erreurs} échoué(s)</p></div><div className="flex flex-wrap gap-2">{campagne.statut === 'en_cours' && <button type="button" onClick={() => void agir(campagne.id, 'pause')} disabled={action} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Pause</button>}{campagne.statut === 'pause' && <button type="button" onClick={() => void agir(campagne.id, 'reprendre')} disabled={action} className="rounded-lg border border-emerald-200 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50">Reprendre</button>}{campagne.erreurs > 0 && <button type="button" onClick={() => void agir(campagne.id, 'relancer-erreurs')} disabled={action} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50">Relancer les erreurs</button>}</div></div></div>)}</div>}</section>
  </div>;
}
