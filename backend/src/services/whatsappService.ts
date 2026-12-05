import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';

type TypeFicheWhatsApp = 'chauffeur' | 'livreur' | 'restaurant';

const MAX_TENTATIVES = 3;
const DEFAULT_INTERVAL_MS = 60_000;

function estActive(): boolean {
  return process.env.WHATSAPP_AUTO_CONFIRMATION_ENABLED === 'true';
}

function normaliserNumero(telephone: string): string {
  const chiffres = telephone.replace(/\D/g, '');
  const local = chiffres.startsWith('225') ? chiffres.slice(3) : chiffres;
  const numeroLocal = local.length === 9 ? `0${local}` : local;
  if (numeroLocal.length !== 10 || !numeroLocal.startsWith('0')) {
    throw new Error('Numéro ivoirien invalide pour WhatsApp');
  }
  return `225${numeroLocal}`;
}

function lienPourType(type: TypeFicheWhatsApp): string | undefined {
  return {
    chauffeur: process.env.WHATSAPP_LINK_CHAUFFEUR,
    livreur: process.env.WHATSAPP_LINK_LIVREUR,
    restaurant: process.env.WHATSAPP_LINK_RESTAURANT,
  }[type];
}

function valeur(donnees: Record<string, unknown>, cle: string): string {
  const value = donnees[cle];
  return typeof value === 'string' ? value.trim() : '';
}

function construireMessage(type: TypeFicheWhatsApp, donnees: Record<string, unknown>, lien: string): string {
  const nom = type === 'restaurant'
    ? valeur(donnees, 'nom_enseigne')
    : `${valeur(donnees, 'prenoms')} ${valeur(donnees, 'nom')}`.trim();
  const cible = type === 'chauffeur' ? 'chauffeurs' : type === 'livreur' ? 'livreurs' : 'restaurants';
  return [
    `Bonjour ${nom || 'à vous'}, votre recensement pour DiddiFree est bien enregistré.`,
    '',
    `Pour suivre l'avancée du projet et recevoir les informations importantes (étapes de préparation, dates clés et modalités de démarrage pour les ${cible}), vous pouvez rejoindre notre espace WhatsApp dédié :`,
    lien,
    '',
    "L'activation effective de votre compte interviendra à l'approche du lancement de votre service.",
  ].join('\n');
}

/** Prépare un message dans la file, sans effectuer d'envoi réseau. */
export async function creerEnvoiWhatsApp(
  tx: Prisma.TransactionClient,
  fiche: { id: string; type: string; telephoneSujet: string; donnees: string },
): Promise<void> {
  if (!estActive() || !['chauffeur', 'livreur', 'restaurant'].includes(fiche.type)) return;

  const type = fiche.type as TypeFicheWhatsApp;
  let donnees: Record<string, unknown> = {};
  try { donnees = JSON.parse(fiche.donnees) as Record<string, unknown>; } catch { /* message d'erreur ci-dessous */ }

  let numero: string;
  let message: string;
  let statut = 'en_attente';
  let dernierErreur: string | undefined;
  try {
    numero = normaliserNumero(fiche.telephoneSujet);
    const lien = lienPourType(type);
    if (!lien) throw new Error(`Lien WhatsApp manquant pour le type ${type}`);
    message = construireMessage(type, donnees, lien);
  } catch (error) {
    numero = fiche.telephoneSujet;
    message = '';
    statut = 'erreur';
    dernierErreur = error instanceof Error ? error.message : 'Préparation du message impossible';
  }

  await tx.whatsAppEnvoi.create({
    data: { ficheId: fiche.id, numero, message, statut, dernierErreur },
  });
}

async function envoyerViaEvolution(numero: string, message: string): Promise<string | undefined> {
  const serverUrl = process.env.EVOLUTION_SERVER_URL;
  const apiKey = process.env.EVOLUTION_API_KEY;
  const instance = process.env.EVOLUTION_INSTANCE;
  if (!serverUrl || !apiKey || !instance) {
    throw new Error('Evolution API non configurée');
  }
  const response = await fetch(`${serverUrl.replace(/\/$/, '')}/message/sendText/${encodeURIComponent(instance)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: apiKey },
    body: JSON.stringify({ number: numero, text: message }),
  });
  const data = await response.json().catch(() => ({})) as { key?: { id?: string }; message?: string };
  if (!response.ok) throw new Error(`Evolution API (${response.status})${data.message ? ` : ${data.message}` : ''}`);
  return data.key?.id;
}

function dansFenetreEnvoi(date: Date): boolean {
  const debut = Number(process.env.WHATSAPP_SEND_START_HOUR_UTC ?? 8);
  const fin = Number(process.env.WHATSAPP_SEND_END_HOUR_UTC ?? 20);
  const heure = date.getUTCHours();
  return heure >= debut && heure < fin;
}

async function traiterProchainEnvoi(): Promise<void> {
  if (!estActive() || !dansFenetreEnvoi(new Date())) return;
  const maintenant = new Date();
  const envoi = await prisma.whatsAppEnvoi.findFirst({
    where: {
      statut: 'en_attente',
      OR: [{ prochainEssai: null }, { prochainEssai: { lte: maintenant } }],
    },
    orderBy: { createdAt: 'asc' },
  });
  if (!envoi) return;

  await prisma.whatsAppEnvoi.update({ where: { id: envoi.id }, data: { statut: 'en_cours', tentatives: { increment: 1 } } });
  try {
    const messageId = await envoyerViaEvolution(envoi.numero, envoi.message);
    await prisma.whatsAppEnvoi.update({ where: { id: envoi.id }, data: { statut: 'envoye', envoyeAt: new Date(), messageId, dernierErreur: null } });
  } catch (error) {
    const tentatives = envoi.tentatives + 1;
    await prisma.whatsAppEnvoi.update({
      where: { id: envoi.id },
      data: {
        statut: tentatives >= MAX_TENTATIVES ? 'erreur' : 'en_attente',
        prochainEssai: tentatives >= MAX_TENTATIVES ? null : new Date(Date.now() + 60 * 60 * 1000),
        dernierErreur: error instanceof Error ? error.message : 'Envoi impossible',
      },
    });
  }
}

/** Lance une file séquentielle : un seul message à la fois avec intervalle configurable. */
export function demarrerFileWhatsApp(): () => void {
  let arrete = false;
  let timer: NodeJS.Timeout | undefined;
  const intervalle = Math.max(10_000, Number(process.env.WHATSAPP_SEND_INTERVAL_MS ?? DEFAULT_INTERVAL_MS));
  const boucle = async () => {
    await traiterProchainEnvoi();
    if (!arrete) timer = setTimeout(() => void boucle(), intervalle);
  };
  void boucle();
  return () => { arrete = true; if (timer) clearTimeout(timer); };
}
