import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';

export type TypeFicheWhatsApp = 'chauffeur' | 'livreur' | 'restaurant';
const TYPES_WHATSAPP: TypeFicheWhatsApp[] = ['chauffeur', 'livreur', 'restaurant'];
const MAX_TENTATIVES = 3;
const DEFAULT_INTERVAL_MS = 60_000;

function estActive(): boolean { return process.env.WHATSAPP_AUTO_CONFIRMATION_ENABLED === 'true'; }

/** Accepte 8 chiffres, 9 chiffres, ou 10 chiffres avec le 0 ivoirien. */
export function candidatsNumero(telephone: string): string[] {
  const chiffres = telephone.replace(/\D/g, '');
  const local = chiffres.startsWith('225') ? chiffres.slice(3) : chiffres;
  let candidats: string[];
  if (local.length === 10 && local.startsWith('0')) candidats = [`225${local}`, `225${local.slice(1)}`];
  else if (local.length === 9) candidats = [`2250${local}`, `225${local}`];
  else if (local.length === 8) candidats = [`225${local}`, `2250${local}`];
  else throw new Error('Numero ivoirien invalide pour WhatsApp');
  return [...new Set(candidats)];
}

function lienPourType(type: TypeFicheWhatsApp): string | undefined {
  return { chauffeur: process.env.WHATSAPP_LINK_CHAUFFEUR, livreur: process.env.WHATSAPP_LINK_LIVREUR, restaurant: process.env.WHATSAPP_LINK_RESTAURANT }[type];
}

function valeur(donnees: Record<string, unknown>, cle: string): string {
  const value = donnees[cle];
  return typeof value === 'string' ? value.trim() : '';
}

export function construireMessage(type: TypeFicheWhatsApp, donnees: Record<string, unknown>, lien: string): string {
  const nom = type === 'restaurant' ? valeur(donnees, 'nom_enseigne') : `${valeur(donnees, 'prenoms')} ${valeur(donnees, 'nom')}`.trim();
  const cible = type === 'chauffeur' ? 'chauffeurs' : type === 'livreur' ? 'livreurs' : 'restaurants';
  return [`Bonjour ${nom || 'à vous'}, votre recensement pour DiddiFree est bien enregistré.`, '', `Pour suivre l'avancée du projet et recevoir les informations importantes (étapes de préparation, dates clés et modalités de démarrage pour les ${cible}), vous pouvez rejoindre notre espace WhatsApp dédié :`, lien, '', "L'activation effective de votre compte interviendra à l'approche du lancement de votre service."].join('\n');
}

function donneesFiche(fiche: { donnees: string }): Record<string, unknown> {
  try { return JSON.parse(fiche.donnees) as Record<string, unknown>; } catch { return {}; }
}

function preparerMessage(fiche: { type: string; telephoneSujet: string; donnees: string }): { numero: string; message: string } {
  if (!TYPES_WHATSAPP.includes(fiche.type as TypeFicheWhatsApp)) throw new Error('Type de fiche non éligible');
  const type = fiche.type as TypeFicheWhatsApp;
  const lien = lienPourType(type);
  if (!lien) throw new Error(`Lien WhatsApp manquant pour le type ${type}`);
  return { numero: candidatsNumero(fiche.telephoneSujet)[0], message: construireMessage(type, donneesFiche(fiche), lien) };
}

export async function creerEnvoiWhatsApp(tx: Prisma.TransactionClient, fiche: { id: string; type: string; telephoneSujet: string; donnees: string }): Promise<void> {
  if (!estActive() || !TYPES_WHATSAPP.includes(fiche.type as TypeFicheWhatsApp)) return;
  let numero = fiche.telephoneSujet;
  let message = '';
  let statut = 'en_attente';
  let dernierErreur: string | undefined;
  try { ({ numero, message } = preparerMessage(fiche)); }
  catch (error) { statut = 'erreur'; dernierErreur = error instanceof Error ? error.message : 'Préparation du message impossible'; }
  await tx.whatsAppEnvoi.create({ data: { ficheId: fiche.id, numero, message, statut, dernierErreur } });
}

