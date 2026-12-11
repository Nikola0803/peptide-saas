-- Durable, auditable EVLV wallet entries. Balances are derived by summing
-- entries rather than mutating a balance column.
CREATE TYPE "StoreCreditKind" AS ENUM ('CASHBACK', 'GIFT_CARD', 'REDEMPTION', 'REVERSAL', 'MANUAL');

ALTER TABLE "Order" ADD COLUMN "storeCreditCents" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "StoreCreditEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "orderId" TEXT,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "kind" "StoreCreditKind" NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StoreCreditEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StoreCreditEntry_idempotencyKey_key" ON "StoreCreditEntry"("idempotencyKey");
CREATE INDEX "StoreCreditEntry_contactId_currency_createdAt_idx" ON "StoreCreditEntry"("contactId", "currency", "createdAt");
CREATE INDEX "StoreCreditEntry_orderId_idx" ON "StoreCreditEntry"("orderId");
CREATE INDEX "StoreCreditEntry_organizationId_createdAt_idx" ON "StoreCreditEntry"("organizationId", "createdAt");
ALTER TABLE "StoreCreditEntry" ADD CONSTRAINT "StoreCreditEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreCreditEntry" ADD CONSTRAINT "StoreCreditEntry_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreCreditEntry" ADD CONSTRAINT "StoreCreditEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "GiftCard" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "brandId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "initialBalanceCents" INTEGER NOT NULL,
  "balanceCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'USD',
  "purchaserContactId" TEXT,
  "recipientContactId" TEXT,
  "recipientEmail" TEXT,
  "purchaseOrderId" TEXT,
  "deliveredAt" TIMESTAMP(3),
  "redeemedAt" TIMESTAMP(3),
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GiftCard_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GiftCard_code_key" ON "GiftCard"("code");
CREATE INDEX "GiftCard_brandId_createdAt_idx" ON "GiftCard"("brandId", "createdAt");
CREATE INDEX "GiftCard_recipientEmail_idx" ON "GiftCard"("recipientEmail");
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_purchaserContactId_fkey" FOREIGN KEY ("purchaserContactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_recipientContactId_fkey" FOREIGN KEY ("recipientContactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
