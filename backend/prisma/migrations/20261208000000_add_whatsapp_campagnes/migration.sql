CREATE TABLE "whatsapp_campagnes" (
    "id" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'en_cours',
    "total" INTEGER NOT NULL DEFAULT 0,
    "envoyes" INTEGER NOT NULL DEFAULT 0,
    "erreurs" INTEGER NOT NULL DEFAULT 0,
    "ignores" INTEGER NOT NULL DEFAULT 0,
    "demarreeAt" TIMESTAMP(3),
    "termineeAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "whatsapp_campagnes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "whatsapp_campagnes_statut_createdAt_idx" ON "whatsapp_campagnes"("statut", "createdAt");

ALTER TABLE "whatsapp_envois" ADD COLUMN "campagneId" TEXT;
ALTER TABLE "whatsapp_envois" ADD COLUMN "campagneFicheKey" TEXT;
CREATE UNIQUE INDEX "whatsapp_envois_campagneFicheKey_key" ON "whatsapp_envois"("campagneFicheKey");
CREATE INDEX "whatsapp_envois_campagneId_statut_idx" ON "whatsapp_envois"("campagneId", "statut");
ALTER TABLE "whatsapp_envois" ADD CONSTRAINT "whatsapp_envois_campagneId_fkey" FOREIGN KEY ("campagneId") REFERENCES "whatsapp_campagnes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