async function envoyerViaEvolution(numero: string, message: string): Promise<string | undefined> {
  const serverUrl = process.env.EVOLUTION_SERVER_URL;
  const apiKey = process.env.EVOLUTION_API_KEY;
  const instance = process.env.EVOLUTION_INSTANCE;
  if (!serverUrl || !apiKey || !instance) throw new Error('Evolution API non configuree');
  const erreurs: string[] = [];
  for (const candidat of candidatsNumero(numero)) {
    const response = await fetch(`${serverUrl.replace(/\/$/, '')}/message/sendText/${encodeURIComponent(instance)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: apiKey }, body: JSON.stringify({ number: candidat, text: message }) });
    const data = await response.json().catch(() => ({})) as { key?: { id?: string }; message?: string };
    if (response.ok) return data.key?.id;
    erreurs.push(`${candidat}: Evolution API (${response.status})${data.message ? ` : ${data.message}` : ''}`);
  }
  throw new Error(erreurs.join(' | '));
}

async function actualiserCompteursCampagne(campagneId: string): Promise<void> {
  const groupes = await prisma.whatsAppEnvoi.groupBy({ by: ['statut'], where: { campagneId }, _count: { _all: true } });
  const compteurs = Object.fromEntries(groupes.map((g) => [g.statut, g._count._all]));
  const total = Object.values(compteurs).reduce((sum, count) => sum + count, 0);
  const envoyes = compteurs.envoye ?? 0;
  const erreurs = compteurs.erreur ?? 0;
  const ignores = compteurs.ignore ?? 0;
  const attente = (compteurs.en_attente ?? 0) + (compteurs.en_cours ?? 0);
  await prisma.whatsAppCampagne.update({ where: { id: campagneId }, data: { total, envoyes, erreurs, ignores, ...(attente === 0 ? { statut: 'terminee', termineeAt: new Date() } : {}) } });
}

export async function creerCampagneHistorique(): Promise<{ id: string; total: number; envoyes: number; erreurs: number; ignores: number; statut: string }> {
  if (!estActive()) throw new Error('WHATSAPP_AUTO_CONFIRMATION_ENABLED doit être à true');
  const active = await prisma.whatsAppCampagne.findFirst({ where: { statut: 'en_cours' } });
  if (active) throw new Error('Une campagne WhatsApp est déjà en cours');
  const campagne = await prisma.whatsAppCampagne.create({ data: { nom: `Envoi historique ${new Date().toISOString().slice(0, 10)}`, statut: 'en_cours', demarreeAt: new Date() } });
  const fiches = await prisma.fiche.findMany({ where: { type: { in: TYPES_WHATSAPP } }, orderBy: { timestampLocal: 'asc' }, select: { id: true, type: true, telephoneSujet: true, donnees: true, whatsappEnvoi: { select: { id: true } } } });
  for (const fiche of fiches) {
    if (fiche.whatsappEnvoi) continue;
    let numero = fiche.telephoneSujet;
    let message = '';
    let statut = 'en_attente';
    let dernierErreur: string | undefined;
    try { ({ numero, message } = preparerMessage(fiche)); }
    catch (error) { statut = 'erreur'; dernierErreur = error instanceof Error ? error.message : 'Préparation du message impossible'; }
    try {
      await prisma.whatsAppEnvoi.create({ data: { ficheId: fiche.id, campagneId: campagne.id, campagneFicheKey: `${campagne.id}:${fiche.id}`, numero, message, statut, dernierErreur } });
    } catch { /* une fiche ajoutée entre la lecture et la création est ignorée */ }
  }
  await actualiserCompteursCampagne(campagne.id);
  return prisma.whatsAppCampagne.findUniqueOrThrow({ where: { id: campagne.id }, select: { id: true, total: true, envoyes: true, erreurs: true, ignores: true, statut: true } });
}

export async function changerEtatCampagne(id: string, statut: 'en_cours' | 'pause'): Promise<void> {
  await prisma.whatsAppCampagne.update({ where: { id }, data: { statut, ...(statut === 'en_cours' ? { demarreeAt: new Date(), termineeAt: null } : {}) } });
}

export async function relancerErreursCampagne(id: string): Promise<void> {
  await prisma.whatsAppEnvoi.updateMany({ where: { campagneId: id, statut: 'erreur' }, data: { statut: 'en_attente', tentatives: 0, prochainEssai: null, dernierErreur: null } });
  await prisma.whatsAppCampagne.update({ where: { id }, data: { statut: 'en_cours', termineeAt: null } });
  await actualiserCompteursCampagne(id);
}

function dansFenetreEnvoi(date: Date): boolean {
  const debut = Number(process.env.WHATSAPP_SEND_START_HOUR_UTC ?? 8);
  const fin = Number(process.env.WHATSAPP_SEND_END_HOUR_UTC ?? 20);
  return date.getUTCHours() >= debut && date.getUTCHours() < fin;
}

async function traiterProchainEnvoi(): Promise<void> {
  if (!estActive() || !dansFenetreEnvoi(new Date())) return;
  await prisma.whatsAppEnvoi.updateMany({ where: { statut: 'en_cours', updatedAt: { lt: new Date(Date.now() - 15 * 60 * 1000) } }, data: { statut: 'en_attente' } });
  const envoi = await prisma.whatsAppEnvoi.findFirst({ where: { statut: 'en_attente', OR: [{ prochainEssai: null }, { prochainEssai: { lte: new Date() } }], AND: [{ OR: [{ campagneId: null }, { campagne: { statut: 'en_cours' } }] }] }, orderBy: { createdAt: 'asc' } });
  if (!envoi) return;
  await prisma.whatsAppEnvoi.update({ where: { id: envoi.id }, data: { statut: 'en_cours', tentatives: { increment: 1 } } });
  try {
    const messageId = await envoyerViaEvolution(envoi.numero, envoi.message);
    await prisma.whatsAppEnvoi.update({ where: { id: envoi.id }, data: { statut: 'envoye', envoyeAt: new Date(), messageId, dernierErreur: null } });
  } catch (error) {
    const tentatives = envoi.tentatives + 1;
    await prisma.whatsAppEnvoi.update({ where: { id: envoi.id }, data: { statut: tentatives >= MAX_TENTATIVES ? 'erreur' : 'en_attente', prochainEssai: tentatives >= MAX_TENTATIVES ? null : new Date(Date.now() + 60 * 60 * 1000), dernierErreur: error instanceof Error ? error.message : 'Envoi impossible' } });
  }
  if (envoi.campagneId) await actualiserCompteursCampagne(envoi.campagneId);
}

export function demarrerFileWhatsApp(): () => void {
  let arrete = false;
  let timer: NodeJS.Timeout | undefined;
  const intervalle = Math.max(10_000, Number(process.env.WHATSAPP_SEND_INTERVAL_MS ?? DEFAULT_INTERVAL_MS));
  const boucle = async () => { await traiterProchainEnvoi(); if (!arrete) timer = setTimeout(() => void boucle(), intervalle); };
  void boucle();
  return () => { arrete = true; if (timer) clearTimeout(timer); };
}
