-- CreateTable
CREATE TABLE "whatsapp_envois" (
    "id" TEXT NOT NULL,
    "ficheId" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'en_attente',
    "tentatives" INTEGER NOT NULL DEFAULT 0,
    "prochainEssai" TIMESTAMP(3),
    "envoyeAt" TIMESTAMP(3),
    "dernierErreur" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_envois_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_envois_ficheId_key" ON "whatsapp_envois"("ficheId");
CREATE INDEX "whatsapp_envois_statut_prochainEssai_idx" ON "whatsapp_envois"("statut", "prochainEssai");

-- AddForeignKey
ALTER TABLE "whatsapp_envois" ADD CONSTRAINT "whatsapp_envois_ficheId_fkey" FOREIGN KEY ("ficheId") REFERENCES "fiches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
