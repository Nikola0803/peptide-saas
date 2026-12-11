-- A checkout retry after a reverse-proxy timeout must resolve to the same
-- order.  Nullable keeps all historical/imported orders valid.
ALTER TABLE "Order" ADD COLUMN "checkoutAttemptId" TEXT;
CREATE UNIQUE INDEX "Order_checkoutAttemptId_key" ON "Order"("checkoutAttemptId");
